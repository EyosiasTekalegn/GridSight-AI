import io
from typing import Any, Dict, List
import pandas as pd
from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from pydantic import BaseModel

from app.database.memory_store import memory_store
from app.engine.network_graph import grid_graph
from app.integrations.supabase_client import get_supabase_admin_client, record_audit_log

router = APIRouter(tags=["Feeders & Topology"])


class CustomTopologyPayload(BaseModel):
    feeder_id: str
    feeder_name: str
    model_source: str = "Custom Uploaded Network Model"
    is_demonstration_fixture: bool = False
    nodes: List[Dict[str, Any]]
    edges: List[Dict[str, Any]]
    summary: Dict[str, Any] | None = None


@router.get("/api/feeders")
def list_feeders():
    return {"feeders": grid_graph.list_feeders()}


@router.get("/api/topology/{feeder_id}")
def get_feeder_topology(feeder_id: str):
    topo = grid_graph.get_topology(feeder_id)
    if not topo:
        raise HTTPException(status_code=404, detail=f"Feeder '{feeder_id}' not found")
    return topo


@router.get("/api/topology/{feeder_id}/path")
def trace_feeder_path(feeder_id: str, target_node: str = Query(..., min_length=1)):
    path = grid_graph.trace_path(feeder_id, target_node)
    if not path:
        raise HTTPException(status_code=404, detail=f"No path to node '{target_node}' in feeder '{feeder_id}'")
    return {"feeder_id": feeder_id, "target_node": target_node, "path": path}


@router.post("/api/feeders/parse-file")
async def parse_network_file(file: UploadFile = File(...)):
    filename = file.filename or "network_file"
    lower = filename.lower()
    contents = await file.read()
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(contents) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 10 MB limit.")

    if lower.endswith(".xlsx") or lower.endswith(".xls"):
        try:
            excel = pd.ExcelFile(io.BytesIO(contents))
            sheets: Dict[str, List[Dict[str, Any]]] = {}
            for sheet_name in excel.sheet_names[:5]:
                df = excel.parse(sheet_name)
                if not df.empty:
                    df = df.dropna(how="all").fillna("")
                    sheets[sheet_name] = df.head(2000).to_dict(orient="records")
            if not sheets:
                raise HTTPException(status_code=400, detail="Excel workbook contains no populated sheets.")
            return {
                "filename": filename,
                "kind": "excel",
                "sheets": sheets,
            }
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Unable to read Excel workbook: {exc}")

    # Any text/tabular/DSS/JSON/XML/CIM file decoded safely
    try:
        text = contents.decode("utf-8")
    except UnicodeDecodeError:
        text = contents.decode("latin-1", errors="ignore")

    return {
        "filename": filename,
        "kind": "text",
        "text": text,
    }


@router.post("/api/feeders/custom")
def register_custom_feeder(payload: CustomTopologyPayload):
    try:
        topo = grid_graph.register_custom_topology(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    record_audit_log(
        actor_email="engineer-api",
        actor_name="GridSight Engineer",
        module="Network Model",
        action="CUSTOM_MODEL_REGISTERED",
        target_id=topo["feeder_id"],
        details=f"Registered custom network {topo['feeder_name']} ({topo['summary']['node_count']} buses, {topo['summary']['edge_count']} branches)",
    )
    return {
        "success": True,
        "topology": topo,
        "feeders": grid_graph.list_feeders(),
    }


@router.delete("/api/feeders/custom/{feeder_id}")
def delete_custom_feeder(feeder_id: str):
    try:
        grid_graph.delete_custom_feeder(feeder_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    # Cascade-delete linked records in memory store
    memory_store.events = [ev for ev in memory_store.events if ev.get("feeder_id") != feeder_id]
    memory_store.reports = [r for r in memory_store.reports if r.get("feeder_id") != feeder_id]
    memory_store.data_sources = [d for d in memory_store.data_sources if d.get("feeder_id") != feeder_id]

    client = get_supabase_admin_client()
    if client is not None:
        try:
            client.table("data_sources").delete().eq("feeder_code", feeder_id).execute()
            client.table("fault_analyses").delete().eq("feeder_code", feeder_id).execute()
            client.table("feeders").delete().eq("feeder_code", feeder_id).execute()
        except Exception:
            pass

    record_audit_log(
        actor_email="engineer-api",
        actor_name="GridSight Engineer",
        module="Network Model",
        action="CUSTOM_MODEL_DELETED",
        target_id=feeder_id,
        details=f"Deleted custom network model {feeder_id} and linked records",
    )
    return {
        "success": True,
        "deleted_feeder_id": feeder_id,
        "feeders": grid_graph.list_feeders(),
    }

