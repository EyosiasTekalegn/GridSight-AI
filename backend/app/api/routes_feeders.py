from fastapi import APIRouter, HTTPException, Query
from app.engine.network_graph import grid_graph

router = APIRouter(tags=["Feeders & Topology"])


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
