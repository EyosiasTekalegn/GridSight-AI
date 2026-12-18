import csv
import io
import json
import re
import xml.etree.ElementTree as ET
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

_HEADER_ALIASES: Dict[str, Tuple[str, ...]] = {
    "va": ("va", "va_v", "v_a", "van", "voltage_a", "phase_a_voltage", "v_phase_a", "va_rms", "ua", "v_1", "v1"),
    "vb": ("vb", "vb_v", "v_b", "vbn", "voltage_b", "phase_b_voltage", "v_phase_b", "vb_rms", "ub", "v_2", "v2"),
    "vc": ("vc", "vc_v", "v_c", "vcn", "voltage_c", "phase_c_voltage", "v_phase_c", "vc_rms", "uc", "v_3", "v3"),
    "ia": ("ia", "ia_a", "i_a", "ian", "current_a", "phase_a_current", "i_phase_a", "ia_rms", "i_1", "i1"),
    "ib": ("ib", "ib_a", "i_b", "ibn", "current_b", "phase_b_current", "i_phase_b", "ib_rms", "i_2", "i2"),
    "ic": ("ic", "ic_a", "i_c", "icn", "current_c", "phase_c_current", "i_phase_c", "ic_rms", "i_3", "i3"),
    "time_ms": ("time_ms", "t_ms", "time", "t", "timestamp", "time_s", "time_sec", "sec", "ms", "time_us"),
}


def _normalize_col_name(raw: Any) -> str:
    text = str(raw).strip().lower()
    # Strip trailing parenthetical or bracketed unit hints like "Va (V)" or "Ia[A]"
    text = re.sub(r"[\(\[].*?[\)\]]", "", text).strip()
    text = re.sub(r"[^a-z0-9]+", "_", text).strip("_")
    return text


def _map_columns(df: pd.DataFrame) -> Tuple[pd.DataFrame, Optional[str]]:
    raw_cols = [str(c) for c in df.columns]
    norm_cols = [_normalize_col_name(c) for c in raw_cols]
    rename_map: Dict[Any, str] = {}
    matched_targets = set()
    time_source_unit = "ms"

    for orig, norm in zip(df.columns, norm_cols):
        for target, aliases in _HEADER_ALIASES.items():
            if target in matched_targets:
                continue
            if norm in aliases:
                rename_map[orig] = target
                matched_targets.add(target)
                if target == "time_ms":
                    if norm in ("time_s", "time_sec", "sec"):
                        time_source_unit = "s"
                    elif norm == "time_us":
                        time_source_unit = "us"
                break

    mapped = df.rename(columns=rename_map)
    required = {"va", "vb", "vc", "ia", "ib", "ic"}
    if required.issubset(set(mapped.columns)):
        return mapped, time_source_unit
    return mapped, None


def _try_headerless_numeric(df: pd.DataFrame) -> Optional[pd.DataFrame]:
    # Re-evaluate headerless numeric tables (6 cols: Va..Ic; 7 cols: t,Va..Ic; >=8 cols: COMTRADE idx,t_us,Va..Ic)
    if df.empty or df.shape[1] < 6:
        return None
    numeric_df = df.apply(lambda col: pd.to_numeric(col, errors="coerce"))
    # Keep rows where at least 6 columns are numeric
    valid_rows = numeric_df.dropna(thresh=6)
    if valid_rows.empty:
        return None

    ncols = valid_rows.shape[1]
    if ncols == 6:
        out = valid_rows.iloc[:, :6].copy()
        out.columns = ["va", "vb", "vc", "ia", "ib", "ic"]
        return out
    if ncols == 7:
        out = valid_rows.iloc[:, :7].copy()
        out.columns = ["time_ms", "va", "vb", "vc", "ia", "ib", "ic"]
        return out
    # 8+ columns (e.g. IEEE C37.111 COMTRADE ASCII: sample_idx, time_us, Va, Vb, Vc, Ia, Ib, Ic, ...)
    out = valid_rows.iloc[:, [1, 2, 3, 4, 5, 6, 7]].copy()
    out.columns = ["time_ms", "va", "vb", "vc", "ia", "ib", "ic"]
    out["time_ms"] = out["time_ms"] / 1000.0
    return out


def _detect_delimiter(sample_lines: List[str]) -> Optional[str]:
    joined = "\n".join(sample_lines[:20])
    for cand in (",", ";", "\t", "|"):
        if cand in joined:
            try:
                dialect = csv.Sniffer().sniff(joined, delimiters=",;\t|")
                return dialect.delimiter
            except Exception:
                return cand
    return None


def _parse_delimited_text(text: str) -> pd.DataFrame:
    lines = [
        ln
        for ln in text.splitlines()
        if ln.strip() and not ln.lstrip().startswith(("#", "//", "%", "/*"))
    ]
    if not lines:
        raise ValueError("The uploaded text file contains no readable rows.")

    # Skip descriptive header lines until a line with >= 5 delimited/numeric fields appears
    delim = _detect_delimiter(lines)
    start_idx = 0
    for idx, ln in enumerate(lines[:30]):
        fields = ln.split(delim) if delim else ln.split()
        if len(fields) >= 6:
            start_idx = idx
            break
    payload = "\n".join(lines[start_idx:])

    if delim:
        df = pd.read_csv(io.StringIO(payload), sep=delim, engine="python")
    else:
        df = pd.read_csv(io.StringIO(payload), sep=r"\s+", engine="python")

    mapped, unit = _map_columns(df)
    if unit is not None:
        if unit == "s" and "time_ms" in mapped.columns:
            mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") * 1000.0
        elif unit == "us" and "time_ms" in mapped.columns:
            mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") / 1000.0
        return mapped

    # If the first row was actually numeric data, re-read with header=None
    df_no_header = (
        pd.read_csv(io.StringIO(payload), sep=delim, header=None, engine="python")
        if delim
        else pd.read_csv(io.StringIO(payload), sep=r"\s+", header=None, engine="python")
    )
    headerless = _try_headerless_numeric(df_no_header)
    if headerless is not None:
        return headerless
    return mapped


def _parse_json_records(text: str) -> pd.DataFrame:
    stripped = text.strip()
    if not stripped:
        raise ValueError("The JSON file is empty.")

    # Support NDJSON / JSON Lines
    try:
        obj = json.loads(stripped)
    except json.JSONDecodeError:
        rows = [json.loads(line) for line in stripped.splitlines() if line.strip()]
        if not rows:
            raise
        obj = rows

    if isinstance(obj, dict):
        # Check column-oriented arrays: {"va": [...], "vb": [...], ...}
        list_vals = {k: v for k, v in obj.items() if isinstance(v, list)}
        if len(list_vals) >= 6 and all(
            len(v) > 0 and not isinstance(v[0], dict) for v in list_vals.values()
        ):
            min_len = min(len(v) for v in list_vals.values())
            df = pd.DataFrame({k: v[:min_len] for k, v in list_vals.items()})
            mapped, unit = _map_columns(df)
            if unit == "s" and "time_ms" in mapped.columns:
                mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") * 1000.0
            elif unit == "us" and "time_ms" in mapped.columns:
                mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") / 1000.0
            return mapped

        for key in ("samples", "data", "measurements", "rows", "records", "waveform"):
            if isinstance(obj.get(key), list):
                obj = obj[key]
                break
        else:
            # Single measurement snapshot dict
            obj = [obj]

    if not isinstance(obj, list) or not obj:
        raise ValueError("JSON file must contain measurement records or arrays.")

    if isinstance(obj[0], list):
        df_raw = pd.DataFrame(obj)
        headerless = _try_headerless_numeric(df_raw)
        if headerless is not None:
            return headerless
        return df_raw

    df = pd.DataFrame(obj)
    mapped, unit = _map_columns(df)
    if unit == "s" and "time_ms" in mapped.columns:
        mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") * 1000.0
    elif unit == "us" and "time_ms" in mapped.columns:
        mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") / 1000.0
    return mapped


def _parse_xml_records(text: str) -> pd.DataFrame:
    upper = text[:4096].upper()
    if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
        raise ValueError("XML DTD/ENTITY declarations are not permitted.")

    root = ET.fromstring(text)
    rows: List[Dict[str, Any]] = []
    for elem in root.iter():
        if elem is root:
            continue
        record: Dict[str, Any] = dict(elem.attrib)
        for child in elem:
            if len(child) == 0 and child.text is not None:
                record[child.tag] = child.text.strip()
        if len(record) >= 6:
            rows.append(record)

    if not rows:
        raise ValueError("No measurement elements with 6 phase channels were found in this XML file.")

    df = pd.DataFrame(rows)
    mapped, unit = _map_columns(df)
    if unit == "s" and "time_ms" in mapped.columns:
        mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") * 1000.0
    elif unit == "us" and "time_ms" in mapped.columns:
        mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") / 1000.0
    return mapped


def parse_measurement_upload(
    filename: str,
    contents: bytes,
    sampling_rate_hz: float = 10000.0,
) -> Tuple[pd.DataFrame, str]:
    """
    Parse any supported electrical measurement file (CSV, TSV, TXT, DAT, Excel, JSON/NDJSON, XML,
    or headerless numeric tables / COMTRADE ASCII) into a standardized DataFrame with columns:
    time_ms, va, vb, vc, ia, ib, ic.
    """
    lower = filename.lower()
    detected_type = "DATA"

    if lower.endswith((".xlsx", ".xls", ".xlsm", ".ods")):
        detected_type = "Excel"
        xl = pd.ExcelFile(io.BytesIO(contents))
        chosen_df: Optional[pd.DataFrame] = None
        for sheet in xl.sheet_names:
            candidate = xl.parse(sheet)
            mapped, unit = _map_columns(candidate)
            if unit is not None:
                if unit == "s" and "time_ms" in mapped.columns:
                    mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") * 1000.0
                elif unit == "us" and "time_ms" in mapped.columns:
                    mapped["time_ms"] = pd.to_numeric(mapped["time_ms"], errors="coerce") / 1000.0
                chosen_df = mapped
                break
            headerless = _try_headerless_numeric(xl.parse(sheet, header=None))
            if headerless is not None:
                chosen_df = headerless
                break
        if chosen_df is None:
            chosen_df = xl.parse(xl.sheet_names[0])
            chosen_df, _ = _map_columns(chosen_df)
        df = chosen_df
    else:
        try:
            text = contents.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = contents.decode("latin-1")

        stripped = text.lstrip()
        if lower.endswith((".json", ".jsonl", ".ndjson")) or stripped.startswith(("{", "[")):
            detected_type = "JSON"
            df = _parse_json_records(text)
        elif lower.endswith(".xml") or stripped.startswith("<"):
            detected_type = "XML"
            df = _parse_xml_records(text)
        else:
            if lower.endswith(".csv"):
                detected_type = "CSV"
            elif lower.endswith(".tsv"):
                detected_type = "TSV"
            elif lower.endswith(".dat"):
                detected_type = "DAT"
            elif lower.endswith(".txt"):
                detected_type = "TXT"
            else:
                ext = filename.rsplit(".", 1)[-1].upper() if "." in filename else "TEXT"
                detected_type = ext[:10]
            df = _parse_delimited_text(text)

    required_cols = {"va", "vb", "vc", "ia", "ib", "ic"}
    missing = required_cols - set(df.columns)
    if missing:
        raise ValueError(
            "Could not locate all 6 required phase channels (Va, Vb, Vc, Ia, Ib, Ic) in this file. "
            "Include labeled headers or 6/7/8 numeric phase columns."
        )

    if df.empty:
        raise ValueError("This measurement file has no data rows.")

    for col in required_cols:
        df[col] = pd.to_numeric(df[col], errors="coerce")
        df[col] = df[col].replace([np.inf, -np.inf], np.nan)
    df = df.dropna(subset=list(required_cols)).reset_index(drop=True)

    if df.empty:
        raise ValueError("No valid numeric measurements were found for Va, Vb, Vc, Ia, Ib, Ic.")

    step_ms = 1000.0 / max(sampling_rate_hz, 1.0)
    if "time_ms" not in df.columns:
        df["time_ms"] = [idx * step_ms for idx in range(len(df))]
    else:
        df["time_ms"] = pd.to_numeric(df["time_ms"], errors="coerce")
        fallback_t = pd.Series([idx * step_ms for idx in range(len(df))], index=df.index)
        df["time_ms"] = df["time_ms"].fillna(fallback_t)

    return df, detected_type
