import io
import json as _json
from datetime import datetime, timezone
from typing import Optional
import uuid

import numpy as np
import pandas as pd
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel

from app.core.security import (
    AuthenticatedUser,
    get_current_user,
    require_permission,
    validate_uploaded_file,
)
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
from app.services.job_manager import create_fault_job, run_fault_job_async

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
    user: AuthenticatedUser = Depends(require_permission("run_fault_analysis")),
):
    job_id = create_fault_job(payload, user=user)
    background_tasks.add_task(run_fault_job_async, job_id, payload, user)
    return {"job_id": job_id, "status": "queued"}


@router.get("/api/fault/jobs/{job_id}")
def get_fault_job_status(
    job_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    job = memory_store.jobs.get(job_id)
    if job:
        owner_id = job.get("owner_id")
        if owner_id and owner_id != user.id and not user.is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view another user's analysis job.",
            )
        return job

    db_job = fetch_analysis_job_db(
        job_id=job_id,
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    if db_job:
        return db_job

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
        allowed_extensions=(".csv", ".xlsx", ".xls"),
    )
    lower = clean_name.lower()

    try:
        if lower.endswith(".csv"):
            df = pd.read_csv(io.BytesIO(contents))
        else:
            df = pd.read_excel(io.BytesIO(contents))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="We could not read this measurement file. Please upload a valid CSV or Excel spreadsheet.",
        )

    df.columns = [str(c).strip().lower() for c in df.columns]
    required_cols = {"va", "vb", "vc", "ia", "ib", "ic"}
    alias_map = {
        "voltage_a": "va", "voltage_b": "vb", "voltage_c": "vc",
        "current_a": "ia", "current_b": "ib", "current_c": "ic",
        "time": "time_ms",
    }
    df = df.rename(columns={k: v for k, v in alias_map.items() if k in df.columns})
    missing = required_cols - set(df.columns)
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing required columns. Please include Va, Vb, Vc, Ia, Ib, and Ic in your file.",
        )

    if df.empty:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This spreadsheet has no measurement rows.",
        )

    for col in required_cols:
        df[col] = pd.to_numeric(df[col], errors="coerce")
        df[col] = df[col].replace([np.inf, -np.inf], np.nan)
    df = df.dropna(subset=list(required_cols))
    if df.empty:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No valid numeric measurements were found for Va, Vb, Vc, Ia, Ib, Ic.",
        )

    if "time_ms" not in df.columns:
        df["time_ms"] = [idx * (1000.0 / sampling_rate_hz) for idx in range(len(df))]
    else:
        df["time_ms"] = pd.to_numeric(df["time_ms"], errors="coerce")
        df["time_ms"] = df["time_ms"].fillna(
            pd.Series([idx * (1000.0 / sampling_rate_hz) for idx in range(len(df))], index=df.index)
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
        "file_type": "CSV" if lower.endswith(".csv") else "Excel",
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
    return {"success": True, "rows_parsed": len(df), "data": result}


@router.get("/api/events")
def list_fault_events(user: AuthenticatedUser = Depends(require_permission("view_events"))):
    db_events = fetch_fault_events(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    if db_events is not None:
        return {"source": "supabase", "events": db_events}

    events = (
        memory_store.events
        if user.is_admin
        else [ev for ev in memory_store.events if ev.get("created_by") == user.id]
    )
    return {"source": "session_memory", "events": events}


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
