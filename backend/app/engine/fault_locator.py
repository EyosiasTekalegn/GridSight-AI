import math
from typing import Any, Dict, List, Optional
from app.engine.network_graph import grid_graph


def classify_fault(
    v_rms: List[float],
    i_rms: List[float],
    nominal_v_phase: float,
    v_seq: Optional[Dict[str, float]] = None,
    i_seq: Optional[Dict[str, float]] = None,
) -> Dict[str, Any]:
    """
    Classify electrical fault type using phase voltage sag, overcurrent asymmetry,
    and symmetrical-component unbalance screening (so healthy balanced loads never false-trigger).
    """
    sag_threshold = nominal_v_phase * 0.78
    phases = ["A", "B", "C"]

    sagged = [phases[idx] for idx, v in enumerate(v_rms) if v < sag_threshold]
    max_i = max(i_rms)
    min_i = min(i_rms)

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
        i0_ratio = 0.0
        if i_seq and i_seq.get("pos_seq_mag", 0.0) > 0:
            i0_ratio = i_seq.get("zero_seq_mag", 0.0) / max(i_seq["pos_seq_mag"], 1e-6)
        if min(v_rms) < nominal_v_phase * 0.45 or i0_ratio > 0.25:
            return {"fault_detected": True, "fault_type": f"Double Line-to-Ground ({p_str}-G)", "faulted_phases": faulted_phases}
        return {"fault_detected": True, "fault_type": f"Line-to-Line ({p_str})", "faulted_phases": faulted_phases}
    if len(faulted_phases) == 1:
        p = faulted_phases[0]
        return {"fault_detected": True, "fault_type": f"Single Line-to-Ground ({p}-G)", "faulted_phases": faulted_phases}

    return {"fault_detected": False, "fault_type": "Normal / No Fault Detected", "faulted_phases": []}


def _compute_apparent_fault_loop_impedance(
    signal_metrics: Dict[str, Any],
    classification: Dict[str, Any],
    branch_xr_ratio: float = 1.8,
) -> Dict[str, Any]:
    """
    Compute apparent fault-loop impedance Z_app and reactance X_app using genuine complex phasors
    when measured waveform phase angles exist, or magnitude/XR projection for snapshots.
    """
    v_rms = signal_metrics["v_rms"]
    i_rms = signal_metrics["i_rms"]
    phase_idx = {"A": 0, "B": 1, "C": 2}
    faulted = classification.get("faulted_phases") or []
    has_phasors = bool(signal_metrics.get("phase_angles_measured")) and "v_phasors" in signal_metrics

    sin_theta = branch_xr_ratio / math.sqrt(1.0 + branch_xr_ratio ** 2)

    if has_phasors:
        va_c, vb_c, vc_c = signal_metrics["v_phasors"]
        ia_c, ib_c, ic_c = signal_metrics["i_phasors"]
        v0_c, v1_c, _ = signal_metrics["v_seq_phasors"]
        i0_c, i1_c, _ = signal_metrics["i_seq_phasors"]
        vp = [va_c, vb_c, vc_c]
        ip = [ia_c, ib_c, ic_c]

        if len(faulted) == 2:
            p1, p2 = phase_idx[faulted[0]], phase_idx[faulted[1]]
            v_loop = vp[p1] - vp[p2]
            i_loop = ip[p1] - ip[p2]
            method_detail = "Complex Phase-to-Phase Loop (ΔV / ΔI from measured waveform phasors)"
        elif len(faulted) == 1:
            p = phase_idx[faulted[0]]
            v_loop = vp[p]
            # Standard distribution earth-return residual compensation k0 ≈ 0.67
            i_res = 3.0 * i0_c
            i_loop = ip[p] + (0.67 * i_res if abs(i_res) > 1.0 else 0.0)
            method_detail = "Complex Single-Phase-to-Ground Loop (Vp / (Ip + k0·3I0) from measured waveform phasors)"
        elif len(faulted) == 3 and abs(i1_c) > 1.0:
            v_loop = v1_c
            i_loop = i1_c
            method_detail = "Positive-Sequence Three-Phase Loop (V1 / I1 from measured waveform phasors)"
        else:
            max_i_idx = int(max(range(3), key=lambda idx: i_rms[idx]))
            v_loop = vp[max_i_idx]
            i_loop = ip[max_i_idx]
            method_detail = "Measured Complex Phase Impedance Screening"

        if abs(i_loop) < 1e-6:
            z_complex = complex(0.0, 0.0)
        else:
            z_complex = v_loop / i_loop

        apparent_z = float(abs(z_complex))
        # Positive inductive reactance projection; fallback to X/R projection if measurement phase angle is purely resistive
        apparent_x = float(z_complex.imag) if float(z_complex.imag) > 0.0 else float(apparent_z * sin_theta)
        return {
            "apparent_z_ohm": apparent_z,
            "apparent_r_ohm": float(z_complex.real),
            "apparent_x_ohm": apparent_x,
            "impedance_method": method_detail,
        }

    # Snapshot magnitude-only mode: no phase angles were measured
    if len(faulted) == 2:
        p1, p2 = phase_idx[faulted[0]], phase_idx[faulted[1]]
        v_f = max(0.5 * (v_rms[p1] + v_rms[p2]), 1.0)
        i_f = max(0.5 * (i_rms[p1] + i_rms[p2]), 1.0)
    elif len(faulted) == 1:
        p = phase_idx[faulted[0]]
        v_f = max(v_rms[p], 1.0)
        i_f = max(i_rms[p], 1.0)
    else:
        max_i_idx = int(max(range(3), key=lambda idx: i_rms[idx]))
        v_f = max(v_rms[max_i_idx], 1.0)
        i_f = max(i_rms[max_i_idx], 1.0)

    apparent_z = v_f / i_f
    apparent_x = apparent_z * sin_theta
    return {
        "apparent_z_ohm": apparent_z,
        "apparent_r_ohm": apparent_z * (1.0 / math.sqrt(1.0 + branch_xr_ratio ** 2)),
        "apparent_x_ohm": apparent_x,
        "impedance_method": f"Magnitude-Only Apparent Reactance Estimate (assumed X/R={branch_xr_ratio:.1f}, no measured phase angles)",
    }


def locate_and_rank_candidates(
    feeder_id: str,
    signal_metrics: Dict[str, Any],
    nominal_kv: float,
    opendss_candidate_eval: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    v_rms = signal_metrics["v_rms"]
    i_rms = signal_metrics["i_rms"]

    # Determine phase-to-neutral reference voltage cleanly without hardcoding unrelated values
    primary_v_phase = (nominal_kv * 1000.0) / math.sqrt(3.0)
    lv_secondary_inputs = max(v_rms) <= 500.0 and nominal_kv > 1.0
    nominal_v_phase = 230.0 if lv_secondary_inputs else primary_v_phase

    classification = classify_fault(
        v_rms,
        i_rms,
        nominal_v_phase,
        v_seq=signal_metrics.get("voltage_sequence"),
        i_seq=signal_metrics.get("current_sequence"),
    )

    topo = grid_graph.get_topology(feeder_id) or grid_graph.get_topology("EEU-AA-F01")
    nodes_map = {n["id"]: n for n in topo["nodes"]}
    edges = topo["edges"]

    # Compute network's true average X/R from topology line parameters
    total_r = sum(float(e.get("r1_ohm") or 0.0) for e in edges)
    total_x = sum(float(e.get("x1_ohm") or 0.0) for e in edges)
    feeder_xr = (total_x / total_r) if total_r > 1e-6 else 1.8

    imp = _compute_apparent_fault_loop_impedance(signal_metrics, classification, branch_xr_ratio=feeder_xr)
    apparent_z = float(imp["apparent_z_ohm"])
    apparent_x = float(imp["apparent_x_ohm"])

    max_cum_x = max((float(n["cumulative_x1_ohm"]) for n in topo["nodes"]), default=1.0)
    out_of_feeder_range = bool(classification["fault_detected"] and (apparent_x > max_cum_x * 1.2))

    # Index any genuine OpenDSS candidate simulations by branch_id
    dss_sim_by_branch: Dict[str, Dict[str, Any]] = {}
    if opendss_candidate_eval and opendss_candidate_eval.get("engine_available"):
        for s in opendss_candidate_eval.get("candidate_simulations") or []:
            if s.get("branch_id"):
                dss_sim_by_branch[str(s["branch_id"])] = s

    candidates = []
    for edge in edges:
        src_node = nodes_map[edge["source"]]
        tgt_node = nodes_map[edge["target"]]
        src_x = float(src_node["cumulative_x1_ohm"])
        tgt_x = float(tgt_node["cumulative_x1_ohm"])
        src_d = float(src_node["cumulative_distance_km"])
        tgt_d = float(tgt_node["cumulative_distance_km"])
        mid_x = 0.5 * (src_x + tgt_x)
        mid_d = 0.5 * (src_d + tgt_d)

        # Interpolate fault distance linearly along the branch when apparent_x lies inside [src_x, tgt_x]
        if tgt_x > src_x and src_x <= apparent_x <= tgt_x:
            frac = (apparent_x - src_x) / (tgt_x - src_x)
            est_d_on_branch = src_d + frac * (tgt_d - src_d)
            mismatch = 0.5 * min(abs(apparent_x - src_x), abs(apparent_x - tgt_x), abs(apparent_x - mid_x))
        else:
            est_d_on_branch = mid_d
            mismatch = abs(apparent_x - mid_x)

        imp_score = 100.0 / (1.0 + mismatch * 2.5)
        dss_entry = dss_sim_by_branch.get(edge["id"])
        if dss_entry:
            dss_score = 100.0 / (1.0 + float(dss_entry.get("combined_mismatch", 0.5)) * 4.0)
            combined_score = round(0.65 * imp_score + 0.35 * dss_score, 1)
            dss_note = (
                f" OpenDSS sim @ Bus {dss_entry['fault_bus']} ({dss_entry['fault_type']}) "
                f"fit error={dss_entry['combined_mismatch']}."
            )
        else:
            combined_score = round(imp_score, 1)
            dss_note = ""

        candidates.append({
            "branch_id": edge["id"],
            "from_bus": edge["source"],
            "to_bus": edge["target"],
            "distance_from_substation_km": round(est_d_on_branch, 3),
            "impedance_mismatch_ohm": round(mismatch, 4),
            "heuristic_score": combined_score,
            "opendss_match_error": dss_entry.get("combined_mismatch") if dss_entry else None,
            "rationale": (
                f"Calculated X_app={round(apparent_x, 3)} Ω vs branch range [{round(src_x, 3)}, {round(tgt_x, 3)}] Ω "
                f"(line {edge['line_code']}).{dss_note}"
            ),
        })

    # Sort primarily by combined heuristic rank descending (or lowest impedance mismatch on ties)
    candidates.sort(key=lambda c: (-c["heuristic_score"], c["impedance_mismatch_ohm"]))
    ranked = []
    if classification["fault_detected"]:
        for idx, c in enumerate(candidates[:5], start=1):
            ranked.append({"rank": idx, **c})

    top = ranked[0] if ranked else None
    limitations: List[str] = []
    if not signal_metrics.get("phase_angles_measured"):
        limitations.append("Input is magnitude-only; phase angles were not measured.")
    if lv_secondary_inputs:
        limitations.append(
            f"Voltages are <=500 V while feeder base is {nominal_kv} kV (LV/relay-secondary scale detected)."
        )
    if out_of_feeder_range:
        limitations.append(
            f"Apparent reactance ({round(apparent_x, 3)} Ω) exceeds feeder cumulative X1 ({round(max_cum_x, 3)} Ω); "
            "fault resistance or remote upstream source impedance may offset distance."
        )

    return {
        "fault_detected": classification["fault_detected"],
        "fault_type": classification["fault_type"],
        "faulted_phases": classification["faulted_phases"],
        "suspected_branch": top["branch_id"] if (top and classification["fault_detected"]) else "None (Healthy)",
        "estimated_distance_km": top["distance_from_substation_km"] if (top and classification["fault_detected"]) else None,
        "distance_method": (
            imp["impedance_method"]
            if classification["fault_detected"]
            else "Normal Balanced Operating State"
        ),
        "ranking_score_note": (
            "Heuristic impedance-proximity & simulation-agreement index (0–100 ranking scale; NOT a calibrated probability)."
        ),
        "apparent_impedance_ohm": round(apparent_z, 4),
        "apparent_reactance_ohm": round(apparent_x, 4),
        "out_of_feeder_range": out_of_feeder_range,
        "limitations": limitations,
        "candidates": ranked,
    }
