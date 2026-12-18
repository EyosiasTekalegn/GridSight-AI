import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends

from app.core.security import AuthenticatedUser, require_permission
from app.database.memory_store import memory_store
from app.engine.opendss_sim import run_opendss_fault_simulation
from app.integrations.supabase_client import (
    fetch_opendss_simulations,
    persist_opendss_simulation,
)
from app.schemas.simulation import OpenDSSSimulationRequest, OpenDSSSimulationResponse

router = APIRouter(tags=["OpenDSS Simulation"])
_sim_executor = ThreadPoolExecutor(max_workers=2)


@router.post("/api/simulation/opendss", response_model=OpenDSSSimulationResponse)
async def run_opendss_simulation(
    payload: OpenDSSSimulationRequest,
    user: AuthenticatedUser = Depends(require_permission("run_opendss_sim")),
):
    effective_feeder = payload.feeder_id or (
        "IEEE-13" if payload.circuit_id in (None, "", "IEEE13Nodeckt") else payload.circuit_id
    )
    loop = asyncio.get_running_loop()
    res = await loop.run_in_executor(
        _sim_executor,
        run_opendss_fault_simulation,
        payload.fault_bus,
        payload.fault_type,
        payload.fault_resistance_ohm,
        payload.measurement_bus,
        payload.measurement_element,
        payload.fault_line,
        payload.fault_location_pu,
        effective_feeder,
        payload.custom_topology,
    )
    res["simulation_id"] = f"SIM-{uuid.uuid4().hex[:8].upper()}"
    res["created_at"] = datetime.now(timezone.utc).isoformat()
    res["created_by"] = user.id

    memory_store.simulations.insert(0, res)
    persist_opendss_simulation(res, user_id=user.id, user_token=user.access_token)
    return res


@router.get("/api/simulation/opendss")
def list_opendss_simulations(
    user: AuthenticatedUser = Depends(require_permission("run_opendss_sim")),
):
    db_sims = fetch_opendss_simulations(
        user_id=user.id,
        is_admin=user.is_admin,
        user_token=user.access_token,
    )
    if db_sims is not None:
        return {"source": "supabase", "simulations": db_sims}

    sims = (
        memory_store.simulations
        if user.is_admin
        else [s for s in memory_store.simulations if s.get("created_by") == user.id]
    )
    return {"source": "session_memory", "simulations": sims}

