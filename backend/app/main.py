import os
import sys
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Ensure backend/ is on sys.path whether run from root or backend/
BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.core.config import settings
from app.core.logging import logger
from app.api.routes_health import router as health_router
from app.api.routes_feeders import router as feeders_router
from app.api.routes_faults import router as faults_router
from app.api.routes_simulation import router as simulation_router
from app.api.routes_reports import router as reports_router
from app.api.routes_users import router as users_router

app = FastAPI(
    title=settings.APP_NAME,
    description="Intelligent Electrical Distribution Fault Detection, Classification and Location API for Ethiopian Electric Utility (EEU)",
    version=settings.VERSION,
    docs_url="/docs" if settings.ENVIRONMENT != "production" else None,
    redoc_url="/redoc" if settings.ENVIRONMENT != "production" else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)

app.include_router(health_router)
app.include_router(feeders_router)
app.include_router(faults_router)
app.include_router(simulation_router)
app.include_router(reports_router)
app.include_router(users_router)


@app.get("/")
def read_root():
    return {
        "platform": "GridSight AI",
        "organization": "Ethiopian Electric Utility (EEU)",
        "status": "Operational",
    }


if __name__ == "__main__":
    import uvicorn
    logger.info("Starting GridSight AI FastAPI backend on port %s", settings.PORT)
    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.PORT, reload=False)
