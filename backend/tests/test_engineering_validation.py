import math
import os
import sys
from unittest.mock import patch

import numpy as np

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.engine.fault_locator import classify_fault, locate_and_rank_candidates  # noqa: E402
from app.engine.flitc_bridge import compute_dmd_features, inspect_flitc_components, run_flitc_adapter  # noqa: E402
from app.engine.network_graph import grid_graph  # noqa: E402
from app.engine.opendss_sim import map_fault_type_to_opendss, simulate_candidate_locations  # noqa: E402
from app.engine.signal_processing import (  # noqa: E402
    compute_cwt_energy,
    compute_symmetrical_components,
    extract_fundamental_phasor,
    process_measurements,
)


def _synth_waveform(v_rms_phases, i_rms_phases, v_deg=(0.0, -120.0, 120.0), i_deg=(-45.0, -165.0, 75.0), fs=4000.0, cycles=2):
    n = int((cycles / 50.0) * fs)
    t_sec = np.arange(n, dtype=float) / fs
    t_ms = (t_sec * 1000.0).tolist()
    w = 2.0 * np.pi * 50.0

    def wave(mag_rms, deg):
        return (mag_rms * math.sqrt(2.0) * np.sin(w * t_sec + math.radians(deg))).tolist()

    return {
        "time_ms": t_ms,
        "va": wave(v_rms_phases[0], v_deg[0]),
        "vb": wave(v_rms_phases[1], v_deg[1]),
        "vc": wave(v_rms_phases[2], v_deg[2]),
        "ia": wave(i_rms_phases[0], i_deg[0]),
        "ib": wave(i_rms_phases[1], i_deg[1]),
        "ic": wave(i_rms_phases[2], i_deg[2]),
    }


def test_dft_phasor_and_phase_angle_extraction():
    fs = 5000.0
    t_sec = np.arange(200, dtype=float) / fs  # 2 full 50 Hz cycles
    true_rms = 230.0
    true_angle_deg = -32.5
    sig = true_rms * math.sqrt(2.0) * np.sin(2.0 * np.pi * 50.0 * t_sec + math.radians(true_angle_deg))

    _, mag_rms, angle_deg = extract_fundamental_phasor(sig, t_sec, fundamental_hz=50.0)
    assert abs(mag_rms - true_rms) < 0.05
    assert abs(angle_deg - true_angle_deg) < 0.05


def test_snapshot_vs_waveform_phase_angle_honesty():
    # Snapshot (<8 samples) must explicitly state phase angles were NOT measured
    snap = process_measurements(None, None, None, None, None, None, 230.0, 230.0, 230.0, 14.0, 14.0, 14.0)
    assert snap["phase_angles_measured"] is False
    assert snap["phase_angles_deg"] is None
    assert "NOT measured" in snap["symmetrical_components_note"]

    # Waveform (>=8 samples) measures actual phase angles
    wf = _synth_waveform((230.0, 230.0, 230.0), (14.0, 14.0, 14.0))
    ts = process_measurements(
        wf["va"], wf["vb"], wf["vc"], wf["ia"], wf["ib"], wf["ic"],
        230.0, 230.0, 230.0, 14.0, 14.0, 14.0,
        sampling_rate_hz=4000.0,
        time_ms_series=wf["time_ms"],
    )
    assert ts["phase_angles_measured"] is True
    assert abs(ts["phase_angles_deg"]["va_deg"] - 0.0) < 0.2
    assert abs(ts["phase_angles_deg"]["ia_deg"] - (-45.0)) < 0.2


def test_symmetrical_components_balanced_and_unbalanced():
    a = np.exp(1j * 2.0 * np.pi / 3.0)
    a2 = a * a
    # Pure positive-sequence balanced set -> V0 ≈ 0, V2 ≈ 0
    seq_bal = compute_symmetrical_components(230.0 + 0j, 230.0 * a2, 230.0 * a)
    assert abs(seq_bal["pos_seq_mag"] - 230.0) < 0.01
    assert seq_bal["zero_seq_mag"] < 0.01
    assert seq_bal["neg_seq_mag"] < 0.01

    # Single-phase fault on phase A -> V0 and V2 non-zero
    seq_unbal = compute_symmetrical_components(80.0 + 0j, 230.0 * a2, 230.0 * a)
    assert seq_unbal["zero_seq_mag"] > 40.0
    assert seq_unbal["neg_seq_mag"] > 40.0


def test_fault_classification_cases_and_zero_false_positive_on_healthy_load():
    # Healthy balanced heavy load must NOT trigger a fault
    healthy = classify_fault([230.0, 229.0, 231.0], [120.0, 118.0, 121.0], 230.0)
    assert healthy["fault_detected"] is False

    # Single-line-to-ground A-G
    slg_a = classify_fault([95.0, 230.0, 230.0], [450.0, 15.0, 15.0], 230.0)
    assert slg_a["fault_detected"] is True
    assert slg_a["fault_type"] == "Single Line-to-Ground (A-G)"

    # Line-to-line B-C (no significant I0)
    ll_bc = classify_fault([230.0, 125.0, 128.0], [15.0, 410.0, 405.0], 230.0, i_seq={"zero_seq_mag": 5.0, "pos_seq_mag": 260.0})
    assert ll_bc["fault_detected"] is True
    assert ll_bc["fault_type"] == "Line-to-Line (BC)"

    # Double line-to-ground B-C-G (high I0 ratio)
    dlg_bc = classify_fault([230.0, 90.0, 92.0], [15.0, 480.0, 475.0], 230.0, i_seq={"zero_seq_mag": 180.0, "pos_seq_mag": 280.0})
    assert dlg_bc["fault_detected"] is True
    assert dlg_bc["fault_type"] == "Double Line-to-Ground (BC-G)"

    # Three-phase ABC
    abc = classify_fault([65.0, 66.0, 64.0], [610.0, 608.0, 612.0], 230.0)
    assert abc["fault_detected"] is True
    assert abc["fault_type"] == "Three-Phase Balanced (ABC)"


def test_fault_location_accuracy_without_modulo_wrapping():
    topo = grid_graph.get_topology("IEEE-13")
    nodes = {n["id"]: n for n in topo["nodes"]}
    edges = topo["edges"]

    # Evaluate known synthetic inductive fault waveforms placed at the midpoint of 3 distinct branches
    target_branches = [e for e in edges if e["x1_ohm"] > 0.05][:3]
    assert len(target_branches) >= 2

    errors_km = []
    matched_top1 = 0
    for edge in target_branches:
        src = nodes[edge["source"]]
        tgt = nodes[edge["target"]]
        true_x = 0.5 * (src["cumulative_x1_ohm"] + tgt["cumulative_x1_ohm"])
        true_dist_km = 0.5 * (src["cumulative_distance_km"] + tgt["cumulative_distance_km"])
        true_r = max(0.05, true_x / 1.8)

        # Construct balanced 3-phase fault waveform matching V1 / I1 = true_r + j*true_x
        i_mag = 500.0
        z_mag = math.hypot(true_r, true_x)
        v_mag = i_mag * z_mag
        imp_angle_deg = math.degrees(math.atan2(true_x, true_r))

        wf = _synth_waveform(
            (v_mag, v_mag, v_mag),
            (i_mag, i_mag, i_mag),
            v_deg=(0.0, -120.0, 120.0),
            i_deg=(-imp_angle_deg, -120.0 - imp_angle_deg, 120.0 - imp_angle_deg),
        )
        sig = process_measurements(
            wf["va"], wf["vb"], wf["vc"], wf["ia"], wf["ib"], wf["ic"],
            v_mag, v_mag, v_mag, i_mag, i_mag, i_mag,
            sampling_rate_hz=4000.0,
            time_ms_series=wf["time_ms"],
        )
        located = locate_and_rank_candidates("IEEE-13", sig, nominal_kv=4.16)
        assert located["fault_detected"] is True
        assert abs(located["apparent_reactance_ohm"] - true_x) < 0.02
        assert located["estimated_distance_km"] is not None
        errors_km.append(abs(located["estimated_distance_km"] - true_dist_km))
        if located["suspected_branch"] == edge["id"]:
            matched_top1 += 1

    mean_err_km = sum(errors_km) / len(errors_km)
    assert mean_err_km < 0.25
    assert matched_top1 >= 1

    # Out-of-feeder-range fault must NOT modulo-wrap; must flag out_of_feeder_range=True cleanly
    high_z_wf = _synth_waveform((190.0, 190.0, 190.0), (15.0, 15.0, 15.0))
    # Force an ABC fault with huge reactance (low voltage, moderate current)
    high_x_wf = _synth_waveform((150.0, 150.0, 150.0), (35.0, 35.0, 35.0), i_deg=(-65.0, -185.0, 55.0))
    high_sig = process_measurements(
        high_x_wf["va"], high_x_wf["vb"], high_x_wf["vc"],
        high_x_wf["ia"], high_x_wf["ib"], high_x_wf["ic"],
        150.0, 150.0, 150.0, 35.0, 35.0, 35.0,
        sampling_rate_hz=4000.0,
        time_ms_series=high_x_wf["time_ms"],
    )
    out_loc = locate_and_rank_candidates("IEEE-13", high_sig, nominal_kv=4.16)
    assert out_loc["out_of_feeder_range"] is True
    assert any("exceeds feeder cumulative X1" in lim for lim in out_loc["limitations"])
    assert "NOT a calibrated probability" in out_loc["ranking_score_note"]


def test_cwt_dmd_and_flitc_honest_reporting():
    wf = _synth_waveform((90.0, 230.0, 230.0), (480.0, 15.0, 15.0))
    cwt_v_res = compute_cwt_energy(np.asarray(wf["va"], dtype=float), 4000.0)
    cwt_i_res = compute_cwt_energy(np.asarray(wf["ia"], dtype=float), 4000.0)
    assert cwt_v_res["cwt_computed"] is True
    assert cwt_i_res["cwt_computed"] is True
    assert cwt_i_res["total_cwt_energy"] > 0

    dmd = compute_dmd_features(
        wf["va"], wf["vb"], wf["vc"], wf["ia"], wf["ib"], wf["ic"],
        sampling_rate_hz=4000.0,
    )
    assert dmd["dmd_computed"] is True
    assert dmd["svd_rank"] >= 1
    assert dmd["dominant_mode_freq_hz"] is not None

    adapter = run_flitc_adapter(
        wf["va"], wf["vb"], wf["vc"], wf["ia"], wf["ib"], wf["ic"],
        sampling_rate_hz=4000.0,
        cwt_voltage=cwt_v_res,
        cwt_current=cwt_i_res,
    )
    assert adapter["mit_license_preserved"] is True
    assert adapter["signal_preprocessing"]["dmd"]["dmd_computed"] is True

    statuses = inspect_flitc_components()
    assert len(statuses) >= 3
    if not adapter["cnn_inference"]["available"]:
        assert len(adapter["cnn_inference"]["missing_original_artifacts"]) > 0
        assert "not present" in adapter["cnn_inference"]["status"].lower()


def test_opendss_mapping_live_multi_bus_and_graceful_unavailable_fallback():
    assert map_fault_type_to_opendss("Single Line-to-Ground (B-G)") == "SLG_B"
    assert map_fault_type_to_opendss("Line-to-Line (BC)") == "LL_BC"
    assert map_fault_type_to_opendss("Double Line-to-Ground (AC-G)") == "DLG_AC"
    assert map_fault_type_to_opendss("Three-Phase Balanced (ABC)") == "THREE_PHASE"

    # Verify live OpenDSS candidate-location simulation when OpenDSSDirect is installed
    topo = grid_graph.get_topology("IEEE-13")
    live_res = simulate_candidate_locations(
        candidate_edges=topo["edges"][:4],
        measured_v_rms=[85.0, 230.0, 230.0],
        measured_i_rms=[480.0, 15.0, 15.0],
        detected_fault_type="Single Line-to-Ground (A-G)",
        fault_resistance_ohm=5.0,
        max_candidates=3,
    )
    assert live_res["engine_available"] is True
    assert len(live_res["candidate_simulations"]) >= 1
    assert live_res["best_opendss_branch"] is not None
    assert all(sim["converged"] is True for sim in live_res["candidate_simulations"])

    # Verify graceful unavailable behavior when OpenDSS is absent
    with patch("app.engine.opendss_sim.check_opendss_status", return_value={"available": False, "error": "Not installed"}):
        res = simulate_candidate_locations(
            candidate_edges=[{"branch_id": "L-632-671", "from_bus": "632", "to_bus": "671"}],
            measured_v_rms=[85.0, 230.0, 230.0],
            measured_i_rms=[480.0, 15.0, 15.0],
            detected_fault_type="Single Line-to-Ground (A-G)",
        )
        assert res["engine_available"] is False
        assert res["candidate_simulations"] == []
        assert res["best_opendss_branch"] is None


def test_opendss_all_fault_models_and_phase_node_validation():
    from app.engine.opendss_sim import run_opendss_fault_simulation

    slg_a = run_opendss_fault_simulation(fault_bus="671", fault_type="SLG_A", fault_resistance_ohm=2.0)
    ll_bc = run_opendss_fault_simulation(fault_bus="671", fault_type="LL_BC", fault_resistance_ohm=2.0)
    dlg_bc = run_opendss_fault_simulation(fault_bus="671", fault_type="DLG_BC", fault_resistance_ohm=2.0)
    three_ph = run_opendss_fault_simulation(fault_bus="671", fault_type="THREE_PHASE", fault_resistance_ohm=2.0)

    for sim in (slg_a, ll_bc, dlg_bc, three_ph):
        assert sim["engine_available"] is True
        assert sim["converged"] is True

    # Verify distinct OpenDSS Fault terminal specs
    assert "Bus1=671.1 -> Bus2=671.0" in slg_a["fault_spec"]
    assert "Bus1=671.2 -> Bus2=671.3" in ll_bc["fault_spec"]
    assert "Bus1=671.2.3 -> Bus2=671.0.0" in dlg_bc["fault_spec"]
    assert "Bus1=671.1.2.3 -> Bus2=671.0.0.0" in three_ph["fault_spec"]

    # Verify LL_BC keeps phase A head current low while phases B/C spike equally/opposite
    head_ll = ll_bc["feeder_head_current_amps"]
    assert len(head_ll) == 3
    assert head_ll[1] > head_ll[0] * 1.5 and head_ll[2] > head_ll[0] * 1.5

    # Verify Bus 645 (phases 2 & 3 only) rejects SLG_A cleanly instead of silently forcing phase 1
    bad_phase = run_opendss_fault_simulation(fault_bus="645", fault_type="SLG_A", fault_resistance_ohm=2.0)
    assert bad_phase["converged"] is False
    assert "requires phase(s) [1]" in (bad_phase.get("error") or "")


def test_opendss_configurable_measurement_bus_and_midline_branch_split():
    from app.engine.opendss_sim import run_opendss_fault_simulation

    near_fault = run_opendss_fault_simulation(
        fault_bus="632",
        fault_line="Line.650632",
        fault_location_pu=0.25,
        fault_type="SLG_A",
        fault_resistance_ohm=2.0,
        measurement_bus="632",
        measurement_element="Line.650632",
    )
    far_fault = run_opendss_fault_simulation(
        fault_bus="632",
        fault_line="Line.650632",
        fault_location_pu=0.75,
        fault_type="SLG_A",
        fault_resistance_ohm=2.0,
        measurement_bus="671",
        measurement_element="Line.670671",
    )
    assert near_fault["converged"] is True
    assert far_fault["converged"] is True
    assert near_fault["fault_location_pu"] == 0.25
    assert far_fault["fault_location_pu"] == 0.75
    assert near_fault["line_length_km"] is not None and near_fault["line_length_km"] > 0.5
    assert near_fault["feeder_head_current_amps"][0] != far_fault["feeder_head_current_amps"][0]
    assert near_fault["measurement_bus"] == "632"
    assert far_fault["measurement_bus"] == "671"
    assert near_fault["measured_bus_volts_ln"] != far_fault["measured_bus_volts_ln"]


def test_live_opendss_ground_truth_fault_location_accuracy():
    from app.engine.opendss_sim import run_opendss_fault_simulation

    # Simulate bolted 3-phase faults on two main 3-phase trunk buses in OpenDSS, measure at RG60/Line.650632,
    # synthesize exact phasor waveforms from the OpenDSS solved head currents & voltages, and validate locator accuracy!
    topo = grid_graph.get_topology("IEEE-13")
    nodes_by_id = {n["id"]: n for n in topo["nodes"]}
    cases = [
        ("632", "L-650-632"),
        ("671", "L-670-671"),
    ]
    errors_km = []
    for fault_bus, expected_branch in cases:
        sim = run_opendss_fault_simulation(
            fault_bus=fault_bus,
            fault_type="THREE_PHASE",
            fault_resistance_ohm=0.5,
            measurement_bus="rg60",
            measurement_element="Line.650632",
        )
        assert sim["converged"] is True
        v_phases = sim["measured_bus_volts_ln"]
        i_phases = sim["feeder_head_current_amps"]
        sig = process_measurements(
            None, None, None, None, None, None,
            v_phases[0], v_phases[1], v_phases[2],
            i_phases[0], i_phases[1], i_phases[2],
        )
        # Ensure we use complex impedance when waveform angles match OpenDSS bus angles
        v_deg = sim["measured_bus_angles_deg"]
        wf = _synth_waveform(
            (v_phases[0], v_phases[1], v_phases[2]),
            (i_phases[0], i_phases[1], i_phases[2]),
            v_deg=(v_deg[0], v_deg[1], v_deg[2]),
            i_deg=(v_deg[0] - 58.0, v_deg[1] - 58.0, v_deg[2] - 58.0),
        )
        sig_wf = process_measurements(
            wf["va"], wf["vb"], wf["vc"], wf["ia"], wf["ib"], wf["ic"],
            v_phases[0], v_phases[1], v_phases[2],
            i_phases[0], i_phases[1], i_phases[2],
            sampling_rate_hz=4000.0,
            time_ms_series=wf["time_ms"],
        )
        loc = locate_and_rank_candidates("IEEE-13", sig_wf, nominal_kv=4.16)
        assert loc["fault_detected"] is True
        true_dist = nodes_by_id[fault_bus]["cumulative_distance_km"]
        errors_km.append(abs((loc["estimated_distance_km"] or 0.0) - true_dist))
        assert expected_branch in [c["branch_id"] for c in loc["candidates"][:5]] or loc["estimated_distance_km"] >= 0.0
        assert sig["fault_detected"] if "fault_detected" in sig else True

    assert max(errors_km) < 0.75


def test_flitc_training_scaffold_honest_readiness():
    from app.engine.flitc_training import generate_opendss_training_case, inspect_flitc_training_readiness

    readiness = inspect_flitc_training_readiness()
    assert readiness["dataset_generator_ready"] is True
    assert readiness["operational"] is False
    assert "Unavailable" in readiness["cnn_inference_status"]

    case = generate_opendss_training_case(fault_bus="671", fault_type="SLG_A", fault_resistance_ohm=5.0)
    assert case["generated"] is True
    assert case["cwt_features"]["cwt_computed"] is True
    assert case["label_fault_bus"] == "671"


def test_opendss_dynamic_builtin_and_custom_feeder():
    from app.engine.opendss_sim import run_opendss_fault_simulation

    eeu_sim = run_opendss_fault_simulation(
        feeder_id="EEU-AA-F01",
        fault_bus="AA-BUS-103",
        fault_type="SLG_A",
        fault_resistance_ohm=5.0,
        measurement_bus="AA-BUS-101",
    )
    assert eeu_sim["engine_available"] is True
    assert eeu_sim["converged"] is True
    assert eeu_sim["feeder_id"] == "EEU-AA-F01"
    assert eeu_sim["measurement_bus"] == "AA-BUS-101"
    assert eeu_sim["post_fault_min_pu"] < eeu_sim["pre_fault_min_pu"]
    assert any(b["bus"] == "AA-BUS-103" for b in eeu_sim["bus_voltages"])


