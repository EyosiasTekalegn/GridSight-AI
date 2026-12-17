import asyncio
from concurrent.futures import ThreadPoolExecutor
from typing import Optional
import uuid

from app.core.security import AuthenticatedUser
from app.database.memory_store import memory_store
from app.integrations.supabase_client import (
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


def create_fault_job(payload: FaultAnalysisRequest, user: AuthenticatedUser) -> str:
    job_id = f"JOB-{uuid.uuid4().hex[:8].upper()}"
    job = {
        "job_id": job_id,
        "owner_id": user.id,
        "status": "queued",
        "current_stage": 0,
        "stages": [
            {"stage": i + 1, "name": name, "status": "pending", "detail": None}
            for i, name in enumerate(STAGE_NAMES)
        ],
        "result": None,
        "error": None,
    }
    memory_store.jobs[job_id] = job
    persist_analysis_job(job, user_id=user.id, feeder_code=payload.feeder_id, user_token=user.access_token)
    return job_id


async def run_fault_job_async(
    job_id: str,
    payload: FaultAnalysisRequest,
    user: AuthenticatedUser,
) -> None:
    job = memory_store.jobs[job_id]
    job["status"] = "running"
    update_analysis_job(job_id, job, user_token=user.access_token)

    def on_stage(stage_num: int, status: str, detail: str) -> None:
        job["current_stage"] = stage_num
        job["stages"][stage_num - 1]["status"] = status
        job["stages"][stage_num - 1]["detail"] = detail
        update_analysis_job(job_id, job, user_token=user.access_token)

    loop = asyncio.get_running_loop()
    try:
        result = await loop.run_in_executor(
            _executor, execute_fault_analysis_pipeline, payload, user, on_stage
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
