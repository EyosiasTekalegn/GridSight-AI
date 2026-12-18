import math
import os
from typing import Any, Dict, List, Optional, Tuple

CIRCUIT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "circuits", "IEEE13Nodeckt.dss")
)

# Authoritative mapping from GridSight IEEE-13 topology branches to IEEE13Nodeckt.dss elements
IEEE13_BRANCH_OPENDSS_MAP: Dict[str, Dict[str, str]] = {
    "L-Sub": {"kind": "xfmr", "element": "Transformer.Sub", "from_bus": "SourceBus", "to_bus": "650"},
    "L-Reg": {"kind": "reg", "element": "Transformer.Reg1", "from_bus": "650", "to_bus": "RG60"},
    "L-650-632": {"kind": "line", "line_name": "650632", "element": "Line.650632", "from_bus": "RG60", "to_bus": "632"},
    "L-632-633": {"kind": "line", "line_name": "632633", "element": "Line.632633", "from_bus": "632", "to_bus": "633"},
    "L-633-634": {"kind": "xfmr", "element": "Transformer.XFM1", "from_bus": "633", "to_bus": "634"},
    "L-632-645": {"kind": "line", "line_name": "632645", "element": "Line.632645", "from_bus": "632", "to_bus": "645"},
    "L-645-646": {"kind": "line", "line_name": "645646", "element": "Line.645646", "from_bus": "645", "to_bus": "646"},
    "L-632-670": {"kind": "line", "line_name": "632670", "element": "Line.632670", "from_bus": "632", "to_bus": "670"},
    "L-670-671": {"kind": "line", "line_name": "670671", "element": "Line.670671", "from_bus": "670", "to_bus": "671"},
    "L-671-680": {"kind": "line", "line_name": "671680", "element": "Line.671680", "from_bus": "671", "to_bus": "680"},
    "L-671-692": {"kind": "line", "line_name": "671692", "element": "Line.671692", "from_bus": "671", "to_bus": "692"},
    "L-692-675": {"kind": "line", "line_name": "692675", "element": "Line.692675", "from_bus": "692", "to_bus": "675"},
    "L-671-684": {"kind": "line", "line_name": "671684", "element": "Line.671684", "from_bus": "671", "to_bus": "684"},
}

_UNITS_NAME_MAP = {1: "mi", 2: "kft", 3: "km", 4: "m", 5: "ft", 6: "in", 7: "cm"}
_UNITS_TO_KM = {
    1: 1.609344,   # miles -> km
    2: 0.3048,     # kft -> km
    3: 1.0,        # km -> km
    4: 0.001,      # m -> km
    5: 0.0003048,  # ft -> km
    6: 0.0000254,  # in -> km
    7: 0.00001,    # cm -> km
}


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
    if "THREE-PHASE" in label or "ABC" in label or "3PH" in label:
        return "THREE_PHASE"
    if "DOUBLE LINE-TO-GROUND" in label or "DLG" in label:
        if "AB" in label:
            return "DLG_AB"
        if "BC" in label:
            return "DLG_BC"
        if "AC" in label or "CA" in label:
            return "DLG_AC"
        return "DLG_AB"
    if "LINE-TO-LINE" in label or label.startswith("LL"):
        if "AB" in label:
            return "LL_AB"
        if "BC" in label:
            return "LL_BC"
        if "AC" in label or "CA" in label:
            return "LL_AC"
        return "LL_BC"
    if "B-G" in label or "SLG_B" in label:
        return "SLG_B"
    if "C-G" in label or "SLG_C" in label:
        return "SLG_C"
    return "SLG_A"


def _required_phases_for_fault(fault_type: str) -> List[int]:
    mapping = {
        "SLG_A": [1],
        "SLG_B": [2],
        "SLG_C": [3],
        "LL_AB": [1, 2],
        "LL_BC": [2, 3],
        "LL_AC": [1, 3],
        "DLG_AB": [1, 2],
        "DLG_BC": [2, 3],
        "DLG_AC": [1, 3],
        "THREE_PHASE": [1, 2, 3],
    }
    return mapping.get(fault_type.upper(), [1])


def _build_fault_command(bus_name: str, fault_type: str, fault_resistance_ohm: float) -> Tuple[str, str]:
    """
    Build exact OpenDSS Fault element terminal/phase-node specification:
    - SLG: 1-phase terminal Bus1=bus.p Bus2=bus.0 Phases=1
    - LL (ungrounded phase-to-phase): 1-phase element across phase pair Bus1=bus.p1 Bus2=bus.p2 Phases=1
    - DLG (double-phase-to-ground): 2-phase element Bus1=bus.p1.p2 Bus2=bus.0.0 Phases=2
    - THREE_PHASE: 3-phase element Bus1=bus.1.2.3 Bus2=bus.0.0.0 Phases=3
    """
    ft = fault_type.upper()
    req = _required_phases_for_fault(ft)
    r_val = max(float(fault_resistance_ohm), 0.001)

    if ft.startswith("LL_") and len(req) == 2:
        cmd = (
            f"New Fault.GridSightFault Bus1={bus_name}.{req[0]} "
            f"Bus2={bus_name}.{req[1]} Phases=1 R={r_val}"
        )
        return cmd, f"Bus1={bus_name}.{req[0]} -> Bus2={bus_name}.{req[1]} (Phases=1, ungrounded L-L)"

    if ft.startswith("DLG_") and len(req) == 2:
        cmd = (
            f"New Fault.GridSightFault Bus1={bus_name}.{req[0]}.{req[1]} "
            f"Bus2={bus_name}.0.0 Phases=2 R={r_val}"
        )
        return cmd, f"Bus1={bus_name}.{req[0]}.{req[1]} -> Bus2={bus_name}.0.0 (Phases=2, DLG)"

    if ft == "THREE_PHASE":
        cmd = (
            f"New Fault.GridSightFault Bus1={bus_name}.1.2.3 "
            f"Bus2={bus_name}.0.0.0 Phases=3 R={r_val}"
        )
        return cmd, f"Bus1={bus_name}.1.2.3 -> Bus2={bus_name}.0.0.0 (Phases=3, 3-phase bolted/resistive)"

    p = req[0]
    cmd = f"New Fault.GridSightFault Bus1={bus_name}.{p} Bus2={bus_name}.0 Phases=1 R={r_val}"
    return cmd, f"Bus1={bus_name}.{p} -> Bus2={bus_name}.0 (Phases=1, SLG)"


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


def _read_bus_phase_voltages(dss: Any, bus_name: str) -> Optional[Dict[str, Any]]:
    all_buses = {b.lower(): b for b in dss.Circuit.AllBusNames()}
    resolved = all_buses.get(bus_name.strip().lower())
    if not resolved:
        return None
    dss.Circuit.SetActiveBus(resolved)
    nodes = [int(n) for n in dss.Bus.Nodes()]
    pu_va = list(dss.Bus.puVmagAngle())
    v_ang_raw = list(dss.Bus.VMagAngle())
    base_kv = float(dss.Bus.kVBase())
    by_phase_pu: Dict[int, float] = {}
    by_phase_v_volts: Dict[int, float] = {}
    by_phase_deg: Dict[int, float] = {}
    for idx, node_num in enumerate(nodes):
        if 2 * idx + 1 < len(pu_va):
            by_phase_pu[node_num] = float(pu_va[2 * idx])
        if 2 * idx + 1 < len(v_ang_raw):
            by_phase_v_volts[node_num] = float(v_ang_raw[2 * idx])
            by_phase_deg[node_num] = float(v_ang_raw[2 * idx + 1])

    pu_list = [round(by_phase_pu[p], 4) if p in by_phase_pu else None for p in (1, 2, 3)]
    v_list = [round(by_phase_v_volts[p], 2) if p in by_phase_v_volts else None for p in (1, 2, 3)]
    deg_list = [round(by_phase_deg[p], 2) if p in by_phase_deg else None for p in (1, 2, 3)]
    present_pu = [v for v in pu_list if v is not None]
    return {
        "bus": resolved,
        "base_kv": round(base_kv, 3),
        "pu_phases": pu_list,
        "volts_ln_phases": v_list,
        "angles_deg": deg_list,
        "min_pu": round(min(present_pu), 4) if present_pu else 1.0,
    }


def _read_element_terminal_currents(dss: Any, element_name: str) -> List[float]:
    try:
        idx = dss.Circuit.SetActiveElement(element_name)
        if idx < 0:
            return []
        raw = list(dss.CktElement.Currents())
        n_cond = min(3, int(dss.CktElement.NumConductors()))
        return [
            round(abs(complex(raw[2 * c], raw[2 * c + 1])), 2)
            for c in range(n_cond)
            if 2 * c + 1 < len(raw)
        ]
    except Exception:
        return []


import re


def _sanitize_dss_id(raw: str, prefix: str = "id") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_]", "_", (raw or "").strip())
    if not cleaned:
        cleaned = prefix
    if not cleaned[0].isalpha():
        cleaned = f"{prefix}_{cleaned}"
    return cleaned[:48]


def _compile_dynamic_topology_circuit(
    dss: Any,
    feeder_id: str,
    topo: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Build and compile a live OpenDSS 3-phase power-flow circuit dynamically from any
    NetworkGraph / custom Network Model topology (nodes with voltage_kv, edges with length_km, r1_ohm, x1_ohm, phases).
    """
    nodes = topo.get("nodes") or []
    edges = topo.get("edges") or []
    if not nodes or not edges:
        raise ValueError(f"Feeder '{feeder_id}' has no buses or branches to simulate.")

    nodes_by_id: Dict[str, Dict[str, Any]] = {str(n["id"]): n for n in nodes}
    in_deg: Dict[str, int] = {str(n["id"]): 0 for n in nodes}
    out_deg: Dict[str, int] = {str(n["id"]): 0 for n in nodes}
    for e in edges:
        u = str(e.get("source") or "")
        v = str(e.get("target") or "")
        if u in out_deg:
            out_deg[u] += 1
        if v in in_deg:
            in_deg[v] += 1

    source_node = next(
        (str(n["id"]) for n in nodes if str(n.get("node_type", "")).lower() == "substation"),
        next((nid for nid, deg in in_deg.items() if deg == 0), str(nodes[0]["id"])),
    )

    orig_to_dss_bus: Dict[str, str] = {}
    dss_to_orig_bus: Dict[str, str] = {}
    used_bus_names = set()
    for n in nodes:
        orig_id = str(n["id"])
        candidate = _sanitize_dss_id(orig_id, prefix="bus")
        base_cand = candidate
        suffix = 2
        while candidate.lower() in used_bus_names:
            candidate = f"{base_cand}_{suffix}"
            suffix += 1
        used_bus_names.add(candidate.lower())
        orig_to_dss_bus[orig_id] = candidate
        dss_to_orig_bus[candidate.lower()] = orig_id

    src_kv = float(nodes_by_id[source_node].get("voltage_kv") or 15.0)
    if src_kv <= 0:
        src_kv = 15.0
    src_dss = orig_to_dss_bus[source_node]
    ckt_name = _sanitize_dss_id(feeder_id, prefix="ckt")

    commands: List[str] = [
        "Clear",
        f"New Circuit.{ckt_name} basekv={src_kv:.4f} pu=1.00 phases=3 bus1={src_dss} Angle=0 MVAsc3=20000 MVAsc1=15000",
    ]

    orig_to_dss_line: Dict[str, str] = {}
    used_line_names = set()
    voltage_bases = set()
    for n in nodes:
        kv = float(n.get("voltage_kv") or src_kv)
        if kv > 0:
            voltage_bases.add(round(kv, 4))

    for idx, e in enumerate(edges):
        orig_u = str(e.get("source") or "")
        orig_v = str(e.get("target") or "")
        if orig_u not in orig_to_dss_bus or orig_v not in orig_to_dss_bus or orig_u == orig_v:
            continue

        u_dss = orig_to_dss_bus[orig_u]
        v_dss = orig_to_dss_bus[orig_v]
        kv_u = float(nodes_by_id[orig_u].get("voltage_kv") or src_kv)
        kv_v = float(nodes_by_id[orig_v].get("voltage_kv") or kv_u)

        # If voltage level steps up/down significantly across a branch, insert a step transformer first
        line_from_bus = u_dss
        if abs(kv_u - kv_v) > 0.2 * max(kv_u, kv_v, 0.1):
            xfmr_sec_bus = f"{u_dss}_to_{v_dss}_sec"
            xfmr_name = _sanitize_dss_id(f"xf_{orig_u}_{orig_v}_{idx}", prefix="xf")
            commands.append(
                f"New Transformer.{xfmr_name} Phases=3 Windings=2 Xhl=4.5 "
                f"wdg=1 bus={u_dss} kv={kv_u:.4f} kva=10000 %r=0.5 "
                f"wdg=2 bus={xfmr_sec_bus} kv={kv_v:.4f} kva=10000 %r=0.5"
            )
            line_from_bus = xfmr_sec_bus

        phases = int(e.get("phases") or 3)
        phases = max(1, min(3, phases))
        if phases == 3:
            ph_suffix = ".1.2.3"
        elif phases == 2:
            ph_suffix = ".2.3"
        else:
            ph_suffix = ".1"

        length_km = max(0.01, float(e.get("length_km") or 0.5))
        r1_ohm = max(0.002, float(e.get("r1_ohm") if e.get("r1_ohm") is not None else length_km * 0.22))
        x1_ohm = max(0.002, float(e.get("x1_ohm") if e.get("x1_ohm") is not None else length_km * 0.42))
        r1_per_km = max(0.005, r1_ohm / length_km)
        x1_per_km = max(0.005, x1_ohm / length_km)
        r0_per_km = r1_per_km * 2.5
        x0_per_km = x1_per_km * 3.0

        orig_eid = str(e.get("id") or f"BR_{idx + 1}")
        line_name = _sanitize_dss_id(orig_eid, prefix="ln")
        base_ln = line_name
        ln_suffix = 2
        while line_name.lower() in used_line_names:
            line_name = f"{base_ln}_{ln_suffix}"
            ln_suffix += 1
        used_line_names.add(line_name.lower())
        orig_to_dss_line[orig_eid.lower()] = line_name

        commands.append(
            f"New Line.{line_name} Phases={phases} Bus1={line_from_bus}{ph_suffix} Bus2={v_dss}{ph_suffix} "
            f"R1={r1_per_km:.6f} X1={x1_per_km:.6f} R0={r0_per_km:.6f} X0={x0_per_km:.6f} "
            f"C1=0.0 C0=0.0 Length={length_km:.4f} Units=km"
        )

    # Add realistic balanced downstream distribution loads so baseline load-flow currents are realistic
    for n in nodes:
        nid = str(n["id"])
        if nid == source_node:
            continue
        ntype = str(n.get("node_type", "")).lower()
        if ntype == "load" or out_deg.get(nid, 0) == 0:
            bus_dss = orig_to_dss_bus[nid]
            kv = float(n.get("voltage_kv") or src_kv)
            load_name = _sanitize_dss_id(f"ld_{nid}", prefix="ld")
            commands.append(
                f"New Load.{load_name} Bus1={bus_dss}.1.2.3 Phases=3 Conn=Wye Model=1 kV={kv:.4f} kW=120 pf=0.95"
            )

    bases_str = " ".join(f"{b:.4f}" for b in sorted(voltage_bases, reverse=True))
    commands.append(f"Set VoltageBases=[{bases_str}]")
    commands.append("CalcVoltageBases")

    for cmd in commands:
        dss.Text.Command(cmd)

    # Pick sensible default measurement bus/element on this feeder (first downstream branch from substation)
    first_edge = next((e for e in edges if str(e.get("source")) == source_node), edges[0])
    default_meas_bus = str(first_edge.get("target") or source_node)
    first_line_orig = str(first_edge.get("id") or "")
    first_line_dss = orig_to_dss_line.get(first_line_orig.lower(), "")
    default_meas_element = f"Line.{first_line_dss}" if first_line_dss else ""

    return {
        "circuit_id": feeder_id,
        "source_node": source_node,
        "orig_to_dss_bus": orig_to_dss_bus,
        "dss_to_orig_bus": dss_to_orig_bus,
        "orig_to_dss_line": orig_to_dss_line,
        "default_meas_bus": default_meas_bus,
        "default_meas_element": default_meas_element,
    }


def run_opendss_fault_simulation(
    fault_bus: str,
    fault_type: str = "SLG_A",
    fault_resistance_ohm: float = 5.0,
    measurement_bus: str = "632",
    measurement_element: str = "Line.650632",
    fault_line: Optional[str] = None,
    fault_location_pu: Optional[float] = None,
    feeder_id: str = "IEEE-13",
    custom_topology: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Execute an independent, clean OpenDSS power flow + fault simulation.
    - For `IEEE-13`, compiles the authoritative `IEEE13Nodeckt.dss` circuit file.
    - For any other feeder (`EEU-AA-F01` or a custom Network Model), dynamically compiles a real
      OpenDSS 3-phase circuit from the feeder's topology (`nodes` & `edges`).
    Each invocation clears and recompiles from scratch so zero state leaks across runs.
    """
    from app.engine.network_graph import grid_graph

    resolved_feeder = (feeder_id or "IEEE-13").strip() or "IEEE-13"
    is_ieee13 = resolved_feeder == "IEEE-13" and custom_topology is None
    circuit_label = "IEEE13Nodeckt" if is_ieee13 else resolved_feeder

    status = check_opendss_status()
    if not status["available"]:
        return {
            "engine_available": False,
            "feeder_id": resolved_feeder,
            "circuit_id": circuit_label,
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "measurement_bus": measurement_bus,
            "measurement_element": measurement_element,
            "converged": False,
            "error": "Power flow simulation is not available in this server environment.",
            "bus_voltages": [],
            "data_origin": "Power Flow Simulation Unavailable",
        }

    if is_ieee13 and not os.path.exists(CIRCUIT_PATH):
        return {
            "engine_available": True,
            "feeder_id": resolved_feeder,
            "circuit_id": circuit_label,
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "measurement_bus": measurement_bus,
            "measurement_element": measurement_element,
            "converged": False,
            "error": "The IEEE 13-node feeder circuit file could not be found on the server.",
            "bus_voltages": [],
            "data_origin": f"{resolved_feeder} Power Flow Simulation",
        }

    try:
        import opendssdirect as dss  # type: ignore

        orig_to_dss_bus: Dict[str, str] = {}
        dss_to_orig_bus: Dict[str, str] = {}
        orig_to_dss_line: Dict[str, str] = {}
        effective_meas_bus = measurement_bus
        effective_meas_element = measurement_element

        if is_ieee13:
            dss.Text.Command("Clear")
            dss.Text.Command(f'Compile "{CIRCUIT_PATH}"')
        else:
            topo = None
            if custom_topology:
                topo = grid_graph.register_custom_topology(custom_topology)
                resolved_feeder = topo["feeder_id"]
                circuit_label = resolved_feeder
            else:
                topo = grid_graph.get_topology(resolved_feeder)
            if not topo:
                return {
                    "engine_available": True,
                    "feeder_id": resolved_feeder,
                    "circuit_id": circuit_label,
                    "fault_bus": fault_bus,
                    "fault_type": fault_type,
                    "fault_resistance_ohm": fault_resistance_ohm,
                    "measurement_bus": measurement_bus,
                    "measurement_element": measurement_element,
                    "converged": False,
                    "error": f"Network model '{resolved_feeder}' could not be found for OpenDSS simulation.",
                    "bus_voltages": [],
                    "data_origin": f"{resolved_feeder} Dynamic Power Flow Simulation",
                }
            dyn_meta = _compile_dynamic_topology_circuit(dss, resolved_feeder, topo)
            orig_to_dss_bus = dyn_meta["orig_to_dss_bus"]
            dss_to_orig_bus = dyn_meta["dss_to_orig_bus"]
            orig_to_dss_line = dyn_meta["orig_to_dss_line"]

            # Automatically resolve measurement point onto this feeder if caller left IEEE-13 defaults
            if effective_meas_bus not in orig_to_dss_bus:
                effective_meas_bus = dyn_meta["default_meas_bus"]
            if (
                not effective_meas_element
                or effective_meas_element == "Line.650632"
                or effective_meas_element.replace("Line.", "").lower() not in orig_to_dss_line
            ):
                effective_meas_element = dyn_meta["default_meas_element"]

        dss.Solution.Solve()
        if not bool(dss.Solution.Converged()):
            return {
                "engine_available": True,
                "feeder_id": resolved_feeder,
                "circuit_id": circuit_label,
                "fault_bus": fault_bus,
                "fault_type": fault_type,
                "fault_resistance_ohm": fault_resistance_ohm,
                "measurement_bus": effective_meas_bus,
                "measurement_element": effective_meas_element,
                "converged": False,
                "error": "Pre-fault baseline power flow did not converge.",
                "bus_voltages": [],
                "data_origin": (
                    "IEEE-13 Power Flow Simulation"
                    if is_ieee13
                    else f"{resolved_feeder} Dynamic OpenDSS Power Flow"
                ),
            }

        pre_pu = _collect_all_bus_pu(dss)
        pre_min_pu = round(min(pre_pu), 4) if pre_pu else None

        requested_orig_bus = fault_bus.strip()
        target_bus_for_fault = orig_to_dss_bus.get(requested_orig_bus, requested_orig_bus)
        line_length_km: Optional[float] = None
        split_applied = False

        # Optional mid-line fault placement by splitting the target OpenDSS Line element at fault_location_pu
        if fault_line and fault_location_pu is not None and 0.02 <= float(fault_location_pu) <= 0.98:
            clean_line = fault_line.replace("Line.", "").replace("line.", "").strip()
            clean_line = orig_to_dss_line.get(clean_line.lower(), clean_line)
            line_lookup = {ln.lower(): ln for ln in dss.Lines.AllNames()}
            resolved_line = line_lookup.get(clean_line.lower())
            if not resolved_line:
                return {
                    "engine_available": True,
                    "feeder_id": resolved_feeder,
                    "circuit_id": circuit_label,
                    "fault_bus": requested_orig_bus,
                    "fault_type": fault_type,
                    "fault_resistance_ohm": fault_resistance_ohm,
                    "measurement_bus": effective_meas_bus,
                    "measurement_element": effective_meas_element,
                    "converged": False,
                    "error": f"Line '{fault_line}' does not exist in feeder '{resolved_feeder}'.",
                    "bus_voltages": [],
                    "data_origin": (
                        "IEEE-13 Power Flow Simulation"
                        if is_ieee13
                        else f"{resolved_feeder} Dynamic OpenDSS Power Flow"
                    ),
                }
            dss.Lines.Name(resolved_line)
            b1 = dss.Lines.Bus1()
            b2 = dss.Lines.Bus2()
            raw_len = float(dss.Lines.Length())
            unit_code = int(dss.Lines.Units())
            unit_str = _UNITS_NAME_MAP.get(unit_code, "km" if not is_ieee13 else "ft")
            line_length_km = round(raw_len * _UNITS_TO_KM.get(unit_code, 1.0 if not is_ieee13 else 0.0003048), 4)
            lcode = dss.Lines.LineCode()
            r1_val = float(dss.Lines.R1())
            x1_val = float(dss.Lines.X1())
            r0_val = float(dss.Lines.R0())
            x0_val = float(dss.Lines.X0())
            nphases = int(dss.Lines.Phases())
            frac = float(fault_location_pu)
            node_suffix = "." + ".".join(b1.split(".")[1:]) if "." in b1 else ".1.2.3"
            temp_bus = f"flt_{resolved_line}_{int(round(frac * 100))}"
            temp_bus_nodes = f"{temp_bus}{node_suffix}"

            dss.Text.Command(f"Edit Line.{resolved_line} Bus2={temp_bus_nodes} Length={raw_len * frac:.4f} Units={unit_str}")
            if lcode:
                dss.Text.Command(
                    f"New Line.{resolved_line}_seg2 Phases={nphases} Bus1={temp_bus_nodes} "
                    f"Bus2={b2} LineCode={lcode} Length={raw_len * (1.0 - frac):.4f} Units={unit_str}"
                )
            else:
                dss.Text.Command(
                    f"New Line.{resolved_line}_seg2 Phases={nphases} Bus1={temp_bus_nodes} Bus2={b2} "
                    f"R1={r1_val:.6f} X1={x1_val:.6f} R0={r0_val:.6f} X0={x0_val:.6f} "
                    f"C1=0.0 C0=0.0 Length={raw_len * (1.0 - frac):.4f} Units={unit_str}"
                )
            dss.Text.Command("CalcVoltageBases")
            target_bus_for_fault = temp_bus
            split_applied = True
        else:
            all_buses = list(dss.Circuit.AllBusNames())
            bus_lookup = {b.lower(): b for b in all_buses}
            resolved_bus = bus_lookup.get(target_bus_for_fault.lower())
            if not resolved_bus:
                return {
                    "engine_available": True,
                    "feeder_id": resolved_feeder,
                    "circuit_id": circuit_label,
                    "fault_bus": requested_orig_bus,
                    "fault_type": fault_type,
                    "fault_resistance_ohm": fault_resistance_ohm,
                    "measurement_bus": effective_meas_bus,
                    "measurement_element": effective_meas_element,
                    "converged": False,
                    "error": f"Bus '{fault_bus}' does not exist in feeder '{resolved_feeder}'.",
                    "bus_voltages": [],
                    "data_origin": (
                        "IEEE-13 Power Flow Simulation"
                        if is_ieee13
                        else f"{resolved_feeder} Dynamic OpenDSS Power Flow"
                    ),
                }
            target_bus_for_fault = resolved_bus

        # Validate that all phases required by the fault type actually exist on the target bus
        dss.Circuit.SetActiveBus(target_bus_for_fault)
        available_nodes = set(int(n) for n in dss.Bus.Nodes())
        req_phases = _required_phases_for_fault(fault_type)
        missing_phases = [p for p in req_phases if p not in available_nodes]
        display_fault_bus = (
            target_bus_for_fault
            if split_applied
            else dss_to_orig_bus.get(target_bus_for_fault.lower(), target_bus_for_fault)
        )
        if missing_phases:
            return {
                "engine_available": True,
                "feeder_id": resolved_feeder,
                "circuit_id": circuit_label,
                "fault_bus": display_fault_bus,
                "fault_type": fault_type,
                "fault_resistance_ohm": fault_resistance_ohm,
                "measurement_bus": effective_meas_bus,
                "measurement_element": effective_meas_element,
                "converged": False,
                "error": (
                    f"Bus '{display_fault_bus}' only has phase nodes {sorted(available_nodes)}; "
                    f"fault '{fault_type}' requires phase(s) {missing_phases}."
                ),
                "bus_voltages": [],
                "data_origin": (
                    "IEEE-13 Power Flow Simulation"
                    if is_ieee13
                    else f"{resolved_feeder} Dynamic OpenDSS Power Flow"
                ),
            }

        fault_cmd, fault_spec_desc = _build_fault_command(target_bus_for_fault, fault_type, fault_resistance_ohm)
        dss.Text.Command(fault_cmd)
        dss.Solution.Solve()
        converged = bool(dss.Solution.Converged())

        bus_measurements: List[Dict[str, Any]] = []
        for bname in dss.Circuit.AllBusNames():
            if bname.startswith("flt_") or bname.endswith("_sec"):
                continue
            dss.Circuit.SetActiveBus(bname)
            nodes = [int(n) for n in dss.Bus.Nodes()]
            pu_vals = list(dss.Bus.puVmagAngle())[0::2]
            phase_pu: Dict[int, float] = {}
            for idx, node_num in enumerate(nodes):
                if idx < len(pu_vals):
                    phase_pu[node_num] = float(pu_vals[idx])
            if phase_pu:
                display_bname = dss_to_orig_bus.get(bname.lower(), bname)
                bus_measurements.append({
                    "bus": display_bname,
                    "base_kv": round(float(dss.Bus.kVBase()), 3),
                    "pu_v1": round(phase_pu[1], 4) if 1 in phase_pu else None,
                    "pu_v2": round(phase_pu[2], 4) if 2 in phase_pu else None,
                    "pu_v3": round(phase_pu[3], 4) if 3 in phase_pu else None,
                    "min_pu": round(float(min(phase_pu.values())), 4),
                })

        post_min_pu = min((b["min_pu"] for b in bus_measurements), default=None)

        dss.Circuit.SetActiveElement("Fault.GridSightFault")
        raw_currents = list(dss.CktElement.Currents())
        n_cond = min(3, int(dss.CktElement.NumConductors()))
        fault_currents = [
            round(abs(complex(raw_currents[2 * idx], raw_currents[2 * idx + 1])), 2)
            for idx in range(n_cond)
            if 2 * idx + 1 < len(raw_currents)
        ]

        dss_meas_bus = orig_to_dss_bus.get(effective_meas_bus, effective_meas_bus)
        meas_bus_info = _read_bus_phase_voltages(dss, dss_meas_bus) or (
            _read_bus_phase_voltages(dss, "632") if is_ieee13 else None
        )

        resolved_meas_el = effective_meas_element
        if not is_ieee13 and resolved_meas_el:
            el_clean = resolved_meas_el.replace("Line.", "").lower()
            if el_clean in orig_to_dss_line:
                resolved_meas_el = f"Line.{orig_to_dss_line[el_clean]}"
        meas_element_currents = _read_element_terminal_currents(dss, resolved_meas_el) if resolved_meas_el else []
        if not meas_element_currents and is_ieee13:
            meas_element_currents = _read_element_terminal_currents(dss, "Line.650632")

        return {
            "engine_available": True,
            "feeder_id": resolved_feeder,
            "circuit_id": circuit_label,
            "fault_bus": display_fault_bus,
            "fault_line": fault_line if split_applied else None,
            "fault_location_pu": round(float(fault_location_pu), 3) if split_applied and fault_location_pu is not None else None,
            "line_length_km": line_length_km,
            "fault_type": fault_type,
            "fault_spec": fault_spec_desc,
            "fault_resistance_ohm": fault_resistance_ohm,
            "measurement_bus": (
                dss_to_orig_bus.get(meas_bus_info["bus"].lower(), meas_bus_info["bus"])
                if meas_bus_info
                else effective_meas_bus
            ),
            "measurement_element": effective_meas_element,
            "measured_bus_pu": meas_bus_info["pu_phases"] if meas_bus_info else None,
            "measured_bus_volts_ln": meas_bus_info["volts_ln_phases"] if meas_bus_info else None,
            "measured_bus_angles_deg": meas_bus_info["angles_deg"] if meas_bus_info else None,
            "feeder_head_current_amps": meas_element_currents,
            "converged": converged,
            "error": None if converged else "Fault simulation did not converge for the selected configuration.",
            "pre_fault_min_pu": pre_min_pu,
            "post_fault_min_pu": post_min_pu,
            "fault_current_amps": fault_currents,
            "bus_voltages": bus_measurements,
            "data_origin": (
                "IEEE-13 Power Flow Simulation"
                if is_ieee13
                else f"{resolved_feeder} Dynamic OpenDSS Power Flow"
            ),
        }
    except Exception as exc:
        return {
            "engine_available": True,
            "feeder_id": resolved_feeder,
            "circuit_id": circuit_label,
            "fault_bus": fault_bus,
            "fault_type": fault_type,
            "fault_resistance_ohm": fault_resistance_ohm,
            "measurement_bus": measurement_bus,
            "measurement_element": measurement_element,
            "converged": False,
            "error": f"Power flow simulation could not be completed: {exc}",
            "bus_voltages": [],
            "data_origin": (
                "IEEE-13 Power Flow Simulation"
                if is_ieee13
                else f"{resolved_feeder} Dynamic OpenDSS Power Flow"
            ),
        }


def simulate_candidate_locations(
    candidate_edges: List[Dict[str, Any]],
    measured_v_rms: List[float],
    measured_i_rms: List[float],
    detected_fault_type: str,
    fault_resistance_ohm: float = 5.0,
    max_candidates: int = 5,
    measurement_bus: str = "632",
    measurement_element: str = "Line.650632",
    feeder_id: str = "IEEE-13",
    custom_topology: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Dynamically simulate multiple candidate fault branches and physical intermediate positions
    along those branches on either `IEEE-13` (`IEEE13Nodeckt.dss`) or any dynamic custom/reference
    feeder topology, comparing simulated sag & current profiles against the observed measurements.
    """
    status = check_opendss_status()
    if not status["available"]:
        return {
            "engine_available": False,
            "feeder_id": feeder_id,
            "simulated_fault_type": map_fault_type_to_opendss(detected_fault_type),
            "measurement_bus": measurement_bus,
            "measurement_element": measurement_element,
            "candidate_simulations": [],
            "best_opendss_branch": None,
            "error": status.get("error") or "OpenDSS is unavailable in this environment.",
            "data_origin": "Power Flow Simulation Unavailable",
        }

    is_ieee13 = feeder_id == "IEEE-13" and custom_topology is None
    dss_fault_type = map_fault_type_to_opendss(detected_fault_type)
    v_max = max(measured_v_rms) or 1.0
    measured_v_ratio = [v / v_max for v in measured_v_rms]
    i_max = max(measured_i_rms) or 1.0
    measured_i_ratio = [i / i_max for i in measured_i_rms]

    simulations: List[Dict[str, Any]] = []
    tested_branches = set()

    for edge in candidate_edges[: max_candidates + 2]:
        branch_id = str(edge.get("branch_id") or edge.get("id") or "").strip()
        if not branch_id or branch_id in tested_branches:
            continue
        tested_branches.add(branch_id)

        meta = IEEE13_BRANCH_OPENDSS_MAP.get(branch_id) if is_ieee13 else None
        target_bus = str(edge.get("to_bus") or edge.get("target") or "").strip()
        source_bus = str(edge.get("from_bus") or edge.get("source") or "").strip()

        if meta and meta["kind"] == "line":
            probe_specs = [
                (meta["to_bus"], meta["line_name"], 0.25),
                (meta["to_bus"], meta["line_name"], 0.50),
                (meta["to_bus"], meta["line_name"], 0.75),
            ]
        elif not is_ieee13 and branch_id and target_bus:
            probe_specs = [
                (target_bus, branch_id, 0.25),
                (target_bus, branch_id, 0.50),
                (target_bus, branch_id, 0.75),
            ]
        else:
            bus_cand = target_bus if target_bus.lower() not in ("sourcebus",) else source_bus
            if not bus_cand:
                continue
            probe_specs = [(bus_cand, None, None)]

        best_branch_probe: Optional[Dict[str, Any]] = None
        for probe_bus, probe_line, probe_frac in probe_specs:
            sim = run_opendss_fault_simulation(
                fault_bus=probe_bus,
                fault_type=dss_fault_type,
                fault_resistance_ohm=fault_resistance_ohm,
                measurement_bus=measurement_bus,
                measurement_element=measurement_element,
                fault_line=probe_line,
                fault_location_pu=probe_frac,
                feeder_id=feeder_id,
                custom_topology=custom_topology,
            )
            if not sim.get("converged"):
                continue

            sim_v_raw = sim.get("measured_bus_pu") or [1.0, 1.0, 1.0]
            sim_v_pu = [float(v) if v is not None else 1.0 for v in sim_v_raw[:3]]
            while len(sim_v_pu) < 3:
                sim_v_pu.append(1.0)
            sim_v_max = max(sim_v_pu) or 1.0
            sim_v_ratio = [v / sim_v_max for v in sim_v_pu]
            voltage_profile_rmse = math.sqrt(sum((a - b) ** 2 for a, b in zip(measured_v_ratio, sim_v_ratio)) / 3.0)

            head_i = sim.get("feeder_head_current_amps") or sim.get("fault_current_amps") or []
            if len(head_i) == 3:
                sim_i_max = max(head_i) or 1.0
                sim_i_ratio = [x / sim_i_max for x in head_i]
                i_shape_rmse = math.sqrt(sum((a - b) ** 2 for a, b in zip(measured_i_ratio, sim_i_ratio)) / 3.0)
                i_mag_err = abs(sim_i_max - i_max) / max(i_max, sim_i_max, 1.0)
                current_rel_error = 0.5 * i_shape_rmse + 0.5 * i_mag_err
            elif head_i:
                sim_i_max = max(head_i)
                current_rel_error = abs(sim_i_max - i_max) / max(i_max, sim_i_max, 1.0)
            else:
                current_rel_error = 0.5

            combined_mismatch = round(0.60 * voltage_profile_rmse + 0.40 * current_rel_error, 4)
            entry = {
                "branch_id": branch_id,
                "fault_bus": sim["fault_bus"],
                "fault_line": sim.get("fault_line"),
                "fault_location_pu": sim.get("fault_location_pu"),
                "line_length_km": sim.get("line_length_km"),
                "fault_type": dss_fault_type,
                "measurement_bus": sim.get("measurement_bus", measurement_bus),
                "measurement_element": sim.get("measurement_element", measurement_element),
                "converged": True,
                "post_fault_min_pu": sim.get("post_fault_min_pu"),
                "fault_current_amps": sim.get("fault_current_amps"),
                "feeder_head_current_amps": head_i,
                "voltage_profile_rmse": round(voltage_profile_rmse, 4),
                "current_rel_error": round(current_rel_error, 4),
                "combined_mismatch": combined_mismatch,
            }
            if best_branch_probe is None or entry["combined_mismatch"] < best_branch_probe["combined_mismatch"]:
                best_branch_probe = entry

        if best_branch_probe is not None:
            simulations.append(best_branch_probe)
        if len(simulations) >= max_candidates:
            break

    simulations.sort(key=lambda s: s["combined_mismatch"])
    best_branch = simulations[0]["branch_id"] if simulations else None
    best_sim = None
    if simulations:
        top_sim = simulations[0]
        best_sim = run_opendss_fault_simulation(
            fault_bus=top_sim["fault_bus"],
            fault_type=dss_fault_type,
            fault_resistance_ohm=fault_resistance_ohm,
            measurement_bus=top_sim["measurement_bus"],
            measurement_element=top_sim["measurement_element"],
            fault_line=top_sim.get("fault_line"),
            fault_location_pu=top_sim.get("fault_location_pu"),
            feeder_id=feeder_id,
            custom_topology=custom_topology,
        )

    return {
        "engine_available": True,
        "feeder_id": feeder_id,
        "simulated_fault_type": dss_fault_type,
        "measurement_bus": best_sim["measurement_bus"] if best_sim else measurement_bus,
        "measurement_element": best_sim["measurement_element"] if best_sim else measurement_element,
        "candidate_simulations": simulations,
        "best_opendss_branch": best_branch,
        "best_simulation_detail": best_sim,
        "error": None if simulations else "No candidate buses/branches converged for this fault configuration.",
        "data_origin": (
            "IEEE-13 Power Flow Simulation (Multi-Branch & Mid-Line Verification)"
            if is_ieee13
            else f"{feeder_id} Dynamic OpenDSS Power Flow (Multi-Branch & Mid-Line Verification)"
        ),
    }
