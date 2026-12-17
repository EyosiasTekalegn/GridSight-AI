from typing import Dict, Any, List
import math
from app.engine.network_graph import grid_graph


def classify_fault(v_rms: List[float], i_rms: List[float], nominal_v_phase: float) -> Dict[str, Any]:
    """Classify electrical fault type using phase voltage sag and overcurrent patterns."""
    sag_threshold = nominal_v_phase * 0.78
    phases = ["A", "B", "C"]

    sagged = [phases[idx] for idx, v in enumerate(v_rms) if v < sag_threshold]
    max_i = max(i_rms)
    min_i = min(i_rms)

    # Only flag current-driven faulted phases when there is an actual fault asymmetry
    # or severe short-circuit overcurrent (so healthy balanced loads do not false-trigger).
    high_i: List[str] = []
    if max_i > 35.0:
        is_unbalanced = min_i < max_i * 0.45
        if is_unbalanced:
            overcurrent_threshold = max_i * 0.65
            high_i = [phases[idx] for idx, i in enumerate(i_rms) if i >= overcurrent_threshold and i > 35.0]
        elif all(v < nominal_v_phase * 0.85 for v in v_rms) or min_i >= 250.0:
            high_i = list(phases)

    faulted_phases = sorted(set(sagged) | set(high_i))

    if not faulted_phases:
        return {"fault_detected": False, "fault_type": "Normal / No Fault Detected", "faulted_phases": []}

    if len(faulted_phases) == 3:
        return {"fault_detected": True, "fault_type": "Three-Phase Balanced (ABC)", "faulted_phases": faulted_phases}
    if len(faulted_phases) == 2:
        p_str = "".join(faulted_phases)
        if min(v_rms) < nominal_v_phase * 0.45:
            return {"fault_detected": True, "fault_type": f"Double Line-to-Ground ({p_str}-G)", "faulted_phases": faulted_phases}
        return {"fault_detected": True, "fault_type": f"Line-to-Line ({p_str})", "faulted_phases": faulted_phases}
    if len(faulted_phases) == 1:
        p = faulted_phases[0]
        return {"fault_detected": True, "fault_type": f"Single Line-to-Ground ({p}-G)", "faulted_phases": faulted_phases}

    return {"fault_detected": False, "fault_type": "Normal / No Fault Detected", "faulted_phases": []}


def locate_and_rank_candidates(
    feeder_id: str,
    signal_metrics: Dict[str, Any],
    nominal_kv: float,
) -> Dict[str, Any]:
    v_rms = signal_metrics["v_rms"]
    i_rms = signal_metrics["i_rms"]

    # Estimate nominal phase-to-neutral voltage reference
    nominal_v_phase = max(max(v_rms), (nominal_kv * 1000.0) / math.sqrt(3.0) if max(v_rms) > 1000 else 230.0)
    classification = classify_fault(v_rms, i_rms, nominal_v_phase)

    # Apparent fault loop reactance X_app (Simple Reactance Method approximation)
    max_i_idx = int(max(range(3), key=lambda idx: i_rms[idx]))
    v_f = max(v_rms[max_i_idx], 1.0)
    i_f = max(i_rms[max_i_idx], 1.0)
    # Typical distribution feeder X/R ~ 1.8 -> sin(theta) ~ 0.87
    apparent_z = v_f / i_f
    apparent_x = apparent_z * 0.87

    topo = grid_graph.get_topology(feeder_id) or grid_graph.get_topology("EEU-AA-F01")
    nodes_map = {n["id"]: n for n in topo["nodes"]}
    edges = topo["edges"]

    # Map apparent reactance onto feeder line impedance scale
    max_cum_x = max((n["cumulative_x1_ohm"] for n in topo["nodes"]), default=2.5)
    # Normalize apparent reactance into circuit range when snapshot values are LV scaled
    scaled_x = min(apparent_x, max_cum_x * 1.1) if apparent_x <= max_cum_x * 2.0 else (apparent_x % max(max_cum_x, 0.5))

    candidates = []
    for edge in edges:
        src_node = nodes_map[edge["source"]]
        tgt_node = nodes_map[edge["target"]]
        mid_x = 0.5 * (src_node["cumulative_x1_ohm"] + tgt_node["cumulative_x1_ohm"])
        mid_d = 0.5 * (src_node["cumulative_distance_km"] + tgt_node["cumulative_distance_km"])
        mismatch = abs(scaled_x - mid_x)
        score = round(100.0 / (1.0 + mismatch * 2.5), 1)
        candidates.append({
            "branch_id": edge["id"],
            "from_bus": edge["source"],
            "to_bus": edge["target"],
            "distance_from_substation_km": round(mid_d, 3),
            "impedance_mismatch_ohm": round(mismatch, 4),
            "heuristic_score": score,
            "rationale": f"Branch midpoint X1={round(mid_x, 3)} Ω vs apparent X_app={round(scaled_x, 3)} Ω (line {edge['line_code']}).",
        })

    candidates.sort(key=lambda c: c["impedance_mismatch_ohm"])
    ranked = []
    if classification["fault_detected"]:
        for idx, c in enumerate(candidates[:5], start=1):
            ranked.append({"rank": idx, **c})

    top = ranked[0] if ranked else None
    return {
        "fault_detected": classification["fault_detected"],
        "fault_type": classification["fault_type"],
        "suspected_branch": top["branch_id"] if (top and classification["fault_detected"]) else "None (Healthy)",
        "estimated_distance_km": top["distance_from_substation_km"] if (top and classification["fault_detected"]) else None,
        "distance_method": "Reactance & Apparent Impedance Branch Mapping" if classification["fault_detected"] else "Normal Balanced Operating State",
        "ranking_score_note": "Impedance-proximity ranking across distribution feeder branches (0–100 scale).",
        "apparent_impedance_ohm": round(apparent_z, 4),
        "apparent_reactance_ohm": round(apparent_x, 4),
        "candidates": ranked,
    }
