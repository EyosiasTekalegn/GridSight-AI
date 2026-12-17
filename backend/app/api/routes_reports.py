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
    if db_reports is not None:
        return {"source": "supabase", "reports": db_reports}

    reports = (
        memory_store.reports
        if user.is_admin
        else [r for r in memory_store.reports if r.get("created_by") == user.id]
    )
    return {"source": "session_memory", "reports": reports}


@router.get("/api/data-sources")
def list_data_sources(user: AuthenticatedUser = Depends(require_permission("view_sources"))):
    db_sources = fetch_data_sources_db(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    if db_sources is not None:
        return {"source": "supabase", "data_sources": db_sources}

    sources = (
        memory_store.data_sources
        if user.is_admin
        else [d for d in memory_store.data_sources if d.get("uploaded_by") == user.id]
    )
    return {"source": "session_memory", "data_sources": sources}
