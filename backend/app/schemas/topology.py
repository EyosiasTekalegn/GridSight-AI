from typing import List, Optional, Dict, Any
from pydantic import BaseModel


class NetworkNodeSchema(BaseModel):
    id: str
    label: str
    node_type: str  # substation, regulator, bus, load, junction
    feeder_id: str
    voltage_kv: float
    x: float
    y: float
    cumulative_distance_km: float
    cumulative_x1_ohm: float
    metadata: Dict[str, Any] = {}


class NetworkEdgeSchema(BaseModel):
    id: str
    source: str
    target: str
    feeder_id: str
    length_km: float
    r1_ohm: float
    x1_ohm: float
    phases: int
    line_code: str


class FeederTopologyResponse(BaseModel):
    feeder_id: str
    feeder_name: str
    model_source: str
    is_demonstration_fixture: bool
    nodes: List[NetworkNodeSchema]
    edges: List[NetworkEdgeSchema]
    summary: Dict[str, Any]
