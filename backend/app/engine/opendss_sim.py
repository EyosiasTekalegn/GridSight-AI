import math
import os
from typing import Any, Dict, List, Optional

CIRCUIT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "circuits", "IEEE13Nodeckt.dss")
)


def check_opendss_status() -> Dict[str, Any]:
    try:
        import opendssdirect as dss  # type: ignore

        return {
            "available": True,
            "version": getattr(dss, "__version__", "installed"),
            "circuit_file_exists": os.path.exists(CIRCUIT_PATH),
        }
    except Exception:
        return {
            "available": False,
            "version": None,
            "circuit_file_exists": os.path.exists(CIRCUIT_PATH),
            "error": "Power flow simulation module (OpenDSSDirect) is not installed in this environment.",
        }


def map_fault_type_to_opendss(fault_type_label: str) -> str:
    label = (fault_type_label or "").upper()
    if "THREE-PHASE" in label or "ABC" in label:
        return "THREE_PHASE"
    if "DOUBLE LINE-TO-GROUND" in label:
        if "AB" in label:
            return "DLG_AB"
        if "BC" in label:
            return "DLG_BC"
        if "AC" in label:
            return "DLG_AC"
        return "DLG_AB"
    if "LINE-TO-LINE" in label:
        if "AB" in label:
            return "LL_AB"
        if "BC" in label:
            return "LL_BC"
        if "AC" in label:
            return "LL_AC"
        return "LL_BC"
    if "B-G" in label or "SLG_B" in label:
        return "SLG_B"
    if "C-G" in label or "SLG_C" in label:
        return "SLG_C"
    return "SLG_A"


def _collect_all_bus_pu(dss: Any) -> List[float]:
    for attr in ("AllBusMagPu", "AllBusVMagPu", "AllBusVmagPu"):
        fn = getattr(dss.Circuit, attr, None)
        if callable(fn):
            vals = [float(v) for v in fn() if float(v) > 0]
            if vals:
                return vals

    collected: List[float] = []
    for bname in dss.Circuit.AllBusNames():
        dss.Circuit.SetActiveBus(bname)
        pu_vals = list(dss.Bus.puVmagAngle())[0::2]
        collected.extend(float(v) for v in pu_vals if float(v) > 0)
    return collected


def _fault_bus_spec(dss_bus: str, fault_type: str) -> tuple[int, str]:
    phase_map = {
        "SLG_A": (1, f"{dss_bus}.1"),
        "SLG_B": (1, f"{dss_bus}.2"),
        "SLG_C": (1, f"{dss_bus}.3"),
        "LL_AB": (2, f"{dss_bus}.1.2"),
        "LL_BC": (2, f"{dss_bus}.2.3"),
        "LL_AC": (2, f"{dss_bus}.1.3"),
        "DLG_AB": (2, f"{dss_bus}.1.2"),
        "DLG_BC": (2, f"{dss_bus}.2.3"),
        "DLG_AC": (2, f"{dss_bus}.1.3"),
        "THREE_PHASE": (3, f"{dss_bus}.1.2.3"),
    }
    return phase_map.get(fault_type.upper(), (1, f"{dss_bus}.1"))


def run_opendss_fault_simulation(
    fault_bus: str,
    fault_type: str = "SLG_A",
    fault_resistance_ohm: float = 5.0,
) -> Dict[str, Any]:
    status = check_opendss_status()
    if not status["available"]:
        return {
            "engine_available": False,
            "circuit_id": "IEEE13Nodeckt",
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "converged": False,
            "error": "Power flow simulation is not available in this server environment.",
            "bus_voltages": [],
            "data_origin": "Power Flow Simulation Unavailable",
        }

    if not os.path.exists(CIRCUIT_PATH):
        return {
            "engine_available": True,
            "circuit_id": "IEEE13Nodeckt",
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "converged": False,
            "error": "The IEEE 13-node feeder circuit file could not be found on the server.",
            "bus_voltages": [],
            "data_origin": "IEEE-13 Power Flow Simulation",
        }

    try:
        import opendssdirect as dss  # type: ignore

        dss.Text.Command("Clear")
        dss.Text.Command(f'Compile "{CIRCUIT_PATH}"')
        dss.Solution.Solve()
        if not bool(dss.Solution.Converged()):
            return {
                "engine_available": True,
                "circuit_id": "IEEE13Nodeckt",
                "fault_bus": fault_bus,
                "fault_type": fault_type,
                "fault_resistance_ohm": fault_resistance_ohm,
                "converged": False,
                "error": "Pre-fault baseline power flow did not converge.",
                "bus_voltages": [],
                "data_origin": "IEEE-13 Power Flow Simulation",
            }

        all_buses = list(dss.Circuit.AllBusNames())
        bus_lookup = {b.lower(): b for b in all_buses}
        resolved_bus = bus_lookup.get(fault_bus.strip().lower())
        if not resolved_bus:
            return {
                "engine_available": True,
                "circuit_id": "IEEE13Nodeckt",
                "fault_bus": fault_bus,
                "fault_type": fault_type,
                "fault_resistance_ohm": fault_resistance_ohm,
                "converged": False,
                "error": f"Bus '{fault_bus}' does not exist in the IEEE-13 feeder circuit.",
                "bus_voltages": [],
                "data_origin": "IEEE-13 Power Flow Simulation",
            }

        pre_pu = _collect_all_bus_pu(dss)
        pre_min_pu = round(min(pre_pu), 4) if pre_pu else None

        phases, bus1 = _fault_bus_spec(resolved_bus, fault_type)
        dss.Text.Command(f"New Fault.GridSightFault Bus1={bus1} Phases={phases} R={fault_resistance_ohm}")
        dss.Solution.Solve()
        converged = bool(dss.Solution.Converged())

        bus_measurements: List[Dict[str, Any]] = []
        for bname in all_buses:
            dss.Circuit.SetActiveBus(bname)
            pu_vals = list(dss.Bus.puVmagAngle())[0::2]
            if pu_vals:
                bus_measurements.append({
                    "bus": bname,
                    "base_kv": round(float(dss.Bus.kVBase()), 3),
                    "pu_v1": round(float(pu_vals[0]), 4) if len(pu_vals) > 0 else None,
                    "pu_v2": round(float(pu_vals[1]), 4) if len(pu_vals) > 1 else None,
                    "pu_v3": round(float(pu_vals[2]), 4) if len(pu_vals) > 2 else None,
                    "min_pu": round(float(min(pu_vals)), 4),
                })

        post_min_pu = min((b["min_pu"] for b in bus_measurements), default=None)

        dss.Circuit.SetActiveElement("Fault.GridSightFault")
        raw_currents = list(dss.CktElement.Currents())
        fault_currents = [
            round(abs(complex(raw_currents[idx], raw_currents[idx + 1])), 2)
            for idx in range(0, len(raw_currents) - 1, 2)
        ][:3]

        # Collect source-head currents & phase voltages at bus 650 / Line.650632 for feeder-head comparison
        head_currents: List[float] = []
        try:
            dss.Circuit.SetActiveElement("Line.650632")
            raw_head = list(dss.CktElement.Currents())
            head_currents = [
                round(abs(complex(raw_head[idx], raw_head[idx + 1])), 2)
                for idx in range(0, len(raw_head) - 1, 2)
            ][:3]
        except Exception:
            head_currents = []

        return {
            "engine_available": True,
            "circuit_id": "IEEE13Nodeckt",
            "fault_bus": resolved_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "converged": converged,
            "error": None if converged else "Fault simulation did not converge for the selected configuration.",
            "pre_fault_min_pu": pre_min_pu,
            "post_fault_min_pu": post_min_pu,
            "fault_current_amps": fault_currents,
            "feeder_head_current_amps": head_currents,
            "bus_voltages": bus_measurements,
            "data_origin": "IEEE-13 Power Flow Simulation",
        }
    except Exception:
        return {
            "engine_available": True,
            "circuit_id": "IEEE13Nodeckt",
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "converged": False,
            "error": "Power flow simulation could not be completed. Please check the selected bus and try again.",
            "bus_voltages": [],
            "data_origin": "IEEE-13 Power Flow Simulation",
        }


def simulate_candidate_locations(
    candidate_edges: List[Dict[str, Any]],
    measured_v_rms: List[float],
    measured_i_rms: List[float],
    detected_fault_type: str,
    fault_resistance_ohm: float = 5.0,
    max_candidates: int = 5,
) -> Dict[str, Any]:
    """
    Dynamically simulate multiple candidate fault locations on the IEEE 13-node OpenDSS circuit
    using the detected fault type and compare simulated sag/current profiles to measured evidence.
    """
    status = check_opendss_status()
    if not status["available"]:
        return {
            "engine_available": False,
            "simulated_fault_type": map_fault_type_to_opendss(detected_fault_type),
            "candidate_simulations": [],
            "best_opendss_branch": None,
            "error": status.get("error") or "OpenDSS is unavailable in this environment.",
            "data_origin": "Power Flow Simulation Unavailable",
        }

    dss_fault_type = map_fault_type_to_opendss(detected_fault_type)
    # Normalize measured voltage sag ratios (min/max phase voltage) and max/min phase current ratios
    v_max = max(measured_v_rms) or 1.0
    measured_v_ratio = [v / v_max for v in measured_v_rms]
    i_max = max(measured_i_rms) or 1.0

    simulations: List[Dict[str, Any]] = []
    tested_buses = set()

    for edge in candidate_edges[: max_candidates + 2]:
        target_bus = str(edge.get("to_bus") or edge.get("target") or "").strip()
        source_bus = str(edge.get("from_bus") or edge.get("source") or "").strip()
        candidate_bus = target_bus if target_bus.lower() not in ("sourcebus",) else source_bus
        if not candidate_bus or candidate_bus in tested_buses:
            continue
        tested_buses.add(candidate_bus)

        sim = run_opendss_fault_simulation(
            fault_bus=candidate_bus,
            fault_type=dss_fault_type,
            fault_resistance_ohm=fault_resistance_ohm,
        )
        if not sim.get("converged"):
            continue

        # Compare simulated bus 650 (substation MV bus) PU voltage sag profile against measured phase sags
        bus650 = next((b for b in sim.get("bus_voltages", []) if b["bus"].lower() == "650"), None)
        sim_v_pu = [
            float(bus650.get("pu_v1") or 1.0) if bus650 else 1.0,
            float(bus650.get("pu_v2") or 1.0) if bus650 else 1.0,
            float(bus650.get("pu_v3") or 1.0) if bus650 else 1.0,
        ]
        sim_v_max = max(sim_v_pu) or 1.0
        sim_v_ratio = [v / sim_v_max for v in sim_v_pu]
        voltage_profile_rmse = math.sqrt(sum((a - b) ** 2 for a, b in zip(measured_v_ratio, sim_v_ratio)) / 3.0)

        head_i = sim.get("feeder_head_current_amps") or sim.get("fault_current_amps") or []
        sim_i_max = max(head_i) if head_i else 0.0
        current_rel_error = abs(sim_i_max - i_max) / max(i_max, sim_i_max, 1.0) if sim_i_max > 0 else 0.5

        combined_mismatch = round(0.65 * voltage_profile_rmse + 0.35 * current_rel_error, 4)
        simulations.append({
            "branch_id": edge.get("branch_id") or edge.get("id"),
            "fault_bus": sim["fault_bus"],
            "fault_type": dss_fault_type,
            "converged": True,
            "post_fault_min_pu": sim.get("post_fault_min_pu"),
            "fault_current_amps": sim.get("fault_current_amps"),
            "feeder_head_current_amps": head_i,
            "voltage_profile_rmse": round(voltage_profile_rmse, 4),
            "current_rel_error": round(current_rel_error, 4),
            "combined_mismatch": combined_mismatch,
        })
        if len(simulations) >= max_candidates:
            break

    simulations.sort(key=lambda s: s["combined_mismatch"])
    best_branch = simulations[0]["branch_id"] if simulations else None
    best_sim = None
    if simulations:
        best_sim = run_opendss_fault_simulation(
            fault_bus=simulations[0]["fault_bus"],
            fault_type=dss_fault_type,
            fault_resistance_ohm=fault_resistance_ohm,
        )

    return {
        "engine_available": True,
        "simulated_fault_type": dss_fault_type,
        "candidate_simulations": simulations,
        "best_opendss_branch": best_branch,
        "best_simulation_detail": best_sim,
        "error": None if simulations else "No candidate buses converged during OpenDSS simulation.",
        "data_origin": "IEEE-13 Power Flow Simulation (Multi-Bus Candidate Verification)",
    }
