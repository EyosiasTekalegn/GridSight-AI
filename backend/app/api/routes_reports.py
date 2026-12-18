from fastapi import APIRouter, Depends

from app.core.security import AuthenticatedUser, require_permission
from app.database.memory_store import memory_store
from app.integrations.supabase_client import fetch_data_sources_db, fetch_reports_db

router = APIRouter(tags=["Reports & Data Sources"])


@router.get("/api/reports")
def list_reports(user: AuthenticatedUser = Depends(require_permission("view_reports"))):
    db_reports = fetch_reports_db(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    mem_reports = (
        list(memory_store.reports)
        if user.is_admin
        else [r for r in memory_store.reports if r.get("created_by") == user.id]
    )
    if db_reports is not None:
        merged = list(db_reports)
        seen_ids = {r.get("report_id") for r in merged if r.get("report_id")}
        for r in mem_reports:
            rid = r.get("report_id")
            if rid and rid not in seen_ids:
                merged.append(r)
                seen_ids.add(rid)
        merged.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return {"source": "supabase", "reports": merged}

    mem_reports.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
    return {"source": "session_memory", "reports": mem_reports}


@router.get("/api/data-sources")
def list_data_sources(user: AuthenticatedUser = Depends(require_permission("view_sources"))):
    db_sources = fetch_data_sources_db(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    mem_sources = (
        list(memory_store.data_sources)
        if user.is_admin
        else [d for d in memory_store.data_sources if d.get("uploaded_by") == user.id]
    )
    if db_sources is not None:
        merged = list(db_sources)
        seen_keys = {
            f"{d.get('file_name')}|{d.get('feeder_id')}|{d.get('rows_count')}"
            for d in merged
        }
        for d in mem_sources:
            key = f"{d.get('file_name')}|{d.get('feeder_id')}|{d.get('rows_count')}"
            if key not in seen_keys:
                merged.append(d)
                seen_keys.add(key)
        merged.sort(key=lambda item: str(item.get("uploaded_at") or ""), reverse=True)
        return {"source": "supabase", "data_sources": merged}

    mem_sources.sort(key=lambda item: str(item.get("uploaded_at") or ""), reverse=True)
    return {"source": "session_memory", "data_sources": mem_sources}
