import uuid
import asyncio
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, Any

from app.schemas.fault import FaultAnalysisRequest
from app.services.analysis_service import execute_fault_analysis_pipeline
from app.database.memory_store import memory_store

_executor = ThreadPoolExecutor(max_workers=4)

STAGE_NAMES = [
    "Validating measurements",
    "Loading the feeder network",
    "Processing electrical signals",
    "Running simulation",
    "Evaluating candidate fault sections",
    "Generating the engineering report",
]


def create_fault_job(payload: FaultAnalysisRequest) -> str:
    job_id = f"JOB-{uuid.uuid4().hex[:8].upper()}"
    memory_store.jobs[job_id] = {
        "job_id": job_id,
        "status": "queued",
        "current_stage": 0,
        "stages": [
            {"stage": i + 1, "name": name, "status": "pending", "detail": None}
            for i, name in enumerate(STAGE_NAMES)
        ],
        "result": None,
        "error": None,
    }
    return job_id


async def run_fault_job_async(job_id: str, payload: FaultAnalysisRequest) -> None:
    job = memory_store.jobs[job_id]
    job["status"] = "running"

    def on_stage(stage_num: int, status: str, detail: str) -> None:
        job["current_stage"] = stage_num
        job["stages"][stage_num - 1]["status"] = status
        job["stages"][stage_num - 1]["detail"] = detail

    loop = asyncio.get_running_loop()
    try:
        result = await loop.run_in_executor(
            _executor, execute_fault_analysis_pipeline, payload, on_stage
        )
        job["result"] = result
        job["status"] = "completed"
    except Exception as exc:
        job["status"] = "failed"
        job["error"] = str(exc)
        idx = max(0, job["current_stage"] - 1)
        job["stages"][idx]["status"] = "failed"
        job["stages"][idx]["detail"] = str(exc)
