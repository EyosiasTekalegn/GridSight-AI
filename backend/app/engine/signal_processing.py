import math
from typing import Any, Dict, List, Optional, Tuple
import numpy as np


def _complex_morlet_wavelet(length: int, scale: float, omega0: float = 6.0) -> np.ndarray:
    t = np.arange(-length // 2, length // 2 + 1) / scale
    norm = (np.pi ** -0.25) / np.sqrt(scale)
    return norm * np.exp(1j * omega0 * t) * np.exp(-0.5 * (t ** 2))


def compute_cwt_energy(signal: np.ndarray, sampling_rate_hz: float) -> Dict[str, Any]:
    """Compute multi-scale Continuous Wavelet Transform (Morlet) transient energy profile."""
    arr = np.asarray(signal, dtype=float)
    if arr.size < 4:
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


def _detect_fundamental_hz(arr: np.ndarray, time_sec: np.ndarray) -> float:
    """Choose 50 Hz or 60 Hz fundamental depending on best least-squares sinusoidal fit."""
    if arr.size < 8 or np.allclose(arr, arr[0]):
        return 50.0
    best_f = 50.0
    best_r2 = -1.0
    centered = arr - np.mean(arr)
    denom = float(np.sum(centered ** 2)) or 1e-12
    for candidate_f in (50.0, 60.0):
        w = 2.0 * np.pi * candidate_f
        design = np.column_stack([np.sin(w * time_sec), np.cos(w * time_sec), np.ones_like(time_sec)])
        coeffs, _, _, _ = np.linalg.lstsq(design, arr, rcond=None)
        pred = design @ coeffs
        rss = float(np.sum((arr - pred) ** 2))
        r2 = 1.0 - (rss / denom)
        if r2 > best_r2:
            best_r2 = r2
            best_f = candidate_f
    return best_f


def extract_fundamental_phasor(
    signal: np.ndarray,
    time_sec: np.ndarray,
    fundamental_hz: float = 50.0,
) -> Tuple[complex, float, float]:
    """
    Least-squares harmonic phasor extraction from time-series waveform samples.
    For x(t) = V_pk * sin(2*pi*f0*t + phi), returns RMS complex phasor (V_rms * exp(j*phi)),
    RMS magnitude, and phase angle in degrees [-180, 180].
    """
    arr = np.asarray(signal, dtype=float)
    w = 2.0 * np.pi * fundamental_hz
    design = np.column_stack([np.sin(w * time_sec), np.cos(w * time_sec), np.ones_like(time_sec)])
    coeffs, _, _, _ = np.linalg.lstsq(design, arr, rcond=None)
    b_sin, a_cos, _dc = float(coeffs[0]), float(coeffs[1]), float(coeffs[2])
    phasor_rms = complex(b_sin, a_cos) / math.sqrt(2.0)
    mag_rms = float(abs(phasor_rms))
    angle_deg = float(math.degrees(math.atan2(phasor_rms.imag, phasor_rms.real)))
    return phasor_rms, mag_rms, angle_deg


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


def compute_symmetrical_phasors(va: complex, vb: complex, vc: complex) -> Tuple[complex, complex, complex]:
    a = np.exp(1j * 2.0 * np.pi / 3.0)
    a2 = a * a
    return complex((va + vb + vc) / 3.0), complex((va + a * vb + a2 * vc) / 3.0), complex((va + a2 * vb + a * vc) / 3.0)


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
    time_ms_series: Optional[List[float]] = None,
) -> Dict[str, Any]:
    has_timeseries = bool(va_series and len(va_series) >= 8 and ia_series and len(ia_series) >= 8)

    if has_timeseries:
        n = min(
            len(va_series or []),
            len(vb_series or va_series or []),
            len(vc_series or va_series or []),
            len(ia_series or []),
            len(ib_series or ia_series or []),
            len(ic_series or ia_series or []),
        )
        va_arr = np.asarray((va_series or [])[:n], dtype=float)
        vb_arr = np.asarray((vb_series or va_series or [])[:n], dtype=float)
        vc_arr = np.asarray((vc_series or va_series or [])[:n], dtype=float)
        ia_arr = np.asarray((ia_series or [])[:n], dtype=float)
        ib_arr = np.asarray((ib_series or ia_series or [])[:n], dtype=float)
        ic_arr = np.asarray((ic_series or ia_series or [])[:n], dtype=float)

        if time_ms_series and len(time_ms_series) >= n:
            t_ms = np.asarray(time_ms_series[:n], dtype=float)
            if np.max(np.diff(t_ms)) > 0:
                time_sec = (t_ms - t_ms[0]) / 1000.0
            else:
                time_sec = np.arange(n, dtype=float) / max(sampling_rate_hz, 1.0)
        else:
            time_sec = np.arange(n, dtype=float) / max(sampling_rate_hz, 1.0)

        fundamental_hz = _detect_fundamental_hz(va_arr, time_sec)
        va_c, va_f_rms, va_deg = extract_fundamental_phasor(va_arr, time_sec, fundamental_hz)
        vb_c, vb_f_rms, vb_deg = extract_fundamental_phasor(vb_arr, time_sec, fundamental_hz)
        vc_c, vc_f_rms, vc_deg = extract_fundamental_phasor(vc_arr, time_sec, fundamental_hz)
        ia_c, ia_f_rms, ia_deg = extract_fundamental_phasor(ia_arr, time_sec, fundamental_hz)
        ib_c, ib_f_rms, ib_deg = extract_fundamental_phasor(ib_arr, time_sec, fundamental_hz)
        ic_c, ic_f_rms, ic_deg = extract_fundamental_phasor(ic_arr, time_sec, fundamental_hz)

        # True RMS captures full waveform energy including harmonics/DC offset
        v_rms = [float(np.sqrt(np.mean(x ** 2))) for x in (va_arr, vb_arr, vc_arr)]
        i_rms = [float(np.sqrt(np.mean(x ** 2))) for x in (ia_arr, ib_arr, ic_arr)]
        sample_count = int(n)
        cwt_v = compute_cwt_energy(va_arr, sampling_rate_hz)
        cwt_i = compute_cwt_energy(ia_arr, sampling_rate_hz)
        phase_angles_measured = True
        phase_angles_deg = {
            "va_deg": round(va_deg, 2),
            "vb_deg": round(vb_deg, 2),
            "vc_deg": round(vc_deg, 2),
            "ia_deg": round(ia_deg, 2),
            "ib_deg": round(ib_deg, 2),
            "ic_deg": round(ic_deg, 2),
        }
        seq_note = (
            f"Computed from measured fundamental ({fundamental_hz:.0f} Hz) waveform phasors and phase angles."
        )
    else:
        v_rms = [abs(float(va_snap)), abs(float(vb_snap)), abs(float(vc_snap))]
        i_rms = [abs(float(ia_snap)), abs(float(ib_snap)), abs(float(ic_snap))]
        sample_count = len(va_series) if va_series else 1
        cwt_v = compute_cwt_energy(np.asarray(va_series or [va_snap], dtype=float), sampling_rate_hz)
        cwt_i = compute_cwt_energy(np.asarray(ia_series or [ia_snap], dtype=float), sampling_rate_hz)

        # Magnitude-only snapshot: phase angles are NOT measured; explicitly mark balanced screening assumption
        va_c = v_rms[0] * np.exp(1j * 0.0)
        vb_c = v_rms[1] * np.exp(-1j * 2.0 * np.pi / 3.0)
        vc_c = v_rms[2] * np.exp(1j * 2.0 * np.pi / 3.0)

        ia_c = i_rms[0] * np.exp(-1j * 0.35)
        ib_c = i_rms[1] * np.exp(-1j * (2.0 * np.pi / 3.0 + 0.35))
        ic_c = i_rms[2] * np.exp(1j * (2.0 * np.pi / 3.0 - 0.35))

        fundamental_hz = None
        phase_angles_measured = False
        phase_angles_deg = None
        seq_note = (
            "Input is a magnitude-only snapshot (<8 samples); phase angles were NOT measured and balanced "
            "0 deg / -120 deg / +120 deg reference angles were assumed for sequence magnitude screening."
        )

    v_seq = compute_symmetrical_components(va_c, vb_c, vc_c)
    i_seq = compute_symmetrical_components(ia_c, ib_c, ic_c)
    v_seq_phasors = compute_symmetrical_phasors(va_c, vb_c, vc_c)
    i_seq_phasors = compute_symmetrical_phasors(ia_c, ib_c, ic_c)

    nan_check = not any(math.isnan(x) or math.isinf(x) for x in v_rms + i_rms)
    completeness = 100.0 if nan_check else 0.0

    return {
        "has_timeseries": has_timeseries,
        "sample_count": sample_count,
        "sampling_rate_hz": sampling_rate_hz,
        "fundamental_hz": fundamental_hz,
        "phase_angles_measured": phase_angles_measured,
        "phase_angles_deg": phase_angles_deg,
        "symmetrical_components_note": seq_note,
        "v_rms": [round(v, 3) for v in v_rms],
        "i_rms": [round(i, 3) for i in i_rms],
        "v_phasors": (va_c, vb_c, vc_c),
        "i_phasors": (ia_c, ib_c, ic_c),
        "v_seq_phasors": v_seq_phasors,
        "i_seq_phasors": i_seq_phasors,
        "voltage_sequence": v_seq,
        "current_sequence": i_seq,
        "cwt_voltage": cwt_v,
        "cwt_current": cwt_i,
        "measurement_quality": {
            "valid": nan_check,
            "completeness_pct": completeness,
            "phase_angles_measured": phase_angles_measured,
            "input_mode": "Time-Series Waveform" if has_timeseries else "Phasor/Magnitude Snapshot",
        },
    }
