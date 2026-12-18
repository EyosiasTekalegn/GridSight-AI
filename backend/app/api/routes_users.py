from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field

from app.core.security import (
    AuthenticatedUser,
    DEFAULT_ENGINEER_PERMISSIONS,
    get_current_user,
    require_admin,
    sanitize_permissions_dict,
)
from app.database.memory_store import memory_store
from app.integrations.supabase_client import (
    fetch_audit_logs,
    get_supabase_admin_client,
    record_audit_log,
)

router = APIRouter(tags=["Users, Permissions & Audit Logs"])


class CreateUserRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)


class UpdatePermissionsRequest(BaseModel):
    permissions: Dict[str, bool]


class AuditLogCreateRequest(BaseModel):
    actor_id: Optional[str] = None
    actor_email: str = "system"
    actor_name: str = "System"
    module: str = Field(..., min_length=1, max_length=80)
    action: str = Field(..., min_length=1, max_length=80)
    target_id: Optional[str] = Field(default=None, max_length=120)
    details: str = Field(default="", max_length=1000)


@router.get("/api/users")
def list_users_and_permissions(admin: AuthenticatedUser = Depends(require_admin)):
    client = get_supabase_admin_client()
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="User management requires the server's Supabase admin configuration.",
        )
    try:
        profiles = client.table("profiles").select("id,full_name,email,role,created_at").order("created_at", desc=False).execute().data or []
        perms = client.table("user_permissions").select("user_id,permissions").execute().data or []
        perm_map = {p["user_id"]: p["permissions"] for p in perms}
        users = [
            {
                "id": prof["id"],
                "full_name": prof.get("full_name", ""),
                "email": prof.get("email", ""),
                "role": prof.get("role", "engineer"),
                "created_at": prof.get("created_at"),
                "permissions": sanitize_permissions_dict(perm_map.get(prof["id"])),
            }
            for prof in profiles
        ]
        return {"users": users}
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not load user accounts right now. Please try again.",
        )


@router.post("/api/users")
def create_user(payload: CreateUserRequest, admin: AuthenticatedUser = Depends(require_admin)):
    client = get_supabase_admin_client()
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Creating new engineer accounts requires Supabase admin configuration on the server.",
        )
    try:
        created = client.auth.admin.create_user({
            "email": payload.email,
            "password": payload.password,
            "email_confirm": True,
            "user_metadata": {"full_name": payload.full_name},
        })
        new_user = created.user
        if not new_user:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="The user account could not be created. Please try again.",
            )

        # Always assign safe default non-admin 'engineer' role on creation
        client.table("profiles").upsert({
            "id": new_user.id,
            "email": payload.email,
            "full_name": payload.full_name,
            "role": "engineer",
        }).execute()

        default_perms = dict(DEFAULT_ENGINEER_PERMISSIONS)
        client.table("user_permissions").upsert({
            "user_id": new_user.id,
            "permissions": default_perms,
            "updated_by": admin.id,
        }).execute()

        record_audit_log(
            actor_id=admin.id,
            actor_email=admin.email,
            actor_name=admin.full_name,
            module="Settings",
            action="USER_CREATED",
            target_id=new_user.id,
            details=f"Created user {payload.full_name} ({payload.email})",
            user_token=admin.access_token,
        )

        return {
            "user": {
                "id": new_user.id,
                "full_name": payload.full_name,
                "email": payload.email,
                "role": "engineer",
                "permissions": default_perms,
            }
        }
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not create this user account. Check that the email is valid and not already registered.",
        )


@router.put("/api/users/{user_id}/permissions")
def update_user_permissions(
    user_id: str,
    payload: UpdatePermissionsRequest,
    admin: AuthenticatedUser = Depends(require_admin),
):
    client = get_supabase_admin_client()
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Updating user permissions requires Supabase admin configuration on the server.",
        )

    sanitized_perms = sanitize_permissions_dict(payload.permissions)

    # Prevent administrators from accidentally locking themselves out of admin management
    if user_id == admin.id and not sanitized_perms.get("manage_users_permissions", True):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot remove user-management access from your own active administrator account.",
        )

    try:
        prof_resp = (
            client.table("profiles")
            .select("id,role")
            .eq("id", user_id)
            .maybe_single()
            .execute()
        )
        target_profile = getattr(prof_resp, "data", None)
        if not target_profile:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="The selected user account was not found.",
            )

        # Keep manage_users_permissions reserved for administrator accounts
        if target_profile.get("role") != "admin":
            sanitized_perms["manage_users_permissions"] = False

        client.table("user_permissions").upsert({
            "user_id": user_id,
            "permissions": sanitized_perms,
            "updated_by": admin.id,
        }).execute()

        record_audit_log(
            actor_id=admin.id,
            actor_email=admin.email,
            actor_name=admin.full_name,
            module="Settings",
            action="PERMISSIONS_UPDATED",
            target_id=user_id,
            details=f"Updated permission flags for user {user_id}",
            user_token=admin.access_token,
        )
        return {"success": True, "user_id": user_id, "permissions": sanitized_perms}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not update permissions for this user. Please try again.",
        )


@router.get("/api/audit-logs")
def get_audit_logs(user: AuthenticatedUser = Depends(get_current_user)):
    db_logs = fetch_audit_logs(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    mem_logs = (
        list(memory_store.audit_logs)
        if user.is_admin
        else [l for l in memory_store.audit_logs if l.get("actor_id") == user.id]
    )
    if db_logs is not None:
        merged = list(db_logs)
        seen_ids = {l.get("id") for l in merged if l.get("id")}
        for l in mem_logs:
            lid = l.get("id")
            if lid and lid not in seen_ids:
                merged.append(l)
                seen_ids.add(lid)
        merged.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return {"source": "supabase", "logs": merged}

    mem_logs.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
    return {"source": "session_memory", "logs": mem_logs}


@router.post("/api/audit-logs")
def post_audit_log(
    payload: AuditLogCreateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    # Bind audit identity strictly to verified JWT caller (prevent actor spoofing)
    entry = record_audit_log(
        actor_id=user.id,
        actor_email=user.email,
        actor_name=user.full_name,
        module=payload.module,
        action=payload.action,
        target_id=payload.target_id,
        details=payload.details,
        user_token=user.access_token,
    )
    return {"success": True, "log": entry}
