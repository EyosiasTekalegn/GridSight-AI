import json as _json
from datetime import datetime, timezone
from typing import Optional
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, UploadFile, status
from pydantic import BaseModel

from app.core.config import settings
from app.core.security import (
    AuthenticatedUser,
    get_current_user,
    require_permission,
    validate_uploaded_file,
)
from app.engine.measurement_parser import parse_measurement_upload
from app.database.memory_store import memory_store
from app.integrations.supabase_client import (
    delete_fault_analysis_record,
    fetch_analysis_job_db,
    fetch_fault_events,
    get_fault_analysis_owner,
    persist_data_source_record,
    record_audit_log,
    update_fault_analysis_record,
)
from app.schemas.fault import FaultAnalysisRequest, MeasurementSample
from app.services.analysis_service import execute_fault_analysis_pipeline
from app.services.job_manager import create_fault_job, run_fault_job_async, should_dispatch_inline

router = APIRouter(tags=["Fault Analysis & Events"])


class EventUpdateRequest(BaseModel):
    fault_type: str | None = None
    suspected_branch: str | None = None
    estimated_distance_km: float | None = None


@router.post("/api/fault/analyze")
def analyze_fault_sync(
    payload: FaultAnalysisRequest,
    user: AuthenticatedUser = Depends(require_permission("run_fault_analysis")),
):
    try:
        result = execute_fault_analysis_pipeline(payload, user=user)
        return {"success": True, "data": result}
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="We could not complete the fault analysis right now. Please check your inputs and try again.",
        )


@router.post("/api/fault/jobs")
async def start_fault_job(
    payload: FaultAnalysisRequest,
    background_tasks: BackgroundTasks,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    user: AuthenticatedUser = Depends(require_permission("run_fault_analysis")),
):
    job_id, deduplicated, current_status = create_fault_job(
        payload,
        user=user,
        idempotency_key=idempotency_key,
    )
    inline_dispatch = should_dispatch_inline()
    if not deduplicated and inline_dispatch:
        background_tasks.add_task(run_fault_job_async, job_id, payload, user)
    return {
        "job_id": job_id,
        "status": current_status,
        "execution_mode": "inline" if inline_dispatch else "worker",
        "deduplicated": deduplicated,
    }


@router.get("/api/fault/jobs/{job_id}")
def get_fault_job_status(
    job_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    if user.access_token and settings.supabase_configured:
        db_job = fetch_analysis_job_db(
            job_id=job_id,
            user_id=user.id,
            is_admin=user.is_admin,
            user_token=user.access_token,
        )
        if db_job:
            return db_job

    job = memory_store.jobs.get(job_id)
    if job:
        owner_id = job.get("owner_id")
        if owner_id and owner_id != user.id and not user.is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view another user's analysis job.",
            )
        return job

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Analysis job '{job_id}' was not found.",
    )


@router.post("/api/fault/upload")
async def upload_measurement_file(
    file: UploadFile = File(...),
    feeder_id: str = Form("IEEE-13"),
    sampling_rate_hz: float = Form(10000.0),
    custom_topology_json: Optional[str] = Form(None),
    user: AuthenticatedUser = Depends(require_permission("upload_data_sources")),
):
    contents = await file.read()
    clean_name = validate_uploaded_file(
        file.filename,
        contents,
        allowed_extensions=None,
    )

    try:
        df, detected_file_type = parse_measurement_upload(
            clean_name,
            contents,
            sampling_rate_hz=sampling_rate_hz,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="We could not read this measurement file. Ensure it is a valid text, spreadsheet, JSON, or XML measurement file.",
        )

    samples = [
        MeasurementSample(
            time_ms=float(row["time_ms"]),
            va=float(row["va"]),
            vb=float(row["vb"]),
            vc=float(row["vc"]),
            ia=float(row["ia"]),
            ib=float(row["ib"]),
            ic=float(row["ic"]),
        )
        for _, row in df.head(5000).iterrows()
    ]

    ds_record = {
        "id": f"DS-{uuid.uuid4().hex[:6].upper()}",
        "file_name": clean_name,
        "file_type": detected_file_type,
        "feeder_id": feeder_id,
        "rows_count": len(df),
        "validation_status": "Validated",
        "source_kind": "MEASURED UPLOAD",
        "uploaded_by": user.id,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }
    persisted_ds = persist_data_source_record(ds_record, user_id=user.id, user_token=user.access_token)
    memory_store.data_sources.insert(0, persisted_ds or ds_record)

    parsed_custom_topo = None
    if custom_topology_json:
        try:
            parsed_custom_topo = _json.loads(custom_topology_json)
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The attached custom feeder layout was formatted incorrectly.",
            )

    req = FaultAnalysisRequest(
        feeder_id=feeder_id,
        sampling_rate_hz=sampling_rate_hz,
        samples=samples,
        voltage_a=samples[0].va,
        voltage_b=samples[0].vb,
        voltage_c=samples[0].vc,
        current_a=samples[0].ia,
        current_b=samples[0].ib,
        current_c=samples[0].ic,
        custom_topology=parsed_custom_topo,
    )
    result = execute_fault_analysis_pipeline(req, user=user)
    return {
        "success": True,
        "rows_parsed": len(df),
        "file_type": detected_file_type,
        "data": result,
    }


@router.get("/api/events")
def list_fault_events(user: AuthenticatedUser = Depends(require_permission("view_events"))):
    db_events = fetch_fault_events(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    mem_events = (
        list(memory_store.events)
        if user.is_admin
        else [ev for ev in memory_store.events if ev.get("created_by") == user.id]
    )

    if db_events is not None:
        merged = list(db_events)
        seen_ids = {ev.get("analysis_id") for ev in merged if ev.get("analysis_id")}
        for ev in mem_events:
            aid = ev.get("analysis_id")
            if aid and aid not in seen_ids:
                merged.append(ev)
                seen_ids.add(aid)
        merged.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return {"source": "supabase", "events": merged}

    mem_events.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
    return {"source": "session_memory", "events": mem_events}


@router.patch("/api/events/{analysis_id}")
def update_fault_event(
    analysis_id: str,
    payload: EventUpdateRequest,
    user: AuthenticatedUser = Depends(require_permission("edit_fault_events")),
):
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide at least one field to update.",
        )

    db_owner = get_fault_analysis_owner(analysis_id, user_token=user.access_token)
    if db_owner is not None:
        if db_owner != user.id and not user.is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only edit fault events that belong to your account.",
            )
        if not update_fault_analysis_record(analysis_id, updates, user_token=user.access_token):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Fault event '{analysis_id}' was not found.",
            )

    updated_memory = False
    for ev in memory_store.events:
        if ev.get("analysis_id") == analysis_id:
            if ev.get("created_by") and ev["created_by"] != user.id and not user.is_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only edit fault events that belong to your account.",
                )
            ev.update(updates)
            updated_memory = True
            break

    if db_owner is None and not updated_memory:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Fault event '{analysis_id}' was not found.",
        )

    record_audit_log(
        actor_id=user.id,
        actor_email=user.email,
        actor_name=user.full_name,
        module="Fault Events",
        action="EVENT_UPDATED",
        target_id=analysis_id,
        details=f"Updated fields: {', '.join(updates.keys())}",
        user_token=user.access_token,
    )
    return {"success": True, "analysis_id": analysis_id, "updates": updates}


@router.delete("/api/events/{analysis_id}")
def delete_fault_event(
    analysis_id: str,
    user: AuthenticatedUser = Depends(require_permission("delete_fault_events")),
):
    db_owner = get_fault_analysis_owner(analysis_id, user_token=user.access_token)
    if db_owner is not None:
        if db_owner != user.id and not user.is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only delete fault events that belong to your account.",
            )
        delete_fault_analysis_record(analysis_id, user_token=user.access_token)

    mem_match = next((ev for ev in memory_store.events if ev.get("analysis_id") == analysis_id), None)
    if mem_match and mem_match.get("created_by") and mem_match["created_by"] != user.id and not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete fault events that belong to your account.",
        )

    before = len(memory_store.events)
    memory_store.events = [ev for ev in memory_store.events if ev.get("analysis_id") != analysis_id]
    memory_store.reports = [r for r in memory_store.reports if r.get("analysis_id") != analysis_id]
    deleted_memory = len(memory_store.events) < before

    if db_owner is None and not deleted_memory:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Fault event '{analysis_id}' was not found.",
        )

    record_audit_log(
        actor_id=user.id,
        actor_email=user.email,
        actor_name=user.full_name,
        module="Fault Events",
        action="EVENT_DELETED",
        target_id=analysis_id,
        details=f"Deleted fault analysis event {analysis_id}",
        user_token=user.access_token,
    )
    return {"success": True, "analysis_id": analysis_id}
