from fastapi import APIRouter, Depends

from app.core.config import settings
from app.core.security import AuthenticatedUser, get_current_user
from app.engine.flitc_bridge import inspect_flitc_assets, inspect_flitc_components
from app.engine.opendss_sim import check_opendss_status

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
def engine_status(user: AuthenticatedUser = Depends(get_current_user)):
    dss = check_opendss_status()
    components = inspect_flitc_components()
    components.append({
        "component": "Distribution Circuit Solver (OpenDSS)",
        "status": "Active" if dss["available"] else "Unavailable",
        "detail": dss.get("error") or f"OpenDSS {dss.get('version')} loaded",
    })
    return {
        "components": components,
        "flitc_assets": inspect_flitc_assets(),
        "supabase_configured": settings.supabase_configured,
    }
