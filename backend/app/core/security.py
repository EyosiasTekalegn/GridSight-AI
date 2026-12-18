import hashlib
import os
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, Optional, Tuple

import httpx
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient

from app.core.config import settings
from app.core.logging import logger

_bearer_scheme = HTTPBearer(auto_error=False)

ALLOWED_PERMISSION_KEYS = {
    "view_dashboard",
    "view_network",
    "view_analysis",
    "view_events",
    "view_sources",
    "view_reports",
    "view_audit_log",
    "view_settings",
    "view_kpi_health",
    "view_kpi_feeders",
    "view_kpi_analyses",
    "view_kpi_faults",
    "view_kpi_latency",
    "run_fault_analysis",
    "run_opendss_sim",
    "upload_data_sources",
    "edit_fault_events",
    "delete_fault_events",
    "export_reports_pdf",
    "export_reports_csv",
    "manage_users_permissions",
}

DEFAULT_ENGINEER_PERMISSIONS: Dict[str, bool] = {
    "view_dashboard": True,
    "view_network": True,
    "view_analysis": True,
    "view_events": True,
    "view_sources": True,
    "view_reports": True,
    "view_audit_log": True,
    "view_settings": True,
    "view_kpi_health": True,
    "view_kpi_feeders": True,
    "view_kpi_analyses": True,
    "view_kpi_faults": True,
    "view_kpi_latency": True,
    "run_fault_analysis": True,
    "run_opendss_sim": True,
    "upload_data_sources": True,
    "edit_fault_events": True,
    "delete_fault_events": False,
    "export_reports_pdf": True,
    "export_reports_csv": True,
    "manage_users_permissions": False,
}

_jwks_client_lock = threading.Lock()
_jwks_client: Optional[PyJWKClient] = None
_jwks_url_cached: str = ""

# Short-lived token verification cache (keyed by SHA-256 of token; bounded by exp and 30s TTL)
_token_cache_lock = threading.Lock()
_token_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


@dataclass
class AuthenticatedUser:
    id: str
    email: str
    full_name: str
    role: str = "engineer"
    is_admin: bool = False
    permissions: Dict[str, bool] = field(default_factory=lambda: dict(DEFAULT_ENGINEER_PERMISSIONS))
    access_token: str = ""


def _get_jwks_client() -> Optional[PyJWKClient]:
    global _jwks_client, _jwks_url_cached
    if not settings.SUPABASE_URL:
        return None
    jwks_url = f"{settings.SUPABASE_URL}/auth/v1/.well-known/jwks.json"
    with _jwks_client_lock:
        if _jwks_client is None or _jwks_url_cached != jwks_url:
            _jwks_client = PyJWKClient(jwks_url, cache_keys=True, lifespan=300)
            _jwks_url_cached = jwks_url
        return _jwks_client


def _verify_via_supabase_auth_api(token: str) -> Dict[str, Any]:
    """Fallback cryptographic verification executed by Supabase Auth server (/auth/v1/user)."""
    if not settings.SUPABASE_URL:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication could not be verified. Please sign in again.",
        )

    # Prefer publishable/anon key for user-scoped /auth/v1/user checks (never send sb_secret_ as Bearer)
    api_key = settings.SUPABASE_PUBLISHABLE_KEY or settings.SUPABASE_SECRET_KEY
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service is not configured on this server.",
        )

    token_digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.time()
    with _token_cache_lock:
        cached = _token_cache.get(token_digest)
        if cached and cached[0] > now:
            return cached[1]
        if cached:
            _token_cache.pop(token_digest, None)

    resp = None
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        try:
            resp = httpx.get(
                f"{settings.SUPABASE_URL}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": api_key,
                },
                timeout=8.0,
            )
            break
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(0.35)

    if resp is None:
        logger.warning("Supabase Auth user verification request failed: %s", last_exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication verification is temporarily unavailable. Please retry in a moment.",
        )

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session has expired or is invalid. Please sign in again.",
        )

    user_json = resp.json()
    uid = str(user_json.get("id") or "").strip()
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session could not be verified. Please sign in again.",
        )

    claims = {
        "sub": uid,
        "email": str(user_json.get("email") or ""),
        "user_metadata": user_json.get("user_metadata") or {},
        "role": user_json.get("role") or "authenticated",
    }

    with _token_cache_lock:
        if len(_token_cache) > 512:
            _token_cache.clear()
        _token_cache[token_digest] = (now + 30.0, claims)

    return claims


def decode_and_verify_supabase_jwt(token: str) -> Dict[str, Any]:
    """Fail-closed JWT verification supporting HS256 secret, Supabase JWKS (ES256/RS256), and Auth API."""
    if not token or len(token) > 8192:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session is missing or invalid. Please sign in to continue.",
        )

    try:
        header = jwt.get_unverified_header(token)
        alg = str(header.get("alg") or "")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your sign-in token is invalid. Please sign in again.",
        )

    # 1. Local HS256/384/512 verification when SUPABASE_JWT_SECRET is provided
    if alg.startswith("HS") and settings.SUPABASE_JWT_SECRET:
        try:
            claims = jwt.decode(
                token,
                settings.SUPABASE_JWT_SECRET,
                algorithms=["HS256", "HS384", "HS512"],
                audience="authenticated",
                options={"require": ["exp", "sub"]},
            )
            return claims
        except jwt.ExpiredSignatureError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your sign-in session has expired. Please sign in again.",
            )
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your sign-in token could not be verified. Please sign in again.",
            )

    # 2. Local asymmetric JWKS verification for Supabase projects using ES256 / RS256
    if alg in ("ES256", "ES384", "RS256", "RS384", "EdDSA") and settings.SUPABASE_URL:
        try:
            jwks_client = _get_jwks_client()
            if jwks_client is not None:
                signing_key = jwks_client.get_signing_key_from_jwt(token)
                claims = jwt.decode(
                    token,
                    signing_key.key,
                    algorithms=[alg],
                    audience="authenticated",
                    options={"require": ["exp", "sub"]},
                )
                return claims
        except jwt.ExpiredSignatureError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your sign-in session has expired. Please sign in again.",
            )
        except jwt.InvalidTokenError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your sign-in token is invalid. Please sign in again.",
            )
        except Exception as exc:
            logger.info("JWKS lookup fallback to Supabase Auth verification: %s", exc)

    # 3. Direct Supabase Auth server verification (fail-closed)
    return _verify_via_supabase_auth_api(token)


def sanitize_permissions_dict(raw: Optional[Dict[str, Any]]) -> Dict[str, bool]:
    merged = dict(DEFAULT_ENGINEER_PERMISSIONS)
    if not isinstance(raw, dict):
        return merged
    for key in ALLOWED_PERMISSION_KEYS:
        if isinstance(raw.get(key), bool):
            merged[key] = raw[key]
    return merged


def _load_user_profile_and_permissions(user_id: str, token: str) -> Tuple[str, str, str, Dict[str, bool]]:
    """Load caller role & permissions from Supabase using RLS-protected user-scoped credentials."""
    role = "engineer"
    full_name = ""
    email = ""
    perms = dict(DEFAULT_ENGINEER_PERMISSIONS)

    if not settings.SUPABASE_URL or not token:
        return role, full_name, email, perms

    # User-scoped RLS lookup: publishable key in `apikey` + caller's real JWT in `Authorization`.
    # Never send `sb_secret_...` as a Bearer token.
    api_key = settings.SUPABASE_PUBLISHABLE_KEY
    if api_key:
        headers = {
            "apikey": api_key,
            "Authorization": f"Bearer {token}",
        }
    elif settings.SUPABASE_SECRET_KEY:
        headers = {
            "apikey": settings.SUPABASE_SECRET_KEY,
        }
        if not settings.SUPABASE_SECRET_KEY.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {settings.SUPABASE_SECRET_KEY}"
    else:
        return role, full_name, email, perms

    try:
        prof_resp = httpx.get(
            f"{settings.SUPABASE_URL}/rest/v1/profiles",
            params={"id": f"eq.{user_id}", "select": "id,email,full_name,role"},
            headers=headers,
            timeout=4.0,
        )
        if prof_resp.status_code == 200:
            rows = prof_resp.json() or []
            if rows:
                row = rows[0]
                raw_role = str(row.get("role") or "engineer").strip().lower()
                role = raw_role if raw_role in ("engineer", "senior_engineer", "admin") else "engineer"
                full_name = str(row.get("full_name") or "").strip()
                email = str(row.get("email") or "").strip()
    except Exception as exc:
        logger.warning("Could not load user profile from Supabase: %s", exc)

    try:
        perm_resp = httpx.get(
            f"{settings.SUPABASE_URL}/rest/v1/user_permissions",
            params={"user_id": f"eq.{user_id}", "select": "permissions"},
            headers=headers,
            timeout=4.0,
        )
        if perm_resp.status_code == 200:
            rows = perm_resp.json() or []
            if rows:
                perms = sanitize_permissions_dict(rows[0].get("permissions"))
    except Exception as exc:
        logger.warning("Could not load user permissions from Supabase: %s", exc)

    if role == "admin":
        perms["manage_users_permissions"] = True
        perms["delete_fault_events"] = True
    else:
        # Prevent non-admin role from silently retaining admin user-management privilege
        perms["manage_users_permissions"] = False

    return role, full_name, email, perms


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
) -> AuthenticatedUser:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Please sign in to access this feature.",
        )

    claims = decode_and_verify_supabase_jwt(credentials.credentials)
    user_id = str(claims.get("sub") or "").strip()
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session could not be verified. Please sign in again.",
        )

    claim_email = str(claims.get("email") or "").strip()
    meta = claims.get("user_metadata") if isinstance(claims.get("user_metadata"), dict) else {}
    claim_name = str((meta or {}).get("full_name") or "").strip()

    role, prof_name, prof_email, perms = _load_user_profile_and_permissions(user_id, credentials.credentials)
    resolved_email = prof_email or claim_email or "engineer@eeu.local"
    resolved_name = prof_name or claim_name or resolved_email.split("@")[0]

    return AuthenticatedUser(
        id=user_id,
        email=resolved_email,
        full_name=resolved_name,
        role=role,
        is_admin=(role == "admin"),
        permissions=perms,
        access_token=credentials.credentials,
    )


def require_admin(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
    if not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators are allowed to manage users or permissions.",
        )
    return user


def require_permission(perm_key: str) -> Callable[[AuthenticatedUser], AuthenticatedUser]:
    def _checker(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
        if user.is_admin:
            return user
        if not user.permissions.get(perm_key, False):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account does not have permission to perform this action.",
            )
        return user

    return _checker


def sanitize_upload_filename(raw_name: Optional[str]) -> str:
    base = os.path.basename((raw_name or "").replace("\\", "/")).strip()
    base = re.sub(r"[^A-Za-z0-9._ -]", "_", base)
    return base or "uploaded_file"


DANGEROUS_UPLOAD_EXTENSIONS = (
    ".exe", ".dll", ".bat", ".cmd", ".sh", ".bash", ".ps1", ".msi", ".com", ".scr",
    ".vbs", ".js", ".mjs", ".cjs", ".php", ".py", ".rb", ".pl", ".html", ".htm",
    ".svg", ".jar", ".apk", ".dmg", ".iso", ".so", ".dylib",
)


def validate_uploaded_file(
    filename: Optional[str],
    contents: bytes,
    allowed_extensions: Optional[Iterable[str]] = None,
    max_bytes: int = MAX_UPLOAD_BYTES,
) -> str:
    clean_name = sanitize_upload_filename(filename)
    lower = clean_name.lower()

    if any(lower.endswith(ext) for ext in DANGEROUS_UPLOAD_EXTENSIONS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Executable and web-script files are not allowed for safety reasons.",
        )

    if allowed_extensions is not None:
        allowed = tuple(ext.lower() for ext in allowed_extensions)
        if not any(lower.endswith(ext) for ext in allowed):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported file format. Please upload one of: {', '.join(allowed)}.",
            )

    if not contents:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file is empty. Please choose a file with valid data.",
        )

    if len(contents) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="The file is too large. Please keep uploaded files under 10 MB.",
        )

    # Reject executable or dangerous binary payloads
    dangerous_prefixes = (b"\x7fELF", b"MZ", b"\xfe\xed\xfa", b"\xcf\xfa\xed\xfe", b"%PDF-", b"#!")
    head = contents[:64]
    if any(head.startswith(sig) for sig in dangerous_prefixes):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This file type is not allowed for safety reasons. Please upload a valid grid or measurement file.",
        )

    if lower.endswith((".xlsx", ".xlsm", ".ods")):
        if not contents.startswith(b"PK\x03\x04"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This spreadsheet file looks damaged or invalid. Please save it again and re-upload.",
            )
    elif lower.endswith(".xls"):
        if not (contents.startswith(b"\xd0\xcf\x11\xe0") or contents.startswith(b"PK\x03\x04")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This Excel (.xls) file looks damaged or invalid. Please export as .xlsx or .csv and try again.",
            )
    else:
        # Text-based formats must not contain raw null bytes or HTML script tags
        if b"\x00" in contents[:4096]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This file appears to contain unsupported binary data instead of readable measurement values.",
            )
        head_lower = head.lower()
        if b"<script" in head_lower or b"<!doctype html" in head_lower or b"<html" in head_lower:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="HTML pages cannot be uploaded as grid files. Please upload structured grid or measurement data.",
            )

    return clean_name
