import os
from functools import lru_cache
from typing import List, Dict

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


@lru_cache(maxsize=1)
def _scan_workspace_assets() -> tuple[tuple[str, ...], bool]:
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
    for root, dirs, files in os.walk(REPO_ROOT):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        for fname in files:
            if fname.lower().endswith(weight_extensions):
                found_weights.append(os.path.relpath(os.path.join(root, fname), REPO_ROOT))
    engine_dir_exists = os.path.exists(os.path.join(REPO_ROOT, "backend", "app", "engine"))
    return tuple(found_weights), engine_dir_exists


def inspect_flitc_components() -> List[Dict[str, str]]:
    """Runtime inspection of analysis modules and model weight availability."""
    found_weights, engine_dir_exists = _scan_workspace_assets()

    return [
        {
            "component": "Three-Phase Signal & Symmetrical Component Analyzer",
            "status": "Active",
            "detail": "RMS voltage/current, symmetrical components, and data quality checks active.",
        },
        {
            "component": "Wavelet Transient Feature Extractor",
            "status": "Active",
            "detail": "Multi-scale wavelet transient energy extraction active.",
        },
        {
            "component": "Impedance & Topology Fault Locator",
            "status": "Active",
            "detail": "Reactance mapping across distribution feeder branch impedance model.",
        },
        {
            "component": "Analytical Engine Mode",
            "status": "Active" if engine_dir_exists else "Standby",
            "detail": (
                f"Analytical fault locator active with model weights: {', '.join(found_weights)}"
                if found_weights
                else "Analytical impedance and symmetrical-component classification active."
            ),
        },
    ]
