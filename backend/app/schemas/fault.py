from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field


class MeasurementSample(BaseModel):
    time_ms: float
    va: float
    vb: float
    vc: float
    ia: float
    ib: float
    ic: float


class FaultAnalysisRequest(BaseModel):
    feeder_id: str = Field(..., min_length=1, max_length=120)
    scenario_name: Optional[str] = "Measurement Snapshot"
    nominal_kv: float = Field(default=15.0, gt=0, le=500.0)
    fault_resistance_ohm: Optional[float] = Field(default=None, ge=0, le=5000.0)
    sampling_rate_hz: float = Field(default=10000.0, gt=0, le=1000000.0)
    samples: Optional[List[MeasurementSample]] = None
    voltage_a: float = 325.0
    voltage_b: float = -162.0
    voltage_c: float = -162.0
    current_a: float = 45.0
    current_b: float = 10.0
    current_c: float = 10.0
    run_opendss_verification: bool = True
    measurement_bus: str = Field(default="632", min_length=1, max_length=60)
    measurement_element: str = Field(default="Line.650632", min_length=1, max_length=80)
    idempotency_key: Optional[str] = Field(default=None, max_length=120)
    custom_topology: Optional[Dict[str, Any]] = None


class CandidateLocation(BaseModel):
    rank: int
    branch_id: str
    from_bus: str
    to_bus: str
    distance_from_substation_km: float
    impedance_mismatch_ohm: float
    heuristic_score: float
    opendss_match_error: Optional[float] = None
    rationale: str


class EngineComponentStatus(BaseModel):
    component: str
    status: str
    detail: str


class FaultAnalysisResult(BaseModel):
    analysis_id: str
    feeder_id: str
    fault_detected: bool
    fault_type: str
    suspected_branch: str
    estimated_distance_km: Optional[float]
    distance_method: str
    ranking_score_note: str
    measurement_quality: Dict[str, Any]
    electrical_evidence: Dict[str, Any]
    cwt_summary: Dict[str, Any]
    flitc_adapter: Optional[Dict[str, Any]] = None
    candidates: List[CandidateLocation]
    engine_statuses: List[EngineComponentStatus]
    opendss_comparison: Optional[Dict[str, Any]] = None
    provenance: Optional[Dict[str, Any]] = None
    limitations: List[str] = []
    duration_ms: int
    data_origin: str
    created_at: str


class JobStage(BaseModel):
    stage: int
    name: str
    status: str  # pending, running, completed, failed
    detail: Optional[str] = None


class FaultJobStatus(BaseModel):
    job_id: str
    status: str  # queued, running, completed, failed
    current_stage: int
    stages: List[JobStage]
    result: Optional[FaultAnalysisResult] = None
    error: Optional[str] = None
