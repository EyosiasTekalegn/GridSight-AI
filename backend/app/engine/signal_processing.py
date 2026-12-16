import numpy as np
from typing import Dict, Any, List, Optional


def _complex_morlet_wavelet(length: int, scale: float, omega0: float = 6.0) -> np.ndarray:
    t = np.arange(-length // 2, length // 2 + 1) / scale
    norm = (np.pi ** -0.25) / np.sqrt(scale)
    return norm * np.exp(1j * omega0 * t) * np.exp(-0.5 * (t ** 2))


def compute_cwt_energy(signal: np.ndarray, sampling_rate_hz: float) -> Dict[str, Any]:
    """Compute multi-scale Continuous Wavelet Transform (Morlet) transient energy profile."""
    arr = np.asarray(signal, dtype=float)
    if arr.size < 4:
        # Insufficient samples for full CWT window; compute instantaneous energy indicator
        energy = float(np.sum(arr ** 2))
        return {
            "cwt_computed": False,
            "reason": "Single snapshot or <4 samples; time-series waveform required for full CWT scalogram.",
            "instantaneous_energy": round(energy, 4),
            "dominant_scale": None,
            "dominant_freq_hz": None,
            "high_freq_transient_ratio": 0.0,
        }

    scales = np.array([2.0, 4.0, 8.0, 16.0, 32.0])
    scale_energies: List[float] = []
    for s in scales:
        w_len = min(max(int(6 * s), 7), arr.size)
        wavelet = _complex_morlet_wavelet(w_len, s)
        coeffs = np.convolve(arr - np.mean(arr), np.conj(wavelet[::-1]), mode="same")
        scale_energies.append(float(np.sum(np.abs(coeffs) ** 2)))

    total_energy = sum(scale_energies) or 1e-12
    best_idx = int(np.argmax(scale_energies))
    best_scale = float(scales[best_idx])
    # Morlet center frequency approximation: f = (omega0 / (2*pi)) * fs / scale
    dom_freq = (6.0 / (2.0 * np.pi)) * sampling_rate_hz / best_scale
    hf_energy = sum(scale_energies[:2])

    return {
        "cwt_computed": True,
        "scales": scales.tolist(),
        "scale_energies": [round(e, 3) for e in scale_energies],
        "total_cwt_energy": round(total_energy, 3),
        "dominant_scale": best_scale,
        "dominant_freq_hz": round(dom_freq, 2),
        "high_freq_transient_ratio": round(hf_energy / total_energy, 4),
    }


def compute_symmetrical_components(va: complex, vb: complex, vc: complex) -> Dict[str, float]:
    """Fortescue transformation: zero (0), positive (1), and negative (2) sequence magnitudes."""
    a = np.exp(1j * 2.0 * np.pi / 3.0)
    a2 = a * a
    v0 = (va + vb + vc) / 3.0
    v1 = (va + a * vb + a2 * vc) / 3.0
    v2 = (va + a2 * vb + a * vc) / 3.0
    return {
        "zero_seq_mag": round(float(abs(v0)), 3),
        "pos_seq_mag": round(float(abs(v1)), 3),
        "neg_seq_mag": round(float(abs(v2)), 3),
    }


def process_measurements(
    va_series: Optional[List[float]],
    vb_series: Optional[List[float]],
    vc_series: Optional[List[float]],
    ia_series: Optional[List[float]],
    ib_series: Optional[List[float]],
    ic_series: Optional[List[float]],
    va_snap: float,
    vb_snap: float,
    vc_snap: float,
    ia_snap: float,
    ib_snap: float,
    ic_snap: float,
    sampling_rate_hz: float = 10000.0,
) -> Dict[str, Any]:
    has_timeseries = bool(va_series and len(va_series) >= 4 and ia_series and len(ia_series) >= 4)

    if has_timeseries:
        va_arr = np.asarray(va_series, dtype=float)
        vb_arr = np.asarray(vb_series or va_series, dtype=float)
        vc_arr = np.asarray(vc_series or va_series, dtype=float)
        ia_arr = np.asarray(ia_series, dtype=float)
        ib_arr = np.asarray(ib_series or ia_series, dtype=float)
        ic_arr = np.asarray(ic_series or ia_series, dtype=float)

        v_rms = [float(np.sqrt(np.mean(x ** 2))) for x in (va_arr, vb_arr, vc_arr)]
        i_rms = [float(np.sqrt(np.mean(x ** 2))) for x in (ia_arr, ib_arr, ic_arr)]
        sample_count = int(len(va_arr))
        cwt_v = compute_cwt_energy(va_arr, sampling_rate_hz)
        cwt_i = compute_cwt_energy(ia_arr, sampling_rate_hz)
    else:
        v_rms = [abs(float(va_snap)), abs(float(vb_snap)), abs(float(vc_snap))]
        i_rms = [abs(float(ia_snap)), abs(float(ib_snap)), abs(float(ic_snap))]
        sample_count = 1
        cwt_v = compute_cwt_energy(np.array([va_snap]), sampling_rate_hz)
        cwt_i = compute_cwt_energy(np.array([ia_snap]), sampling_rate_hz)

    # Construct balanced-angle phasor approximations from RMS/magnitudes for Fortescue screening
    va_c = v_rms[0] * np.exp(1j * 0.0)
    vb_c = v_rms[1] * np.exp(-1j * 2.0 * np.pi / 3.0)
    vc_c = v_rms[2] * np.exp(1j * 2.0 * np.pi / 3.0)

    ia_c = i_rms[0] * np.exp(-1j * 0.35)
    ib_c = i_rms[1] * np.exp(-1j * (2.0 * np.pi / 3.0 + 0.35))
    ic_c = i_rms[2] * np.exp(1j * (2.0 * np.pi / 3.0 - 0.35))

    v_seq = compute_symmetrical_components(va_c, vb_c, vc_c)
    i_seq = compute_symmetrical_components(ia_c, ib_c, ic_c)

    nan_check = not any(np.isnan(v_rms + i_rms))
    completeness = 100.0 if nan_check else 0.0

    return {
        "has_timeseries": has_timeseries,
        "sample_count": sample_count,
        "sampling_rate_hz": sampling_rate_hz,
        "v_rms": [round(v, 3) for v in v_rms],
        "i_rms": [round(i, 3) for i in i_rms],
        "voltage_sequence": v_seq,
        "current_sequence": i_seq,
        "cwt_voltage": cwt_v,
        "cwt_current": cwt_i,
        "measurement_quality": {
            "valid": nan_check,
            "completeness_pct": completeness,
            "input_mode": "Time-Series Waveform" if has_timeseries else "Phasor/Magnitude Snapshot",
        },
    }
