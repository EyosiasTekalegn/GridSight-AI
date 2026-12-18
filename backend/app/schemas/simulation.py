from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field


class OpenDSSSimulationRequest(BaseModel):
    feeder_id: str = "IEEE-13"
    circuit_id: Optional[str] = None
    fault_bus: str = Field(..., min_length=1)
    fault_type: str = Field(
        default="SLG_A",
        description="SLG_A, SLG_B, SLG_C, LL_AB, LL_BC, LL_AC, DLG_AB, DLG_BC, DLG_AC, THREE_PHASE",
    )
    fault_resistance_ohm: float = Field(default=5.0, ge=0.001, le=5000.0)
    measurement_bus: str = Field(default="632", min_length=1)
    measurement_element: str = Field(default="Line.650632", min_length=1)
    fault_line: Optional[str] = None
    fault_location_pu: Optional[float] = Field(default=None, ge=0.02, le=0.98)
    custom_topology: Optional[Dict[str, Any]] = None


class OpenDSSBusMeasurement(BaseModel):
    bus: str
    base_kv: float
    pu_v1: Optional[float] = None
    pu_v2: Optional[float] = None
    pu_v3: Optional[float] = None
    min_pu: float


class OpenDSSSimulationResponse(BaseModel):
    simulation_id: Optional[str] = None
    created_at: Optional[str] = None
    engine_available: bool
    feeder_id: str = "IEEE-13"
    circuit_id: str
    fault_bus: str
    fault_line: Optional[str] = None
    fault_location_pu: Optional[float] = None
    line_length_km: Optional[float] = None
    fault_type: str
    fault_spec: Optional[str] = None
    fault_resistance_ohm: float
    measurement_bus: Optional[str] = None
    measurement_element: Optional[str] = None
    measured_bus_pu: Optional[List[Optional[float]]] = None
    feeder_head_current_amps: Optional[List[float]] = None
    converged: bool = False
    error: Optional[str] = None
    pre_fault_min_pu: Optional[float] = None
    post_fault_min_pu: Optional[float] = None
    fault_current_amps: Optional[List[float]] = None
    bus_voltages: List[OpenDSSBusMeasurement] = []
    data_origin: str = "Power Flow Simulation"
