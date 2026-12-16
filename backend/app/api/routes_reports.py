from fastapi import APIRouter
from app.database.memory_store import memory_store

router = APIRouter(tags=["Reports & Data Sources"])


@router.get("/api/reports")
def list_reports():
    return {"reports": memory_store.reports}


@router.get("/api/data-sources")
def list_data_sources():
    return {"data_sources": memory_store.data_sources}
