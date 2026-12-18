import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Optional

from app.core.security import AuthenticatedUser
from app.database.memory_store import memory_store
from app.engine.fault_locator import locate_and_rank_candidates
from app.engine.flitc_bridge import inspect_flitc_components, run_flitc_adapter
from app.engine.network_graph import grid_graph
from app.engine.opendss_sim import (
    check_opendss_status,
    simulate_candidate_locations,
)
from app.engine.signal_processing import process_measurements
from app.integrations.supabase_client import persist_fault_analysis
from app.schemas.fault import FaultAnalysisRequest


def execute_fault_analysis_pipeline(
    payload: FaultAnalysisRequest,
    user: Optional[AuthenticatedUser] = None,
    on_stage: Optional[Callable[[int, str, str], None]] = None,
    persist_admin_fallback: bool = False,
) -> Dict[str, Any]:
    t0 = time.perf_counter()

    def mark(stage: int, status: str, detail: str = "") -> None:
        if on_stage:
            on_stage(stage, status, detail)

    # Stage 1: Validating measurements
    mark(1, "running", "Validating three-phase voltage and current measurements")
    time_ms_s = [s.time_ms for s in payload.samples] if payload.samples else None
    va_s = [s.va for s in payload.samples] if payload.samples else None
    vb_s = [s.vb for s in payload.samples] if payload.samples else None
    vc_s = [s.vc for s in payload.samples] if payload.samples else None
    ia_s = [s.ia for s in payload.samples] if payload.samples else None
    ib_s = [s.ib for s in payload.samples] if payload.samples else None
    ic_s = [s.ic for s in payload.samples] if payload.samples else None
    mark(1, "completed", f"Validated {len(payload.samples) if payload.samples else 1} sample(s)")

    # Stage 2: Loading the feeder network
    mark(2, "running", f"Loading feeder network model for {payload.feeder_id}")
    if payload.custom_topology:
        grid_graph.register_custom_topology(
            payload.custom_topology,
            owner_id=user.id if user else None,
            is_admin=user.is_admin if user else False,
        )
    topo = grid_graph.get_topology(payload.feeder_id)
    if not topo:
        raise ValueError(f"The selected feeder '{payload.feeder_id}' could not be found.")
    mark(2, "completed", f"Loaded {topo['summary']['node_count']} buses & {topo['summary']['edge_count']} branches")

    # Stage 3: Processing electrical signals & FLITC signal adapter (Morlet CWT + DMD)
    mark(3, "running", "Computing phase RMS, phasor angles, symmetrical components, CWT & DMD features")
    sig_metrics = process_measurements(
        va_s, vb_s, vc_s, ia_s, ib_s, ic_s,
        payload.voltage_a, payload.voltage_b, payload.voltage_c,
        payload.current_a, payload.current_b, payload.current_c,
        sampling_rate_hz=payload.sampling_rate_hz,
        time_ms_series=time_ms_s,
    )
    flitc_out = run_flitc_adapter(
        va_s, vb_s, vc_s, ia_s, ib_s, ic_s,
        sampling_rate_hz=payload.sampling_rate_hz,
        cwt_voltage=sig_metrics["cwt_voltage"],
        cwt_current=sig_metrics["cwt_current"],
    )
    mark(3, "completed", f"Input mode: {sig_metrics['measurement_quality']['input_mode']}")

    # Preliminary impedance & classification pass so OpenDSS uses the detected fault type & top branches
    preliminary = locate_and_rank_candidates(payload.feeder_id, sig_metrics, payload.nominal_kv)

    # Stage 4: Dynamic OpenDSS power-flow candidate verification across active Network Model
    mark(4, "running", f"Running multi-branch OpenDSS power flow verification on {payload.feeder_id}")
    opendss_cmp = None
    opendss_eval = None
    if payload.run_opendss_verification:
        if preliminary["fault_detected"] and preliminary["candidates"]:
            opendss_eval = simulate_candidate_locations(
                candidate_edges=preliminary["candidates"],
                measured_v_rms=sig_metrics["v_rms"],
                measured_i_rms=sig_metrics["i_rms"],
                detected_fault_type=preliminary["fault_type"],
                fault_resistance_ohm=payload.fault_resistance_ohm or 5.0,
                max_candidates=5,
                measurement_bus=payload.measurement_bus,
                measurement_element=payload.measurement_element,
                feeder_id=payload.feeder_id,
                custom_topology=payload.custom_topology,
            )
            best_detail = opendss_eval.get("best_simulation_detail")
            if best_detail:
                opendss_cmp = {
                    **best_detail,
                    "candidate_simulations": opendss_eval.get("candidate_simulations", []),
                    "best_opendss_branch": opendss_eval.get("best_opendss_branch"),
                }
            else:
                opendss_cmp = {
                    "engine_available": opendss_eval.get("engine_available", False),
                    "feeder_id": payload.feeder_id,
                    "circuit_id": "IEEE13Nodeckt" if payload.feeder_id == "IEEE-13" and not payload.custom_topology else payload.feeder_id,
                    "fault_bus": preliminary["candidates"][0]["to_bus"],
                    "fault_type": opendss_eval.get("simulated_fault_type", "SLG_A"),
                    "fault_resistance_ohm": payload.fault_resistance_ohm or 5.0,
                    "measurement_bus": payload.measurement_bus,
                    "measurement_element": payload.measurement_element,
                    "converged": False,
                    "error": opendss_eval.get("error"),
                    "bus_voltages": [],
                    "candidate_simulations": [],
                    "data_origin": opendss_eval.get("data_origin", "Power Flow Simulation Unavailable"),
                }
            detail_msg = (
                f"Tested {len(opendss_eval.get('candidate_simulations', []))} branches on {payload.feeder_id} "
                f"({opendss_eval.get('simulated_fault_type')}); best match: {opendss_eval.get('best_opendss_branch')}"
                if opendss_eval.get("engine_available") and opendss_eval.get("candidate_simulations")
                else (opendss_eval.get("error") or "OpenDSS unavailable in this environment")
            )
            mark(4, "completed", detail_msg)
        else:
            mark(4, "completed", "Healthy operating state — no fault injection needed")
    else:
        mark(4, "completed", "Power flow verification skipped by user")

    # Stage 5: Final candidate fault-section ranking combining impedance & OpenDSS results
    mark(5, "running", "Evaluating feeder branches against apparent reactance and simulation fit")
    located = locate_and_rank_candidates(
        payload.feeder_id,
        sig_metrics,
        payload.nominal_kv,
        opendss_candidate_eval=opendss_eval,
    )
    mark(5, "completed", f"Top candidate: {located['suspected_branch']}")

    # Stage 6: Engineering report & persistent storage
    mark(6, "running", "Preparing fault location summary and saving records")
    engine_statuses = inspect_flitc_components()
    dss_stat = check_opendss_status()
    engine_statuses.append({
        "component": "Distribution Circuit Solver (OpenDSS)",
        "status": "Active" if dss_stat["available"] else "Unavailable",
        "detail": dss_stat.get("error") or f"OpenDSS version {dss_stat.get('version')} ready",
    })

    duration_ms = max(1, int((time.perf_counter() - t0) * 1000))
    analysis_id = f"FLT-{uuid.uuid4().hex[:8].upper()}"
    created_at = datetime.now(timezone.utc).isoformat()
    owner_id = user.id if user else None

    result = {
        "analysis_id": analysis_id,
        "feeder_id": payload.feeder_id,
        "fault_detected": located["fault_detected"],
        "fault_type": located["fault_type"],
        "suspected_branch": located["suspected_branch"],
        "estimated_distance_km": located["estimated_distance_km"],
        "distance_method": located["distance_method"],
        "ranking_score_note": located["ranking_score_note"],
        "measurement_quality": sig_metrics["measurement_quality"],
        "electrical_evidence": {
            "v_rms": sig_metrics["v_rms"],
            "i_rms": sig_metrics["i_rms"],
            "phase_angles_deg": sig_metrics.get("phase_angles_deg"),
            "symmetrical_components_note": sig_metrics.get("symmetrical_components_note"),
            "voltage_sequence": sig_metrics["voltage_sequence"],
            "current_sequence": sig_metrics["current_sequence"],
            "apparent_impedance_ohm": located["apparent_impedance_ohm"],
            "apparent_reactance_ohm": located["apparent_reactance_ohm"],
        },
        "cwt_summary": sig_metrics["cwt_current"],
        "flitc_adapter": flitc_out,
        "candidates": located["candidates"],
        "engine_statuses": engine_statuses,
        "opendss_comparison": opendss_cmp,
        "provenance": {
            "measured": (
                "Time-series three-phase voltages/currents (Va, Vb, Vc, Ia, Ib, Ic)"
                if payload.samples
                else "Manual voltage/current magnitude inputs"
            ),
            "calculated": "RMS magnitudes, DFT phase angles (when waveform provided), Fortescue sequence components, Morlet CWT, Exact DMD modes, apparent Z/X",
            "simulated": (
                f"IEEE-13 OpenDSS multi-branch fault sweep ({len(opendss_eval.get('candidate_simulations', []))} branches, measured @ {payload.measurement_bus}/{payload.measurement_element})"
                if opendss_eval and opendss_eval.get("candidate_simulations")
                else "Not available / not run for this feeder"
            ),
            "estimated": "Suspected branch ranking, distance along branch (km), and heuristic proximity score",
        },
        "limitations": located.get("limitations", []),
        "duration_ms": duration_ms,
        "data_origin": "Measured Waveform Analysis" if payload.samples else "Manual Phasor Analysis",
        "created_by": owner_id,
        "created_at": created_at,
    }

    memory_store.events.insert(0, result)
    samples_preview = [s.model_dump() for s in (payload.samples or [])[:100]]
    persisted = persist_fault_analysis(
        result,
        user_id=owner_id,
        samples_preview=samples_preview,
        sampling_rate_hz=payload.sampling_rate_hz,
        user_token=user.access_token if user else None,
        allow_admin_fallback=persist_admin_fallback,
    )
    memory_store.reports.insert(0, {
        "report_id": f"RPT-{analysis_id[4:]}",
        "analysis_id": analysis_id,
        "title": f"{payload.feeder_id} — {located['fault_type']}",
        "feeder_id": payload.feeder_id,
        "suspected_branch": located["suspected_branch"],
        "estimated_distance_km": located["estimated_distance_km"],
        "persisted_to_supabase": persisted,
        "created_by": owner_id,
        "created_at": created_at,
    })
    mark(6, "completed", "Engineering report ready")
    return result
