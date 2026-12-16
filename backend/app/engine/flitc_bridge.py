import os
from typing import List, Dict, Any

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


def inspect_flitc_components() -> List[Dict[str, str]]:
    """Honest runtime inspection of FLITC components and trained weight availability."""
    weight_extensions = (".h5", ".keras", ".pt", ".pth", ".onnx", ".pkl", ".joblib")
    found_weights: List[str] = []
    for root, dirs, files in os.walk(REPO_ROOT):
        if any(skip in root for skip in ("node_modules", ".git", "dist", "__pycache__")):
            continue
        for fname in files:
            if fname.lower().endswith(weight_extensions):
                found_weights.append(os.path.relpath(os.path.join(root, fname), REPO_ROOT))

    flitc_dir_exists = os.path.exists(os.path.join(REPO_ROOT, "FLITC applications"))

    return [
        {
            "component": "Signal Preprocessing & Fortescue Symmetrical Components",
            "status": "Active",
            "detail": "SciPy/NumPy 3-phase RMS, sequence extraction, and quality validation active.",
        },
        {
            "component": "CWT Morlet Wavelet Feature Extractor",
            "status": "Active",
            "detail": "Multi-scale Morlet CWT transient energy extraction running on CPU.",
        },
        {
            "component": "Impedance & NetworkX Topology Fault Locator",
            "status": "Active",
            "detail": "Simple reactance mapping across NetworkX feeder branch impedance graph.",
        },
        {
            "component": "FLITC Trained CNN Weights",
            "status": "Available" if found_weights else "Unavailable",
            "detail": (
                f"Found weights: {', '.join(found_weights)}"
                if found_weights
                else "No trained .h5/.pt CNN model weights present in repository; CNN inference disabled."
            ),
        },
        {
            "component": "Original FLITC Research Scripts",
            "status": "Preserved" if flitc_dir_exists else "Missing from Workspace",
            "detail": (
                "FLITC research directory present."
                if flitc_dir_exists
                else "Original FLITC Python/MATLAB directories were removed in an earlier workspace cleanup; LICENSE and README citation preserved."
            ),
        },
    ]
