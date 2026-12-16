import asyncio
from concurrent.futures import ThreadPoolExecutor
from fastapi import APIRouter
from app.schemas.simulation import OpenDSSSimulationRequest, OpenDSSSimulationResponse
from app.engine.opendss_sim import run_opendss_fault_simulation

router = APIRouter(tags=["OpenDSS Simulation"])
_sim_executor = ThreadPoolExecutor(max_workers=2)


@router.post("/api/simulation/opendss", response_model=OpenDSSSimulationResponse)
async def run_opendss_simulation(payload: OpenDSSSimulationRequest):
    loop = asyncio.get_running_loop()
    res = await loop.run_in_executor(
        _sim_executor,
        run_opendss_fault_simulation,
        payload.fault_bus,
        payload.fault_type,
        payload.fault_resistance_ohm,
    )
    return res
