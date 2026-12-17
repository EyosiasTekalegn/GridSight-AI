from typing import Optional, Dict, Any, List
from datetime import datetime, timezone
import uuid
from app.core.config import settings
from app.core.logging import logger
from app.database.memory_store import memory_store


_cached_admin_client = None


def get_supabase_admin_client():
    global _cached_admin_client
    if _cached_admin_client is not None:
        return _cached_admin_client
    if not settings.SUPABASE_URL or not settings.SUPABASE_SECRET_KEY:
        return None
    try:
        from supabase import create_client  # type: ignore
        _cached_admin_client = create_client(settings.SUPABASE_URL, settings.SUPABASE_SECRET_KEY)
        return _cached_admin_client
    except Exception as exc:
        logger.warning("Failed to initialize Supabase server client: %s", exc)
        return None


def record_audit_log(
    actor_email: str,
    actor_name: str,
    module: str,
    action: str,
    details: str,
    target_id: Optional[str] = None,
    actor_id: Optional[str] = None,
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

    client = get_supabase_admin_client()
    if client is not None:
        try:
            client.table("audit_logs").insert({
                "actor_id": actor_id,
                "actor_email": actor_email,
                "actor_name": actor_name,
                "module": module,
                "action": action,
                "target_id": target_id,
                "details": details,
            }).execute()
        except Exception as exc:
            logger.warning("Failed to persist audit log to Supabase: %s", exc)
    return entry


def fetch_audit_logs(limit: int = 100) -> Optional[List[Dict[str, Any]]]:
    client = get_supabase_admin_client()
    if client is None:
        return None
    try:
        res = client.table("audit_logs").select("*").order("created_at", desc=True).limit(limit).execute()
        return res.data
    except Exception as exc:
        logger.warning("Could not query audit_logs from Supabase: %s", exc)
        return None


def persist_fault_analysis(record: Dict[str, Any]) -> bool:
    client = get_supabase_admin_client()
    if client is None or not record.get("created_by"):
        return False
    try:
        client.table("fault_analyses").insert({
            "analysis_code": record["analysis_id"],
            "feeder_code": record["feeder_id"],
            "fault_detected": record["fault_detected"],
            "fault_type": record["fault_type"],
            "suspected_branch": record["suspected_branch"],
            "estimated_distance_km": record["estimated_distance_km"],
            "distance_method": record["distance_method"],
            "ranking_score_note": record["ranking_score_note"],
            "candidates": record["candidates"],
            "electrical_evidence": record["electrical_evidence"],
            "cwt_summary": record["cwt_summary"],
            "engine_statuses": record["engine_statuses"],
            "measurement_quality": record["measurement_quality"],
            "duration_ms": record["duration_ms"],
            "data_origin": record["data_origin"],
            "created_by": record["created_by"],
        }).execute()
        return True
    except Exception as exc:
        logger.warning("Could not persist fault analysis to Supabase: %s", exc)
        return False


def fetch_fault_events(limit: int = 50) -> Optional[List[Dict[str, Any]]]:
    client = get_supabase_admin_client()
    if client is None:
        return None
    try:
        res = client.table("fault_analyses").select("*").order("created_at", desc=True).limit(limit).execute()
        rows = res.data or []
        return [
            {
                "analysis_id": row.get("analysis_code", ""),
                "feeder_id": row.get("feeder_code", ""),
                "fault_detected": bool(row.get("fault_detected")),
                "fault_type": row.get("fault_type", ""),
                "suspected_branch": row.get("suspected_branch", ""),
                "estimated_distance_km": (
                    float(row["estimated_distance_km"])
                    if row.get("estimated_distance_km") is not None
                    else None
                ),
                "distance_method": row.get("distance_method", ""),
                "ranking_score_note": row.get("ranking_score_note", ""),
                "measurement_quality": row.get("measurement_quality")
                or {"valid": True, "completeness_pct": 100, "input_mode": "Database Record"},
                "electrical_evidence": row.get("electrical_evidence") or {},
                "cwt_summary": row.get("cwt_summary") or {},
                "candidates": row.get("candidates") or [],
                "engine_statuses": row.get("engine_statuses") or [],
                "duration_ms": int(row.get("duration_ms") or 0),
                "data_origin": row.get("data_origin") or "Database Record",
                "created_at": row.get("created_at", ""),
            }
            for row in rows
        ]
    except Exception as exc:
        logger.warning("Could not query fault_analyses from Supabase: %s", exc)
        return None
