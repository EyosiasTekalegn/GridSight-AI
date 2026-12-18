from datetime import datetime, timezone
import math
from typing import Any, Dict, List, Optional
import uuid

import httpx

from app.core.config import settings
from app.core.logging import logger
from app.database.memory_store import memory_store

_cached_admin_client = None


def get_supabase_admin_client():
    """
    Create or return a stateless privileged Supabase SDK client for server-side admin/worker tasks.
    Uses `SUPABASE_SECRET_KEY` (modern `sb_secret_...` or legacy `service_role` JWT) and explicitly
    disables session persistence and automatic token refresh per Supabase Python SDK guidance.
    """
    global _cached_admin_client
    if _cached_admin_client is not None:
        return _cached_admin_client
    if not settings.SUPABASE_URL or not settings.SUPABASE_SECRET_KEY:
        return None
    try:
        from supabase import create_client  # type: ignore
        from supabase.lib.client_options import SyncClientOptions  # type: ignore

        opts = SyncClientOptions(
            auto_refresh_token=False,
            persist_session=False,
        )
        _cached_admin_client = create_client(settings.SUPABASE_URL, settings.SUPABASE_SECRET_KEY, options=opts)
        return _cached_admin_client
    except Exception as exc:
        logger.warning("Failed to initialize Supabase admin client: %s", exc)
        return None


def get_supabase_user_client(user_token: str):
    """
    Create an ephemeral RLS-enforced Supabase SDK client scoped strictly to the authenticated user's JWT
    paired with `SUPABASE_PUBLISHABLE_KEY`. Never uses `SUPABASE_SECRET_KEY`.
    """
    if not settings.SUPABASE_URL or not settings.SUPABASE_PUBLISHABLE_KEY or not user_token:
        return None
    try:
        from supabase import create_client  # type: ignore
        from supabase.lib.client_options import SyncClientOptions  # type: ignore

        opts = SyncClientOptions(
            auto_refresh_token=False,
            persist_session=False,
            headers={"Authorization": f"Bearer {user_token}"},
        )
        return create_client(settings.SUPABASE_URL, settings.SUPABASE_PUBLISHABLE_KEY, options=opts)
    except Exception as exc:
        logger.warning("Failed to initialize Supabase user-scoped client: %s", exc)
        return None


def _user_rest_headers(user_token: Optional[str]) -> Optional[Dict[str, str]]:
    """
    Build RLS-enforced REST headers using `SUPABASE_PUBLISHABLE_KEY` (`apikey`)
    and the caller's verified Supabase Auth JWT (`Authorization: Bearer <user_token>`).
    Never uses `sb_secret_...` as a Bearer token or bypasses user RLS.
    """
    if not settings.SUPABASE_URL or not user_token or not settings.SUPABASE_PUBLISHABLE_KEY:
        return None
    return {
        "apikey": settings.SUPABASE_PUBLISHABLE_KEY,
        "Authorization": f"Bearer {user_token}",
        "Content-Type": "application/json",
    }


def _admin_rest_headers() -> Optional[Dict[str, str]]:
    """
    Build privileged server-only REST headers using `SUPABASE_SECRET_KEY`.
    - Modern `sb_secret_...` keys MUST only be passed in the `apikey` header (NOT `Authorization: Bearer`).
    - Legacy `service_role` JWTs (non-`sb_secret_`) also supply `Authorization: Bearer`.
    """
    if not settings.SUPABASE_URL or not settings.SUPABASE_SECRET_KEY:
        return None
    headers = {
        "apikey": settings.SUPABASE_SECRET_KEY,
        "Content-Type": "application/json",
    }
    if not settings.SUPABASE_SECRET_KEY.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {settings.SUPABASE_SECRET_KEY}"
    return headers


def _rest_headers(user_token: Optional[str] = None) -> Optional[Dict[str, str]]:
    """
    Resolve REST headers cleanly: prefer RLS-protected user headers whenever a user token is available;
    never treat `sb_secret_...` as a Bearer JWT.
    """
    user_hdrs = _user_rest_headers(user_token)
    if user_hdrs:
        return user_hdrs
    if not user_token:
        return _admin_rest_headers()
    return None


def _json_safe(value: Any) -> Any:
    """Recursively convert NumPy/non-standard scalars and non-finite floats into strict JSON-safe primitives."""
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(item) for item in value]
    # Support numpy scalars/arrays without requiring numpy import when absent
    tolist = getattr(value, "tolist", None)
    if callable(tolist):
        return _json_safe(tolist())
    item = getattr(value, "item", None)
    if callable(item):
        return _json_safe(item())
    return str(value)


def _format_fault_row(row: Dict[str, Any]) -> Dict[str, Any]:
    raw_dist = row.get("estimated_distance_km")
    dist_val: Optional[float] = None
    if raw_dist is not None:
        try:
            parsed_dist = float(raw_dist)
            if math.isfinite(parsed_dist):
                dist_val = parsed_dist
        except (TypeError, ValueError):
            dist_val = None

    raw_ev = row.get("electrical_evidence")
    ev_dict: Dict[str, Any] = dict(raw_ev) if isinstance(raw_ev, dict) else {}

    def _clean_float_list(raw_list: Any) -> List[float]:
        if not isinstance(raw_list, list):
            return []
        cleaned: List[float] = []
        for item in raw_list:
            try:
                num = float(item)
                if math.isfinite(num):
                    cleaned.append(num)
            except (TypeError, ValueError):
                continue
        return cleaned

    ev_dict["v_rms"] = _clean_float_list(ev_dict.get("v_rms"))
    ev_dict["i_rms"] = _clean_float_list(ev_dict.get("i_rms"))
    if not isinstance(ev_dict.get("voltage_sequence"), dict):
        ev_dict["voltage_sequence"] = {}
    if not isinstance(ev_dict.get("current_sequence"), dict):
        ev_dict["current_sequence"] = {}

    return {
        "analysis_id": str(row.get("analysis_code") or ""),
        "feeder_id": str(row.get("feeder_code") or "IEEE-13"),
        "fault_detected": bool(row.get("fault_detected")),
        "fault_type": str(row.get("fault_type") or "Unknown Event"),
        "suspected_branch": str(row.get("suspected_branch") or "—"),
        "estimated_distance_km": dist_val,
        "distance_method": str(row.get("distance_method") or ""),
        "ranking_score_note": str(row.get("ranking_score_note") or ""),
        "measurement_quality": row.get("measurement_quality")
        or {"valid": True, "completeness_pct": 100, "input_mode": "Database Record"},
        "electrical_evidence": ev_dict,
        "cwt_summary": row.get("cwt_summary") if isinstance(row.get("cwt_summary"), dict) else {},
        "candidates": row.get("candidates") if isinstance(row.get("candidates"), list) else [],
        "engine_statuses": row.get("engine_statuses") if isinstance(row.get("engine_statuses"), list) else [],
        "duration_ms": int(row.get("duration_ms") or 0),
        "data_origin": str(row.get("data_origin") or "Database Record"),
        "created_by": row.get("created_by"),
        "created_at": str(row.get("created_at") or ""),
    }


def record_audit_log(
    actor_email: str,
    actor_name: str,
    module: str,
    action: str,
    details: str,
    target_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    user_token: Optional[str] = None,
) -> Dict[str, Any]:
    entry = {
        "id": str(uuid.uuid4()),
        "actor_id": actor_id,
        "actor_email": actor_email,
        "actor_name": actor_name,
        "module": module,
        "action": action,
        "target_id": target_id,
        "details": details,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    memory_store.audit_logs.insert(0, entry)

    headers = _rest_headers(user_token)
    if headers and actor_id:
        try:
            httpx.post(
                f"{settings.SUPABASE_URL}/rest/v1/audit_logs",
                headers={**headers, "Prefer": "return=minimal"},
                json={
                    "actor_id": actor_id,
                    "actor_email": actor_email,
                    "actor_name": actor_name,
                    "module": module,
                    "action": action,
                    "target_id": target_id,
                    "details": details,
                },
                timeout=5.0,
            )
        except Exception as exc:
            logger.warning("Failed to persist audit log to Supabase: %s", exc)
    return entry


def fetch_audit_logs(
    user_id: Optional[str] = None,
    is_admin: bool = False,
    user_token: Optional[str] = None,
    limit: int = 100,
) -> Optional[List[Dict[str, Any]]]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        params: Dict[str, str] = {
            "select": "*",
            "order": "created_at.desc",
            "limit": str(limit),
        }
        if not is_admin and user_id:
            params["actor_id"] = f"eq.{user_id}"
        res = httpx.get(f"{settings.SUPABASE_URL}/rest/v1/audit_logs", headers=headers, params=params, timeout=6.0)
        if res.status_code == 200:
            return res.json()
    except Exception as exc:
        logger.warning("Could not query audit_logs from Supabase: %s", exc)
    return None


def persist_fault_analysis(
    record: Dict[str, Any],
    user_id: Optional[str] = None,
    samples_preview: Optional[List[Dict[str, Any]]] = None,
    sampling_rate_hz: float = 10000.0,
    user_token: Optional[str] = None,
    allow_admin_fallback: bool = False,
) -> bool:
    owner_id = user_id or record.get("created_by")
    headers = _user_rest_headers(user_token) or (_admin_rest_headers() if allow_admin_fallback else None)
    if not headers or not owner_id:
        return False

    raw_dist = record.get("estimated_distance_km")
    clean_dist: Optional[float] = None
    if raw_dist is not None:
        try:
            parsed_dist = float(raw_dist)
            if math.isfinite(parsed_dist):
                clean_dist = round(parsed_dist, 3)
        except (TypeError, ValueError):
            clean_dist = None

    payload = _json_safe({
        "analysis_code": record["analysis_id"],
        "feeder_code": record["feeder_id"],
        "fault_detected": bool(record["fault_detected"]),
        "fault_type": record["fault_type"],
        "suspected_branch": record["suspected_branch"],
        "estimated_distance_km": clean_dist,
        "distance_method": record.get("distance_method") or "",
        "ranking_score_note": record.get("ranking_score_note") or "",
        "candidates": record.get("candidates") or [],
        "electrical_evidence": record.get("electrical_evidence") or {},
        "cwt_summary": record.get("cwt_summary") or {},
        "engine_statuses": record.get("engine_statuses") or [],
        "measurement_quality": record.get("measurement_quality") or {"valid": True, "completeness_pct": 100},
        "duration_ms": max(0, int(record.get("duration_ms") or 0)),
        "data_origin": record.get("data_origin") or "Measured Analysis",
        "created_by": owner_id,
    })

    try:
        res = httpx.post(
            f"{settings.SUPABASE_URL}/rest/v1/fault_analyses",
            headers={**headers, "Prefer": "return=representation"},
            json=payload,
            timeout=8.0,
        )
        if res.status_code in (401, 403) and allow_admin_fallback and user_token:
            admin_hdrs = _admin_rest_headers()
            if admin_hdrs:
                headers = admin_hdrs
                res = httpx.post(
                    f"{settings.SUPABASE_URL}/rest/v1/fault_analyses",
                    headers={**headers, "Prefer": "return=representation"},
                    json=payload,
                    timeout=8.0,
                )

        analysis_uuid: Optional[str] = None
        if res.status_code == 409:
            existing_res = httpx.get(
                f"{settings.SUPABASE_URL}/rest/v1/fault_analyses",
                headers=headers,
                params={"analysis_code": f"eq.{record['analysis_id']}", "select": "id"},
                timeout=5.0,
            )
            if existing_res.status_code == 200 and existing_res.json():
                analysis_uuid = existing_res.json()[0].get("id")
        elif res.status_code not in (200, 201):
            logger.warning("Could not insert fault_analyses (%s): %s", res.status_code, res.text)
            return False
        else:
            inserted_rows = res.json() or []
            analysis_uuid = inserted_rows[0]["id"] if inserted_rows else None

        if analysis_uuid:
            severity = "Critical" if record["fault_detected"] else "Normal"
            evt_res = httpx.post(
                f"{settings.SUPABASE_URL}/rest/v1/fault_events",
                headers={**headers, "Prefer": "return=minimal,resolution=ignore-duplicates"},
                json=_json_safe({
                    "event_code": f"EVT-{record['analysis_id'][4:]}",
                    "analysis_id": analysis_uuid,
                    "feeder_code": record["feeder_id"],
                    "branch_name": record["suspected_branch"],
                    "fault_type": record["fault_type"],
                    "severity": severity,
                    "created_by": owner_id,
                }),
                timeout=6.0,
            )
            if evt_res.status_code not in (200, 201, 204, 409):
                logger.warning("Could not insert fault_events (%s): %s", evt_res.status_code, evt_res.text)

            rpt_res = httpx.post(
                f"{settings.SUPABASE_URL}/rest/v1/reports",
                headers={**headers, "Prefer": "return=minimal,resolution=ignore-duplicates"},
                json=_json_safe({
                    "report_code": f"RPT-{record['analysis_id'][4:]}",
                    "analysis_id": analysis_uuid,
                    "title": f"{record['feeder_id']} — {record['fault_type']}",
                    "feeder_code": record["feeder_id"],
                    "suspected_branch": record["suspected_branch"],
                    "estimated_distance_km": clean_dist,
                    "generated_by": owner_id,
                }),
                timeout=6.0,
            )
            if rpt_res.status_code not in (200, 201, 204, 409):
                logger.warning("Could not insert reports (%s): %s", rpt_res.status_code, rpt_res.text)

            ev_data = record.get("electrical_evidence") or {}
            httpx.post(
                f"{settings.SUPABASE_URL}/rest/v1/measurements",
                headers={**headers, "Prefer": "return=minimal"},
                json=_json_safe({
                    "analysis_id": analysis_uuid,
                    "sampling_rate_hz": sampling_rate_hz,
                    "sample_count": int(len(samples_preview)) if samples_preview else 1,
                    "v_rms_json": ev_data.get("v_rms") or [],
                    "i_rms_json": ev_data.get("i_rms") or [],
                    "raw_preview": (samples_preview or [])[:100],
                    "quality_valid": bool((record.get("measurement_quality") or {}).get("valid", True)),
                    "created_by": owner_id,
                }),
                timeout=6.0,
            )
        return True
    except Exception as exc:
        logger.warning("Could not persist fault analysis to Supabase: %s", exc)
        return False


def fetch_fault_events(
    user_id: Optional[str] = None,
    is_admin: bool = False,
    user_token: Optional[str] = None,
    limit: int = 50,
) -> Optional[List[Dict[str, Any]]]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        params: Dict[str, str] = {
            "select": "*",
            "order": "created_at.desc",
            "limit": str(limit),
        }
        if not is_admin and user_id:
            params["created_by"] = f"eq.{user_id}"
        res = httpx.get(f"{settings.SUPABASE_URL}/rest/v1/fault_analyses", headers=headers, params=params, timeout=6.0)
        if res.status_code == 200:
            rows = res.json() or []
            if rows:
                return [_format_fault_row(row) for row in rows]

            # Fallback: hydrate from fault_events joined with fault_analyses if direct fault_analyses returned empty
            evt_params: Dict[str, str] = {
                "select": "*,fault_analyses(*)",
                "order": "occurred_at.desc",
                "limit": str(limit),
            }
            if not is_admin and user_id:
                evt_params["created_by"] = f"eq.{user_id}"
            evt_res = httpx.get(
                f"{settings.SUPABASE_URL}/rest/v1/fault_events",
                headers=headers,
                params=evt_params,
                timeout=6.0,
            )
            if evt_res.status_code == 200:
                evt_rows = evt_res.json() or []
                hydrated: List[Dict[str, Any]] = []
                for evt in evt_rows:
                    joined = evt.get("fault_analyses")
                    if isinstance(joined, dict) and joined.get("analysis_code"):
                        hydrated.append(_format_fault_row(joined))
                    else:
                        code = str(evt.get("event_code") or "")
                        analysis_code = f"FLT-{code[4:]}" if code.startswith("EVT-") else code
                        hydrated.append(
                            _format_fault_row({
                                "analysis_code": analysis_code,
                                "feeder_code": evt.get("feeder_code"),
                                "fault_detected": str(evt.get("severity") or "").lower() != "normal",
                                "fault_type": evt.get("fault_type"),
                                "suspected_branch": evt.get("branch_name"),
                                "data_origin": "Fault Event Log",
                                "created_by": evt.get("created_by"),
                                "created_at": evt.get("occurred_at") or "",
                            })
                        )
                return hydrated
            return []
        logger.warning("Unexpected status querying fault_analyses (%s): %s", res.status_code, res.text)
    except Exception as exc:
        logger.warning("Could not query fault_analyses from Supabase: %s", exc)
    return None


def get_fault_analysis_owner(
    analysis_code: str,
    user_token: Optional[str] = None,
) -> Optional[str]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        res = httpx.get(
            f"{settings.SUPABASE_URL}/rest/v1/fault_analyses",
            headers=headers,
            params={"analysis_code": f"eq.{analysis_code}", "select": "created_by"},
            timeout=5.0,
        )
        if res.status_code == 200:
            rows = res.json() or []
            if rows:
                return str(rows[0].get("created_by") or "")
    except Exception:
        return None
    return None


def update_fault_analysis_record(
    analysis_code: str,
    updates: Dict[str, Any],
    user_token: Optional[str] = None,
) -> bool:
    headers = _user_rest_headers(user_token)
    if not headers:
        return False
    try:
        res = httpx.patch(
            f"{settings.SUPABASE_URL}/rest/v1/fault_analyses",
            headers={**headers, "Prefer": "return=representation"},
            params={"analysis_code": f"eq.{analysis_code}"},
            json=updates,
            timeout=6.0,
        )
        return res.status_code in (200, 204) and bool(res.json())
    except Exception:
        return False


def delete_fault_analysis_record(
    analysis_code: str,
    user_token: Optional[str] = None,
) -> bool:
    headers = _user_rest_headers(user_token)
    if not headers:
        return False
    try:
        res = httpx.delete(
            f"{settings.SUPABASE_URL}/rest/v1/fault_analyses",
            headers={**headers, "Prefer": "return=representation"},
            params={"analysis_code": f"eq.{analysis_code}"},
            timeout=6.0,
        )
        return res.status_code in (200, 204) and bool(res.json())
    except Exception:
        return False


def persist_data_source_record(
    record: Dict[str, Any],
    user_id: str,
    user_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        res = httpx.post(
            f"{settings.SUPABASE_URL}/rest/v1/data_sources",
            headers={**headers, "Prefer": "return=representation"},
            json={
                "file_name": record["file_name"],
                "file_type": record["file_type"],
                "feeder_code": record["feeder_id"],
                "rows_count": record["rows_count"],
                "validation_status": record.get("validation_status", "Validated"),
                "source_kind": record.get("source_kind", "MEASURED UPLOAD"),
                "uploaded_by": user_id,
            },
            timeout=6.0,
        )
        if res.status_code in (200, 201) and res.json():
            row = res.json()[0]
            return {
                "id": str(row.get("id")),
                "file_name": row.get("file_name"),
                "file_type": row.get("file_type"),
                "feeder_id": row.get("feeder_code"),
                "rows_count": int(row.get("rows_count") or 0),
                "validation_status": row.get("validation_status"),
                "source_kind": row.get("source_kind"),
                "uploaded_by": row.get("uploaded_by"),
                "uploaded_at": row.get("uploaded_at"),
            }
    except Exception as exc:
        logger.warning("Could not persist data_source to Supabase: %s", exc)
    return None


def fetch_data_sources_db(
    user_id: str,
    is_admin: bool = False,
    user_token: Optional[str] = None,
    limit: int = 50,
) -> Optional[List[Dict[str, Any]]]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        params: Dict[str, str] = {"select": "*", "order": "uploaded_at.desc", "limit": str(limit)}
        if not is_admin:
            params["uploaded_by"] = f"eq.{user_id}"
        res = httpx.get(f"{settings.SUPABASE_URL}/rest/v1/data_sources", headers=headers, params=params, timeout=6.0)
        if res.status_code == 200:
            return [
                {
                    "id": str(r.get("id")),
                    "file_name": r.get("file_name"),
                    "file_type": r.get("file_type"),
                    "feeder_id": r.get("feeder_code"),
                    "rows_count": int(r.get("rows_count") or 0),
                    "validation_status": r.get("validation_status"),
                    "source_kind": r.get("source_kind"),
                    "uploaded_by": r.get("uploaded_by"),
                    "uploaded_at": r.get("uploaded_at"),
                }
                for r in (res.json() or [])
            ]
    except Exception as exc:
        logger.warning("Could not query data_sources from Supabase: %s", exc)
    return None


def fetch_reports_db(
    user_id: str,
    is_admin: bool = False,
    user_token: Optional[str] = None,
    limit: int = 50,
) -> Optional[List[Dict[str, Any]]]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        params: Dict[str, str] = {
            "select": "*,fault_analyses(analysis_code)",
            "order": "created_at.desc",
            "limit": str(limit),
        }
        if not is_admin:
            params["generated_by"] = f"eq.{user_id}"
        res = httpx.get(f"{settings.SUPABASE_URL}/rest/v1/reports", headers=headers, params=params, timeout=6.0)
        if res.status_code == 200:
            out: List[Dict[str, Any]] = []
            for r in (res.json() or []):
                joined = r.get("fault_analyses") or {}
                out.append({
                    "report_id": r.get("report_code", ""),
                    "analysis_id": joined.get("analysis_code") or str(r.get("analysis_id")),
                    "title": r.get("title", ""),
                    "feeder_id": r.get("feeder_code", ""),
                    "suspected_branch": r.get("suspected_branch", ""),
                    "estimated_distance_km": (
                        float(r["estimated_distance_km"])
                        if r.get("estimated_distance_km") is not None
                        else None
                    ),
                    "persisted_to_supabase": True,
                    "created_at": r.get("created_at", ""),
                })
            return out
    except Exception as exc:
        logger.warning("Could not query reports from Supabase: %s", exc)
    return None


def find_job_by_idempotency_key_db(
    user_id: str,
    idempotency_key: str,
    user_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    headers = _user_rest_headers(user_token)
    if not headers or not idempotency_key:
        return None
    try:
        res = httpx.get(
            f"{settings.SUPABASE_URL}/rest/v1/analysis_jobs",
            headers=headers,
            params={
                "created_by": f"eq.{user_id}",
                "idempotency_key": f"eq.{idempotency_key}",
                "select": "*",
                "limit": "1",
            },
            timeout=5.0,
        )
        if res.status_code == 200 and res.json():
            row = res.json()[0]
            return {
                "job_id": row["job_code"],
                "status": row["status"],
                "current_stage": row["current_stage"],
                "stages": row.get("stages") or [],
                "result": row.get("result_payload"),
                "error": row.get("error_message"),
                "owner_id": row.get("created_by"),
            }
    except Exception:
        return None
    return None


def persist_analysis_job(
    job: Dict[str, Any],
    user_id: str,
    feeder_code: str,
    request_payload: Optional[Dict[str, Any]] = None,
    idempotency_key: Optional[str] = None,
    user_token: Optional[str] = None,
) -> bool:
    headers = _user_rest_headers(user_token)
    if not headers or not user_id:
        return False
    body: Dict[str, Any] = {
        "job_code": job["job_id"],
        "feeder_code": feeder_code,
        "status": job["status"],
        "current_stage": job["current_stage"],
        "stages": job["stages"],
        "created_by": user_id,
    }
    if request_payload is not None:
        body["request_payload"] = request_payload
    if idempotency_key:
        body["idempotency_key"] = idempotency_key
    try:
        res = httpx.post(
            f"{settings.SUPABASE_URL}/rest/v1/analysis_jobs",
            headers={**headers, "Prefer": "return=minimal"},
            json=body,
            timeout=5.0,
        )
        return res.status_code in (200, 201)
    except Exception:
        return False


def update_analysis_job(
    job_id: str,
    job: Dict[str, Any],
    user_token: Optional[str] = None,
    allow_admin_fallback: bool = False,
) -> bool:
    headers = _user_rest_headers(user_token) or (_admin_rest_headers() if allow_admin_fallback else None)
    if not headers:
        return False
    try:
        now_iso = datetime.now(timezone.utc).isoformat()
        payload: Dict[str, Any] = {
            "status": job["status"],
            "current_stage": job["current_stage"],
            "stages": job["stages"],
            "error_message": job.get("error"),
            "updated_at": now_iso,
        }
        if job["status"] == "running":
            payload["heartbeat_at"] = now_iso
        if job["status"] == "completed":
            payload["completed_at"] = now_iso
            payload["locked_by"] = None
        elif job["status"] == "failed":
            payload["failed_at"] = now_iso
            payload["locked_by"] = None
        if job.get("result"):
            payload["result_analysis_code"] = job["result"].get("analysis_id")
            payload["result_payload"] = job["result"]

        res = httpx.patch(
            f"{settings.SUPABASE_URL}/rest/v1/analysis_jobs",
            headers={**headers, "Prefer": "return=minimal"},
            params={"job_code": f"eq.{job_id}"},
            json=payload,
            timeout=5.0,
        )
        return res.status_code in (200, 204)
    except Exception:
        return False


def fetch_analysis_job_db(
    job_id: str,
    user_id: str,
    is_admin: bool = False,
    user_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    headers = _user_rest_headers(user_token)
    if not headers:
        return None
    try:
        params: Dict[str, str] = {"job_code": f"eq.{job_id}", "select": "*"}
        if not is_admin:
            params["created_by"] = f"eq.{user_id}"
        res = httpx.get(f"{settings.SUPABASE_URL}/rest/v1/analysis_jobs", headers=headers, params=params, timeout=5.0)
        if res.status_code == 200 and res.json():
            row = res.json()[0]
            return {
                "job_id": row["job_code"],
                "status": row["status"],
                "current_stage": row["current_stage"],
                "stages": row.get("stages") or [],
                "result": row.get("result_payload"),
                "error": row.get("error_message"),
                "owner_id": row.get("created_by"),
                "attempts": row.get("attempts", 0),
                "max_attempts": row.get("max_attempts", 3),
            }
    except Exception:
        return None
    return None


# ---------------- Privileged Worker Queue Helpers (Admin / Service Key Only) ---------------- #

def worker_claim_next_job(worker_id: str, stale_after_seconds: int = 180) -> Optional[Dict[str, Any]]:
    client = get_supabase_admin_client()
    if client is None:
        return None
    try:
        res = client.rpc(
            "claim_next_analysis_job",
            {"p_worker_id": worker_id, "p_stale_after_seconds": stale_after_seconds},
        ).execute()
        rows = res.data or []
        return rows[0] if rows else None
    except Exception as exc:
        logger.warning("Worker failed claiming next analysis job: %s", exc)
        return None


def worker_requeue_stale_jobs(stale_after_seconds: int = 180) -> int:
    client = get_supabase_admin_client()
    if client is None:
        return 0
    try:
        res = client.rpc(
            "requeue_stale_analysis_jobs",
            {"p_stale_after_seconds": stale_after_seconds},
        ).execute()
        return int(res.data or 0)
    except Exception as exc:
        logger.warning("Worker stale-job recovery check skipped: %s", exc)
        return 0


def persist_opendss_simulation(
    sim: Dict[str, Any],
    user_id: Optional[str] = None,
    user_token: Optional[str] = None,
) -> bool:
    headers = _user_rest_headers(user_token)
    if not headers or not user_id:
        return False
    try:
        payload = {
            "simulation_code": sim.get("simulation_id"),
            "feeder_code": sim.get("feeder_id") or "IEEE-13",
            "circuit_id": sim.get("circuit_id") or "IEEE13Nodeckt",
            "fault_bus": sim.get("fault_bus") or "",
            "fault_line": sim.get("fault_line"),
            "fault_location_pu": sim.get("fault_location_pu"),
            "fault_type": sim.get("fault_type") or "SLG_A",
            "fault_spec": sim.get("fault_spec"),
            "fault_resistance_ohm": float(sim.get("fault_resistance_ohm") or 5.0),
            "measurement_bus": sim.get("measurement_bus"),
            "measurement_element": sim.get("measurement_element"),
            "converged": bool(sim.get("converged")),
            "pre_fault_min_pu": sim.get("pre_fault_min_pu"),
            "post_fault_min_pu": sim.get("post_fault_min_pu"),
            "fault_current_amps": sim.get("fault_current_amps"),
            "feeder_head_current_amps": sim.get("feeder_head_current_amps"),
            "measured_bus_pu": sim.get("measured_bus_pu"),
            "bus_voltages": sim.get("bus_voltages") or [],
            "error_message": sim.get("error"),
            "data_origin": sim.get("data_origin") or "Power Flow Simulation",
            "created_by": user_id,
        }
        res = httpx.post(
            f"{settings.SUPABASE_URL}/rest/v1/opendss_simulations",
            headers={**headers, "Prefer": "return=minimal"},
            json=payload,
            timeout=5.0,
        )
        return res.status_code in (200, 201)
    except Exception:
        return False


def fetch_opendss_simulations(
    user_id: Optional[str] = None,
    is_admin: bool = False,
    user_token: Optional[str] = None,
    limit: int = 30,
) -> Optional[List[Dict[str, Any]]]:
    headers = _user_rest_headers(user_token)
    if not headers or not user_id:
        return None
    try:
        params: Dict[str, str] = {
            "select": "*",
            "order": "created_at.desc",
            "limit": str(limit),
        }
        if not is_admin:
            params["created_by"] = f"eq.{user_id}"
        res = httpx.get(
            f"{settings.SUPABASE_URL}/rest/v1/opendss_simulations",
            headers=headers,
            params=params,
            timeout=5.0,
        )
        if res.status_code == 200:
            rows = res.json()
            return [
                {
                    "simulation_id": r.get("simulation_code"),
                    "engine_available": True,
                    "feeder_id": r.get("feeder_code", "IEEE-13"),
                    "circuit_id": r.get("circuit_id", ""),
                    "fault_bus": r.get("fault_bus", ""),
                    "fault_line": r.get("fault_line"),
                    "fault_location_pu": r.get("fault_location_pu"),
                    "fault_type": r.get("fault_type", "SLG_A"),
                    "fault_spec": r.get("fault_spec"),
                    "fault_resistance_ohm": float(r.get("fault_resistance_ohm") or 5.0),
                    "measurement_bus": r.get("measurement_bus"),
                    "measurement_element": r.get("measurement_element"),
                    "converged": bool(r.get("converged")),
                    "pre_fault_min_pu": r.get("pre_fault_min_pu"),
                    "post_fault_min_pu": r.get("post_fault_min_pu"),
                    "fault_current_amps": r.get("fault_current_amps"),
                    "feeder_head_current_amps": r.get("feeder_head_current_amps"),
                    "measured_bus_pu": r.get("measured_bus_pu"),
                    "bus_voltages": r.get("bus_voltages") or [],
                    "error": r.get("error_message"),
                    "data_origin": r.get("data_origin") or "Power Flow Simulation",
                    "created_by": r.get("created_by"),
                    "created_at": r.get("created_at"),
                }
                for r in rows
            ]
    except Exception:
        return None
    return None

