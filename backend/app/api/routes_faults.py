from fastapi import APIRouter, HTTPException, UploadFile, File, BackgroundTasks, Form
import pandas as pd
import io
import uuid
from datetime import datetime, timezone

from app.schemas.fault import FaultAnalysisRequest, MeasurementSample
from app.services.analysis_service import execute_fault_analysis_pipeline
from app.services.job_manager import create_fault_job, run_fault_job_async
from app.database.memory_store import memory_store
from app.integrations.supabase_client import fetch_fault_events

router = APIRouter(tags=["Fault Analysis & Events"])

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB limit


@router.post("/api/fault/analyze")
def analyze_fault_sync(payload: FaultAnalysisRequest):
    try:
        result = execute_fault_analysis_pipeline(payload)
        return {"success": True, "data": result}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Fault analysis failed: {exc}")


@router.post("/api/fault/jobs")
async def start_fault_job(payload: FaultAnalysisRequest, background_tasks: BackgroundTasks):
    job_id = create_fault_job(payload)
    background_tasks.add_task(run_fault_job_async, job_id, payload)
    return {"job_id": job_id, "status": "queued"}


@router.get("/api/fault/jobs/{job_id}")
def get_fault_job_status(job_id: str):
    job = memory_store.jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    return job


from typing import Optional
import json as _json


@router.post("/api/fault/upload")
async def upload_measurement_file(
    file: UploadFile = File(...),
    feeder_id: str = Form("IEEE-13"),
    sampling_rate_hz: float = Form(10000.0),
    custom_topology_json: Optional[str] = Form(None),
):
    filename = (file.filename or "").lower()
    if not (filename.endswith(".csv") or filename.endswith(".xlsx") or filename.endswith(".xls")):
        raise HTTPException(status_code=400, detail="Only .csv, .xlsx, or .xls measurement files are supported.")

    contents = await file.read()
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 10 MB limit.")
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        if filename.endswith(".csv"):
            df = pd.read_csv(io.BytesIO(contents))
        else:
            df = pd.read_excel(io.BytesIO(contents))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to parse measurement file: {exc}")

    df.columns = [str(c).strip().lower() for c in df.columns]
    required_cols = {"va", "vb", "vc", "ia", "ib", "ic"}
    # Accept common aliases (voltage_a etc.)
    alias_map = {
        "voltage_a": "va", "voltage_b": "vb", "voltage_c": "vc",
        "current_a": "ia", "current_b": "ib", "current_c": "ic",
        "time": "time_ms",
    }
    df = df.rename(columns={k: v for k, v in alias_map.items() if k in df.columns})
    missing = required_cols - set(df.columns)
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Missing required measurement columns: {', '.join(sorted(missing))}. Expected Va, Vb, Vc, Ia, Ib, Ic.",
        )

    if df.empty:
        raise HTTPException(status_code=400, detail="Measurement table contains zero rows.")

    for col in required_cols:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df.dropna(subset=list(required_cols))
    if df.empty:
        raise HTTPException(
            status_code=400,
            detail="No valid numeric measurement rows found for Va, Vb, Vc, Ia, Ib, Ic.",
        )

    if "time_ms" not in df.columns:
        df["time_ms"] = [idx * (1000.0 / sampling_rate_hz) for idx in range(len(df))]
    else:
        df["time_ms"] = pd.to_numeric(df["time_ms"], errors="coerce")
        df["time_ms"] = df["time_ms"].fillna(pd.Series([idx * (1000.0 / sampling_rate_hz) for idx in range(len(df))], index=df.index))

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

    memory_store.data_sources.insert(0, {
        "id": f"DS-{uuid.uuid4().hex[:6].upper()}",
        "file_name": file.filename,
        "file_type": "CSV" if filename.endswith(".csv") else "Excel",
        "feeder_id": feeder_id,
        "rows_count": len(df),
        "validation_status": "Validated",
        "source_kind": "MEASURED UPLOAD",
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    })

    parsed_custom_topo = None
    if custom_topology_json:
        try:
            parsed_custom_topo = _json.loads(custom_topology_json)
        except Exception:
            parsed_custom_topo = None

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
    result = execute_fault_analysis_pipeline(req)
    return {"success": True, "rows_parsed": len(df), "data": result}


@router.get("/api/events")
def list_fault_events():
    db_events = fetch_fault_events()
    if db_events is not None:
        return {"source": "supabase", "events": db_events}
    return {"source": "session_memory", "events": memory_store.events}


from pydantic import BaseModel as _BaseModel


class EventUpdateRequest(_BaseModel):
    fault_type: str | None = None
    suspected_branch: str | None = None
    estimated_distance_km: float | None = None


@router.patch("/api/events/{analysis_id}")
def update_fault_event(analysis_id: str, payload: EventUpdateRequest):
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    if not updates:
        raise HTTPException(status_code=400, detail="No fields provided to update.")

    updated_memory = False
    for ev in memory_store.events:
        if ev.get("analysis_id") == analysis_id:
            ev.update(updates)
            updated_memory = True
            break

    from app.integrations.supabase_client import get_supabase_admin_client, record_audit_log
    client = get_supabase_admin_client()
    if client is not None:
        try:
            client.table("fault_analyses").update(updates).eq("analysis_code", analysis_id).execute()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Failed to update Supabase fault event: {exc}")

    if not updated_memory and client is None:
        raise HTTPException(status_code=404, detail=f"Fault event '{analysis_id}' not found.")

    record_audit_log(
        actor_email="engineer-api",
        actor_name="GridSight Engineer",
        module="Fault Events",
        action="EVENT_UPDATED",
        target_id=analysis_id,
        details=f"Updated fields: {', '.join(updates.keys())}",
    )
    return {"success": True, "analysis_id": analysis_id, "updates": updates}


@router.delete("/api/events/{analysis_id}")
def delete_fault_event(analysis_id: str):
    before = len(memory_store.events)
    memory_store.events = [ev for ev in memory_store.events if ev.get("analysis_id") != analysis_id]
    memory_store.reports = [r for r in memory_store.reports if r.get("analysis_id") != analysis_id]
    deleted_memory = len(memory_store.events) < before

    from app.integrations.supabase_client import get_supabase_admin_client, record_audit_log
    client = get_supabase_admin_client()
    if client is not None:
        try:
            client.table("fault_analyses").delete().eq("analysis_code", analysis_id).execute()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Failed to delete Supabase fault event: {exc}")

    if not deleted_memory and client is None:
        raise HTTPException(status_code=404, detail=f"Fault event '{analysis_id}' not found.")

    record_audit_log(
        actor_email="engineer-api",
        actor_name="GridSight Engineer",
        module="Fault Events",
        action="EVENT_DELETED",
        target_id=analysis_id,
        details=f"Deleted fault analysis event {analysis_id}",
    )
    return {"success": True, "analysis_id": analysis_id}
