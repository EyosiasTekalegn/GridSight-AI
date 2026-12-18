import os
from typing import List
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    APP_NAME: str = "GridSight AI Backend"
    VERSION: str = "1.1.0"
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development")
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO")
    PORT: int = int(os.getenv("PORT", "8000"))

    SUPABASE_URL: str = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    SUPABASE_PUBLISHABLE_KEY: str = (
        os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("SUPABASE_ANON_KEY") or ""
    ).strip()
    SUPABASE_SECRET_KEY: str = (
        os.getenv("SUPABASE_SECRET_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY") or ""
    ).strip()
    SUPABASE_JWT_SECRET: str = os.getenv("SUPABASE_JWT_SECRET", "").strip()

    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000").strip().rstrip("/")
    CORS_ORIGINS: str = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,https://gridsight-ai.vercel.app",
    )

    # Background job execution mode:
    # - "worker": API enqueues persistent jobs in Supabase; standalone Render worker claims & runs them
    # - "inline": Single-service mode (API + in-process worker thread + DB persistence when available)
    JOB_WORKER_MODE: str = os.getenv("JOB_WORKER_MODE", "inline").strip().lower()
    WORKER_POLL_INTERVAL_SECONDS: float = float(os.getenv("WORKER_POLL_INTERVAL_SECONDS", "1.5"))
    WORKER_STALE_JOB_SECONDS: int = int(os.getenv("WORKER_STALE_JOB_SECONDS", "180"))

    @property
    def cors_origin_list(self) -> List[str]:
        origins: List[str] = []
        for raw in self.CORS_ORIGINS.split(","):
            origin = raw.strip().rstrip("/")
            if origin and origin != "*" and origin not in origins:
                origins.append(origin)
        if self.FRONTEND_URL and self.FRONTEND_URL != "*" and self.FRONTEND_URL not in origins:
            origins.append(self.FRONTEND_URL)
        if not origins:
            origins = ["http://localhost:3000"]
        return origins

    @property
    def cors_origin_regex(self) -> str:
        # Allow Vercel preview builds scoped to gridsight-ai-* and AI Studio previews,
        # while strictly rejecting arbitrary *.vercel.app domains.
        return r"^https://(?:gridsight-ai(?:-[a-z0-9-]+)?\.vercel\.app|ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app)$"

    @property
    def is_modern_secret_key(self) -> bool:
        return self.SUPABASE_SECRET_KEY.startswith("sb_secret_")

    @property
    def is_modern_publishable_key(self) -> bool:
        return self.SUPABASE_PUBLISHABLE_KEY.startswith("sb_publishable_")

    @property
    def supabase_configured(self) -> bool:
        return bool(self.SUPABASE_URL and (self.SUPABASE_SECRET_KEY or self.SUPABASE_PUBLISHABLE_KEY))

    @property
    def auth_verification_configured(self) -> bool:
        return bool(
            self.SUPABASE_JWT_SECRET
            or (self.SUPABASE_URL and (self.SUPABASE_PUBLISHABLE_KEY or self.SUPABASE_SECRET_KEY))
        )


settings = Settings()
