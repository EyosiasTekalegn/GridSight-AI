from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field


class OpenDSSSimulationRequest(BaseModel):
    circuit_id: str = "IEEE13Nodeckt"
    fault_bus: str = Field(..., min_length=1)
    fault_type: str = Field(default="SLG_A", description="SLG_A, SLG_B, SLG_C, LL_AB, LL_BC, DLG_AB, THREE_PHASE")
    fault_resistance_ohm: float = Field(default=5.0, ge=0.001, le=5000.0)


class OpenDSSBusMeasurement(BaseModel):
    bus: str
    base_kv: float
    pu_v1: Optional[float] = None
    pu_v2: Optional[float] = None
    pu_v3: Optional[float] = None
    min_pu: float


class OpenDSSSimulationResponse(BaseModel):
    engine_available: bool
    circuit_id: str
    fault_bus: str
    fault_type: str
    fault_resistance_ohm: float
    converged: bool = False
    error: Optional[str] = None
    pre_fault_min_pu: Optional[float] = None
    post_fault_min_pu: Optional[float] = None
    fault_current_amps: Optional[List[float]] = None
    bus_voltages: List[OpenDSSBusMeasurement] = []
    data_origin: str = "IEEE-13 Power Flow Simulation"
