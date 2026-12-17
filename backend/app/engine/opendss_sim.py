import os
from typing import Dict, Any, List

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
            "error": "Power flow simulation module is not available in this environment.",
        }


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
            "error": "Power flow simulation is not available right now.",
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
            "error": "Feeder circuit model file could not be found.",
            "bus_voltages": [],
            "data_origin": "IEEE-13 Power Flow Simulation",
        }

    try:
        import opendssdirect as dss  # type: ignore

        dss.Text.Command("Clear")
        dss.Text.Command(f'Compile "{CIRCUIT_PATH}"')
        dss.Solution.Solve()
        pre_pu = _collect_all_bus_pu(dss)
        pre_min_pu = round(min(pre_pu), 4) if pre_pu else None

        # Configure fault object
        phase_map = {
            "SLG_A": (1, f"{fault_bus}.1"),
            "SLG_B": (1, f"{fault_bus}.2"),
            "SLG_C": (1, f"{fault_bus}.3"),
            "LL_AB": (2, f"{fault_bus}.1.2"),
            "LL_BC": (2, f"{fault_bus}.2.3"),
            "DLG_AB": (2, f"{fault_bus}.1.2"),
            "THREE_PHASE": (3, f"{fault_bus}.1.2.3"),
        }
        phases, bus1 = phase_map.get(fault_type, (1, f"{fault_bus}.1"))
        dss.Text.Command(f"New Fault.GridSightFault Bus1={bus1} Phases={phases} R={fault_resistance_ohm}")
        dss.Solution.Solve()
        converged = bool(dss.Solution.Converged())

        bus_measurements: List[Dict[str, Any]] = []
        for bname in dss.Circuit.AllBusNames():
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

        return {
            "engine_available": True,
            "circuit_id": "IEEE13Nodeckt",
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "converged": converged,
            "error": None,
            "pre_fault_min_pu": pre_min_pu,
            "post_fault_min_pu": post_min_pu,
            "fault_current_amps": fault_currents,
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
            "error": "Unable to complete the power flow simulation. Please verify the selected bus and settings, then try again.",
            "bus_voltages": [],
            "data_origin": "IEEE-13 Power Flow Simulation",
        }
