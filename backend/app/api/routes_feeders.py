import io
from typing import Any, Dict, List
import pandas as pd
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel

from app.core.security import (
    AuthenticatedUser,
    get_current_user,
    require_permission,
    validate_uploaded_file,
)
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


def _check_feeder_access(feeder_id: str, user: AuthenticatedUser) -> None:
    meta = grid_graph.feeders.get(feeder_id)
    if not meta:
        return
    owner_id = meta.get("owner_id")
    if feeder_id not in grid_graph.BUILT_IN_FEEDER_IDS and owner_id and owner_id != user.id and not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to another engineer's custom feeder model.",
        )


@router.get("/api/feeders")
def list_feeders(user: AuthenticatedUser = Depends(get_current_user)):
    return {"feeders": grid_graph.list_feeders(user_id=user.id, is_admin=user.is_admin)}


@router.get("/api/topology/{feeder_id}")
def get_feeder_topology(feeder_id: str, user: AuthenticatedUser = Depends(get_current_user)):
    _check_feeder_access(feeder_id, user)
    topo = grid_graph.get_topology(feeder_id)
    if not topo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Feeder model '{feeder_id}' was not found.",
        )
    return topo


@router.get("/api/topology/{feeder_id}/path")
def trace_feeder_path(
    feeder_id: str,
    target_node: str = Query(..., min_length=1),
    user: AuthenticatedUser = Depends(get_current_user),
):
    _check_feeder_access(feeder_id, user)
    path = grid_graph.trace_path(feeder_id, target_node)
    if not path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Could not find a path to bus '{target_node}' in feeder '{feeder_id}'.",
        )
    return {"feeder_id": feeder_id, "target_node": target_node, "path": path}


@router.post("/api/feeders/parse-file")
async def parse_network_file(
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_permission("view_network")),
):
    contents = await file.read()
    clean_name = validate_uploaded_file(
        file.filename,
        contents,
        allowed_extensions=(".csv", ".xlsx", ".xls", ".json", ".geojson", ".dss", ".xml", ".cim", ".txt"),
    )
    lower = clean_name.lower()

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
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This Excel workbook has no readable rows.",
                )
            return {
                "filename": clean_name,
                "kind": "excel",
                "sheets": sheets,
            }
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="We could not read this Excel workbook. Please verify the file and try again.",
            )

    try:
        text = contents.decode("utf-8")
    except UnicodeDecodeError:
        text = contents.decode("latin-1", errors="ignore")

    return {
        "filename": clean_name,
        "kind": "text",
        "text": text,
    }


@router.post("/api/feeders/custom")
def register_custom_feeder(
    payload: CustomTopologyPayload,
    user: AuthenticatedUser = Depends(require_permission("view_network")),
):
    try:
        topo = grid_graph.register_custom_topology(
            payload.model_dump(),
            owner_id=user.id,
            is_admin=user.is_admin,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    record_audit_log(
        actor_id=user.id,
        actor_email=user.email,
        actor_name=user.full_name,
        module="Network Model",
        action="CUSTOM_MODEL_REGISTERED",
        target_id=topo["feeder_id"],
        details=f"Registered custom network {topo['feeder_name']} ({topo['summary']['node_count']} buses, {topo['summary']['edge_count']} branches)",
        user_token=user.access_token,
    )
    return {
        "success": True,
        "topology": topo,
        "feeders": grid_graph.list_feeders(user_id=user.id, is_admin=user.is_admin),
    }


@router.delete("/api/feeders/custom/{feeder_id}")
def delete_custom_feeder(
    feeder_id: str,
    user: AuthenticatedUser = Depends(require_permission("view_network")),
):
    try:
        grid_graph.delete_custom_feeder(feeder_id, actor_id=user.id, is_admin=user.is_admin)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    client = get_supabase_admin_client()
    if client is not None:
        try:
            feeder_row = (
                client.table("feeders")
                .select("id,owner_id")
                .eq("feeder_code", feeder_id)
                .maybe_single()
                .execute()
                .data
            )
            if feeder_row and feeder_row.get("owner_id") != user.id and not user.is_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only delete custom network models that belong to your account.",
                )
            if user.is_admin:
                client.table("data_sources").delete().eq("feeder_code", feeder_id).execute()
                client.table("fault_analyses").delete().eq("feeder_code", feeder_id).execute()
                client.table("feeders").delete().eq("feeder_code", feeder_id).execute()
            else:
                client.table("data_sources").delete().eq("feeder_code", feeder_id).eq("uploaded_by", user.id).execute()
                client.table("fault_analyses").delete().eq("feeder_code", feeder_id).eq("created_by", user.id).execute()
                client.table("feeders").delete().eq("feeder_code", feeder_id).eq("owner_id", user.id).execute()
        except HTTPException:
            raise
        except Exception:
            pass

    # Cascade-delete user-owned linked records in memory fallback
    memory_store.events = [
        ev for ev in memory_store.events
        if not (ev.get("feeder_id") == feeder_id and (user.is_admin or ev.get("created_by") == user.id))
    ]
    memory_store.reports = [
        r for r in memory_store.reports
        if not (r.get("feeder_id") == feeder_id and (user.is_admin or r.get("created_by") == user.id))
    ]
    memory_store.data_sources = [
        d for d in memory_store.data_sources
        if not (d.get("feeder_id") == feeder_id and (user.is_admin or d.get("uploaded_by") == user.id))
    ]

    record_audit_log(
        actor_id=user.id,
        actor_email=user.email,
        actor_name=user.full_name,
        module="Network Model",
        action="CUSTOM_MODEL_DELETED",
        target_id=feeder_id,
        details=f"Deleted custom network model {feeder_id} and linked records",
        user_token=user.access_token,
    )
    return {
        "success": True,
        "deleted_feeder_id": feeder_id,
        "feeders": grid_graph.list_feeders(user_id=user.id, is_admin=user.is_admin),
    }
