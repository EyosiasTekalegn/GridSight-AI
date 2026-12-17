import os
from functools import lru_cache
from typing import Any, Dict, List, Optional

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))

EXPECTED_ORIGINAL_FLITC_ARTIFACTS = [
    "Dataset_Creation/ (original OpenDSS IEEE-13 fault sweep data generator scripts)",
    "Hyperparameter_Tuning/ (original Bayesian optimization CNN hyperparameter scripts)",
    "Original FLITC CNN training/inference scripts (Keras/PyTorch architecture)",
    "Trained FLITC CNN model weights (.h5, .keras, .pt, .pth, .onnx, or .pkl)",
]

RESEARCH_CITATION = (
    "V. Rizeakos, A. Bachoumis, N. Andriopoulos, M. Birbas, A. Birbas, "
    "'Deep learning-based application for fault location identification and type classification in active distribution grids', "
    "Applied Energy, Volume 338, 2023, 120932."
)


@lru_cache(maxsize=1)
def inspect_flitc_assets() -> Dict[str, Any]:
    """Inspect workspace for original FLITC research artifacts without fabricating missing files."""
    weight_extensions = (".h5", ".keras", ".pt", ".pth", ".onnx", ".pkl", ".joblib")
    skip_dirs = {
        "node_modules",
        ".git",
        "dist",
        "__pycache__",
        ".venv",
        "venv",
        "env",
        "site-packages",
        ".aistudio",
    }

    found_weights: List[str] = []
    found_dataset_scripts: List[str] = []
    found_tuning_scripts: List[str] = []
    found_cnn_scripts: List[str] = []

    for root, dirs, files in os.walk(REPO_ROOT):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        rel_root = os.path.relpath(root, REPO_ROOT)
        for fname in files:
            lower = fname.lower()
            rel_path = os.path.relpath(os.path.join(root, fname), REPO_ROOT)
            if lower.endswith(weight_extensions):
                found_weights.append(rel_path)
            if lower.endswith(".py"):
                if "dataset" in rel_root.lower() or "dataset" in lower:
                    found_dataset_scripts.append(rel_path)
                if "hyperparam" in rel_root.lower() or "bayes" in lower:
                    found_tuning_scripts.append(rel_path)
                if "cnn" in lower or "flitc_model" in lower:
                    found_cnn_scripts.append(rel_path)

    license_path = os.path.join(REPO_ROOT, "LICENSE")
    license_preserved = os.path.exists(license_path)
    missing_artifacts: List[str] = []
    if not found_dataset_scripts:
        missing_artifacts.append(EXPECTED_ORIGINAL_FLITC_ARTIFACTS[0])
    if not found_tuning_scripts:
        missing_artifacts.append(EXPECTED_ORIGINAL_FLITC_ARTIFACTS[1])
    if not found_cnn_scripts:
        missing_artifacts.append(EXPECTED_ORIGINAL_FLITC_ARTIFACTS[2])
    if not found_weights:
        missing_artifacts.append(EXPECTED_ORIGINAL_FLITC_ARTIFACTS[3])

    return {
        "mit_license_preserved": license_preserved,
        "citation": RESEARCH_CITATION,
        "found_weights": sorted(found_weights),
        "found_dataset_scripts": sorted(found_dataset_scripts),
        "found_tuning_scripts": sorted(found_tuning_scripts),
        "found_cnn_scripts": sorted(found_cnn_scripts),
        "cnn_weights_available": len(found_weights) > 0,
        "missing_original_artifacts": missing_artifacts,
    }


def compute_dmd_features(
    va: Optional[List[float]],
    vb: Optional[List[float]],
    vc: Optional[List[float]],
    ia: Optional[List[float]],
    ib: Optional[List[float]],
    ic: Optional[List[float]],
    sampling_rate_hz: float,
) -> Dict[str, Any]:
    """
    Dynamic Mode Decomposition (SVD-based Exact DMD) on multi-channel 3-phase measurements
    as used in FLITC pre-processing when time-series waveforms are available.
    """
    if not (va and vb and vc and ia and ib and ic) or min(len(va), len(ia)) < 8:
        return {
            "dmd_computed": False,
            "reason": "At least 8 time-series samples per phase are required for DMD decomposition.",
            "dominant_mode_freq_hz": None,
            "dominant_growth_rate": None,
            "modal_energy_ratio": None,
        }

    n = min(len(va), len(vb), len(vc), len(ia), len(ib), len(ic))
    data = np.vstack([
        np.asarray(va[:n], dtype=float),
        np.asarray(vb[:n], dtype=float),
        np.asarray(vc[:n], dtype=float),
        np.asarray(ia[:n], dtype=float),
        np.asarray(ib[:n], dtype=float),
        np.asarray(ic[:n], dtype=float),
    ])

    # Normalize channel scale so voltages (V) and currents (A) contribute comparably
    scales = np.maximum(np.std(data, axis=1, keepdims=True), 1e-6)
    norm_data = data / scales

    x1 = norm_data[:, :-1]
    x2 = norm_data[:, 1:]

    if np.allclose(x1, 0.0):
        return {
            "dmd_computed": False,
            "reason": "Zero-variance signal cannot produce oscillatory DMD modes.",
            "dominant_mode_freq_hz": None,
            "dominant_growth_rate": None,
            "modal_energy_ratio": None,
        }

    try:
        u, s, vt = np.linalg.svd(x1, full_matrices=False)
        rank = int(np.sum(s > 1e-8 * (s[0] if len(s) else 1.0)))
        if rank == 0:
            rank = 1
        u_r = u[:, :rank]
        s_r = s[:rank]
        v_r = vt[:rank, :].conj().T

        a_tilde = u_r.T @ x2 @ v_r @ np.diag(1.0 / s_r)
        eigvals, _ = np.linalg.eig(a_tilde)

        dt = 1.0 / max(sampling_rate_hz, 1.0)
        # Filter positive/non-zero frequency modes
        omega = np.log(eigvals + 0j) / dt
        freqs_hz = np.abs(np.imag(omega)) / (2.0 * np.pi)
        growth_rates = np.real(omega)

        # Pick strongest non-trivial oscillatory mode near AC / transient band
        non_dc = np.where(freqs_hz > 1.0)[0]
        dom_idx = int(non_dc[0]) if len(non_dc) > 0 else 0
        energy_ratio = float(np.sum(s_r[:2] ** 2) / max(np.sum(s ** 2), 1e-12))

        return {
            "dmd_computed": True,
            "svd_rank": rank,
            "dominant_mode_freq_hz": round(float(freqs_hz[dom_idx]), 2),
            "dominant_growth_rate": round(float(growth_rates[dom_idx]), 4),
            "modal_energy_ratio": round(energy_ratio, 4),
        }
    except Exception as exc:
        return {
            "dmd_computed": False,
            "reason": f"DMD numerical decomposition skipped: {exc}",
            "dominant_mode_freq_hz": None,
            "dominant_growth_rate": None,
            "modal_energy_ratio": None,
        }


def run_flitc_adapter(
    va: Optional[List[float]],
    vb: Optional[List[float]],
    vc: Optional[List[float]],
    ia: Optional[List[float]],
    ib: Optional[List[float]],
    ic: Optional[List[float]],
    sampling_rate_hz: float,
    cwt_voltage: Dict[str, Any],
    cwt_current: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Honest adapter connecting GridSight's analysis pipeline to available FLITC research components.
    Runs real Morlet CWT and Exact DMD modal feature extraction; never fabricates CNN weights or accuracy.
    """
    assets = inspect_flitc_assets()
    dmd = compute_dmd_features(va, vb, vc, ia, ib, ic, sampling_rate_hz)

    return {
        "adapter_version": "1.1.0",
        "mit_license_preserved": assets["mit_license_preserved"],
        "citation": assets["citation"],
        "signal_preprocessing": {
            "cwt_voltage_computed": bool(cwt_voltage.get("cwt_computed")),
            "cwt_current_computed": bool(cwt_current.get("cwt_computed")),
            "dmd": dmd,
        },
        "cnn_inference": {
            "available": False,
            "weights_found": assets["found_weights"],
            "status": (
                "CNN inference inactive — original trained FLITC CNN weights and architecture script were not present in the imported repository."
                if not assets["cnn_weights_available"]
                else "Weights detected on disk; attach matching FLITC CNN inference wrapper to enable scoring."
            ),
            "missing_original_artifacts": assets["missing_original_artifacts"],
        },
    }


def inspect_flitc_components() -> List[Dict[str, str]]:
    """Runtime inspection of FLITC and analytical modules with strict honesty on asset availability."""
    assets = inspect_flitc_assets()

    return [
        {
            "component": "Three-Phase Phasor, Angle & Symmetrical Component Analyzer",
            "status": "Active",
            "detail": "True least-squares DFT phasor extraction (time-series) and Fortescue V0/V1/V2, I0/I1/I2 active.",
        },
        {
            "component": "FLITC Wavelet (Morlet CWT) & DMD Feature Adapter",
            "status": "Active",
            "detail": "Multi-scale Morlet CWT transient energy and NumPy SVD Exact DMD decomposition active.",
        },
        {
            "component": "FLITC CNN Trained Weights & Bayesian Tuner",
            "status": "Active" if assets["cnn_weights_available"] else "Unavailable",
            "detail": (
                f"Detected model files: {', '.join(assets['found_weights'])}"
                if assets["cnn_weights_available"]
                else "Original FLITC CNN trained weights, Dataset_Creation, and Hyperparameter_Tuning scripts are not present in this repository."
            ),
        },
        {
            "component": "Impedance & Topology Fault Locator",
            "status": "Active",
            "detail": "Linear apparent fault-loop impedance mapping without modulo wrapping across feeder branches.",
        },
    ]
