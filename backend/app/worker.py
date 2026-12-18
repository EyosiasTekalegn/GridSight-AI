"""
Standalone Render Background Worker for GridSight AI Persistent Fault-Analysis Queue.
Start Command (from backend/ root directory):
    python -m app.worker
"""
import os
import signal
import socket
import sys
import time

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.core.config import settings
from app.core.logging import logger
from app.integrations.supabase_client import (
    get_supabase_admin_client,
    worker_claim_next_job,
    worker_requeue_stale_jobs,
)
from app.services.job_manager import execute_claimed_db_job

_STOP_REQUESTED = False


def _handle_signal(signum, _frame):
    global _STOP_REQUESTED
    logger.info("Worker received signal %s; shutting down cleanly after current job.", signum)
    _STOP_REQUESTED = True


def main() -> int:
    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    worker_id = f"gridsight-worker-{socket.gethostname()}-{os.getpid()}"
    client = get_supabase_admin_client()
    if client is None:
        logger.error(
            "Cannot start background worker: SUPABASE_URL and SUPABASE_SECRET_KEY must be set."
        )
        return 1

    logger.info(
        "Starting GridSight AI durable background worker (%s), poll=%.1fs, stale=%ss",
        worker_id,
        settings.WORKER_POLL_INTERVAL_SECONDS,
        settings.WORKER_STALE_JOB_SECONDS,
    )

    recovered = worker_requeue_stale_jobs(settings.WORKER_STALE_JOB_SECONDS)
    if recovered:
        logger.info("Recovered %s abandoned analysis job(s) on startup.", recovered)

    while not _STOP_REQUESTED:
        job_row = worker_claim_next_job(
            worker_id=worker_id,
            stale_after_seconds=settings.WORKER_STALE_JOB_SECONDS,
        )
        if job_row:
            execute_claimed_db_job(job_row, worker_id=worker_id)
        else:
            time.sleep(max(0.5, settings.WORKER_POLL_INTERVAL_SECONDS))

    logger.info("GridSight AI background worker %s stopped.", worker_id)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
