import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple
import uuid

from app.core.config import settings
from app.core.logging import logger
from app.core.security import AuthenticatedUser, DEFAULT_ENGINEER_PERMISSIONS
from app.database.memory_store import memory_store
from app.integrations.supabase_client import (
    find_job_by_idempotency_key_db,
    persist_analysis_job,
    update_analysis_job,
)
from app.schemas.fault import FaultAnalysisRequest
from app.services.analysis_service import execute_fault_analysis_pipeline

_executor = ThreadPoolExecutor(max_workers=4)

STAGE_NAMES = [
    "Validating measurements",
    "Loading the feeder network",
    "Processing electrical signals",
    "Running power flow verification",
    "Evaluating candidate fault sections",
    "Generating the engineering report",
]


def _build_initial_stages():
    return [
        {"stage": i + 1, "name": name, "status": "pending", "detail": None}
        for i, name in enumerate(STAGE_NAMES)
    ]


def should_dispatch_inline() -> bool:
    """
    When deployed with a dedicated Render background worker (`JOB_WORKER_MODE=worker`) and
    Supabase configured, the API only persists the queued job so the worker service executes it.
    Otherwise, the API dispatches in-process asynchronously while still persisting state to Supabase.
    """
    if settings.JOB_WORKER_MODE == "worker" and settings.supabase_configured:
        return False
    return True


def create_fault_job(
    payload: FaultAnalysisRequest,
    user: AuthenticatedUser,
    idempotency_key: Optional[str] = None,
) -> Tuple[str, bool, str]:
    effective_idem = (idempotency_key or payload.idempotency_key or "").strip() or None

    # Idempotency check in memory store first
    if effective_idem:
        for existing in memory_store.jobs.values():
            if existing.get("owner_id") == user.id and existing.get("idempotency_key") == effective_idem:
                return existing["job_id"], True, str(existing.get("status", "queued"))

        db_existing = find_job_by_idempotency_key_db(
            user_id=user.id,
            idempotency_key=effective_idem,
            user_token=user.access_token,
        )
        if db_existing:
            memory_store.jobs[db_existing["job_id"]] = {
                **db_existing,
                "idempotency_key": effective_idem,
            }
            return db_existing["job_id"], True, str(db_existing.get("status", "queued"))

    job_id = f"JOB-{uuid.uuid4().hex[:8].upper()}"
    job = {
        "job_id": job_id,
        "owner_id": user.id,
        "idempotency_key": effective_idem,
        "status": "queued",
        "current_stage": 0,
        "stages": _build_initial_stages(),
        "result": None,
        "error": None,
        "attempts": 0,
        "max_attempts": 3,
    }
    memory_store.jobs[job_id] = job
    persist_analysis_job(
        job,
        user_id=user.id,
        feeder_code=payload.feeder_id,
        request_payload=payload.model_dump(),
        idempotency_key=effective_idem,
        user_token=user.access_token,
    )
    return job_id, False, "queued"


async def run_fault_job_async(
    job_id: str,
    payload: FaultAnalysisRequest,
    user: AuthenticatedUser,
) -> None:
    job = memory_store.jobs[job_id]
    job["status"] = "running"
    job["attempts"] = int(job.get("attempts", 0)) + 1
    update_analysis_job(job_id, job, user_token=user.access_token)

    def on_stage(stage_num: int, status: str, detail: str) -> None:
        job["current_stage"] = stage_num
        job["stages"][stage_num - 1]["status"] = status
        job["stages"][stage_num - 1]["detail"] = detail

    loop = asyncio.get_running_loop()
    try:
        result = await loop.run_in_executor(
            _executor, execute_fault_analysis_pipeline, payload, user, on_stage, False
        )
        job["result"] = result
        job["status"] = "completed"
        update_analysis_job(job_id, job, user_token=user.access_token)
    except Exception as exc:
        job["status"] = "failed"
        job["error"] = str(exc) or "Fault analysis could not be completed."
        idx = max(0, job["current_stage"] - 1)
        job["stages"][idx]["status"] = "failed"
        job["stages"][idx]["detail"] = job["error"]
        update_analysis_job(job_id, job, user_token=user.access_token)


def execute_claimed_db_job(job_row: Dict[str, Any], worker_id: str) -> None:
    """
    Execute a job claimed atomically by the standalone background worker process.
    Updates stage heartbeats, handles transient retry re-queueing, and saves final result/error.
    """
    job_id = str(job_row["job_code"])
    owner_id = str(job_row["created_by"])
    attempts = int(job_row.get("attempts") or 1)
    max_attempts = int(job_row.get("max_attempts") or 3)
    stages = job_row.get("stages") or _build_initial_stages()

    job_state: Dict[str, Any] = {
        "job_id": job_id,
        "owner_id": owner_id,
        "status": "running",
        "current_stage": int(job_row.get("current_stage") or 0),
        "stages": stages,
        "result": None,
        "error": None,
        "attempts": attempts,
        "max_attempts": max_attempts,
    }

    worker_user = AuthenticatedUser(
        id=owner_id,
        email="worker@gridsight.internal",
        full_name=f"Worker {worker_id}",
        role="engineer",
        is_admin=False,
        permissions=dict(DEFAULT_ENGINEER_PERMISSIONS),
        access_token="",
    )

    def on_stage(stage_num: int, status: str, detail: str) -> None:
        job_state["current_stage"] = stage_num
        if 0 <= stage_num - 1 < len(job_state["stages"]):
            job_state["stages"][stage_num - 1]["status"] = status
            job_state["stages"][stage_num - 1]["detail"] = detail
        if status == "running":
            update_analysis_job(job_id, job_state, allow_admin_fallback=True)

    try:
        raw_payload = job_row.get("request_payload")
        if not raw_payload:
            raise ValueError("Job is missing persisted request_payload for worker execution.")
        payload = FaultAnalysisRequest.model_validate(raw_payload)
        result = execute_fault_analysis_pipeline(
            payload,
            user=worker_user,
            on_stage=on_stage,
            persist_admin_fallback=True,
        )
        job_state["result"] = result
        job_state["status"] = "completed"
        job_state["error"] = None
        update_analysis_job(job_id, job_state, allow_admin_fallback=True)
        logger.info("Worker %s completed job %s (analysis %s)", worker_id, job_id, result.get("analysis_id"))
    except Exception as exc:
        err_msg = str(exc) or "Worker execution failed."
        logger.warning("Worker %s error on job %s (attempt %s/%s): %s", worker_id, job_id, attempts, max_attempts, err_msg)
        idx = max(0, min(len(job_state["stages"]) - 1, int(job_state["current_stage"] or 1) - 1))
        if attempts < max_attempts and not isinstance(exc, ValueError):
            job_state["status"] = "queued"
            job_state["error"] = f"Attempt {attempts} failed ({err_msg}); re-queued for retry."
            job_state["stages"][idx]["status"] = "pending"
            job_state["stages"][idx]["detail"] = job_state["error"]
        else:
            job_state["status"] = "failed"
            job_state["error"] = err_msg
            job_state["stages"][idx]["status"] = "failed"
            job_state["stages"][idx]["detail"] = err_msg
        update_analysis_job(job_id, job_state, allow_admin_fallback=True)
