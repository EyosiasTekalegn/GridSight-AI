from fastapi import APIRouter
from app.core.config import settings
from app.engine.opendss_sim import check_opendss_status
from app.engine.flitc_bridge import inspect_flitc_components

router = APIRouter(tags=["System & Health"])


@router.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "environment": settings.ENVIRONMENT,
        "supabase_configured": settings.supabase_configured,
        "opendss": check_opendss_status(),
    }


@router.get("/api/engine/status")
def engine_status():
    dss = check_opendss_status()
    components = inspect_flitc_components()
    components.append({
        "component": "OpenDSS Circuit Simulator (opendssdirect.py)",
        "status": "Active" if dss["available"] else "Unavailable",
        "detail": dss.get("error") or f"OpenDSS {dss.get('version')} loaded",
    })
    return {"components": components, "supabase_configured": settings.supabase_configured}
