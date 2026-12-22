import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Download,
  FileSpreadsheet,
  Lock,
  MapPin,
  Play,
  RefreshCw,
  Upload,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  FaultAnalysisResult,
  FaultJobStatus,
  FeederSummary,
  FeederTopology,
  MeasurementSample,
  NetworkEdge,
  NetworkNode,
  OpenDSSSimulationResult,
  UserPermissions,
} from '../types/grid';
import { apiConfig, gridApi } from '../lib/api';
import { REFERENCE_TOPOLOGIES } from '../data/referenceFeeders';
import { downloadFaultEventsCsv, exportFaultReportPdf } from '../lib/exportUtils';
import { BUILT_IN_FEEDER_CODES } from '../lib/supabaseData';
import { computePreviewFaultAnalysis, computePreviewOpenDSS } from '../lib/previewSandbox';
import { SelectDropdown } from './SelectDropdown';

interface FaultAnalysisViewProps {
  feeders: FeederSummary[];
  selectedFeederId: string;
  onSelectFeeder: (id: string) => void;
  topology?: FeederTopology;
  topologyMap?: Record<string, FeederTopology>;
  backendConnected: boolean;
  isDemoPreview?: boolean;
  onBackendStatusChange?: (connected: boolean) => void;
  onOpenNetworkModel?: () => void;
  latestAnalysis: FaultAnalysisResult | null;
  permissions: UserPermissions;
  onAnalysisComplete: (
    result: FaultAnalysisResult,
    mode: 'manual' | 'upload',
    uploadedMeta?: { fileName: string; fileType: string; rowsCount: number }
  ) => void;
  onAuditLog: (module: string, action: string, details: string, targetId?: string) => void;
}

function synthesizeThreePhaseWaveform(
  va: number,
  vb: number,
  vc: number,
  ia: number,
  ib: number,
  ic: number
): MeasurementSample[] {
  return Array.from({ length: 16 }, (_, idx) => {
    const time_ms = Number((idx * 1.25).toFixed(2));
    const theta = 2 * Math.PI * 50 * (time_ms / 1000);
    return {
      time_ms,
      va: Number((Math.abs(va) * Math.SQRT2 * Math.sin(theta)).toFixed(2)),
      vb: Number((Math.abs(vb) * Math.SQRT2 * Math.sin(theta - (2 * Math.PI) / 3)).toFixed(2)),
      vc: Number((Math.abs(vc) * Math.SQRT2 * Math.sin(theta + (2 * Math.PI) / 3)).toFixed(2)),
      ia: Number((Math.abs(ia) * Math.SQRT2 * Math.sin(theta - 0.35)).toFixed(2)),
      ib: Number((Math.abs(ib) * Math.SQRT2 * Math.sin(theta - (2 * Math.PI) / 3 - 0.35)).toFixed(2)),
      ic: Number((Math.abs(ic) * Math.SQRT2 * Math.sin(theta + (2 * Math.PI) / 3 - 0.35)).toFixed(2)),
    };
  });
}

export const FaultAnalysisView: React.FC<FaultAnalysisViewProps> = ({
  feeders,
  selectedFeederId,
  onSelectFeeder,
  topology,
  topologyMap,
  backendConnected,
  isDemoPreview = false,
  onBackendStatusChange,
  onOpenNetworkModel,
  latestAnalysis,
  permissions,
  onAnalysisComplete,
  onAuditLog,
}) => {
  const [inputMode, setInputMode] = useState<'manual' | 'upload' | 'opendss'>('manual');

  const feederOptions = feeders.map((f) => ({
    value: f.feeder_id,
    label: f.feeder_name,
    sublabel: `${f.node_count > 0 ? `${f.node_count} buses · ` : ''}${f.total_length_km} km`,
  }));

  const activeSelectedTopology = useMemo<FeederTopology | undefined>(() => {
    if (topology?.feeder_id === selectedFeederId) return topology;
    return topologyMap?.[selectedFeederId] || REFERENCE_TOPOLOGIES[selectedFeederId] || topology;
  }, [selectedFeederId, topology, topologyMap]);

  const dssBusOptions = useMemo(() => {
    const nodes = activeSelectedTopology?.nodes || [];
    if (nodes.length === 0) {
      return [];
    }
    const candidateNodes =
      nodes.length > 2
        ? nodes.filter((n) => n.id !== 'SourceBus' && n.id !== 'RG60' && n.node_type !== 'substation')
        : nodes;
    const list = candidateNodes.length > 0 ? candidateNodes : nodes;
    return list.map((n) => ({
      value: n.id,
      label: `Bus ${n.id}`,
      sublabel: `${n.label} (${n.voltage_kv} kV)`,
    }));
  }, [activeSelectedTopology]);

  const dssMeasurementBusOptions = useMemo(() => {
    const nodes = activeSelectedTopology?.nodes || [];
    return nodes.map((n) => ({
      value: n.id,
      label: `Bus ${n.id}`,
      sublabel: `${n.label} (${n.voltage_kv} kV)`,
    }));
  }, [activeSelectedTopology]);

  const faultTypeOptions = [
    { value: 'SLG_A', label: 'Single Line-to-Ground (Phase A)', sublabel: 'Phase A earth fault' },
    { value: 'SLG_B', label: 'Single Line-to-Ground (Phase B)', sublabel: 'Phase B earth fault' },
    { value: 'SLG_C', label: 'Single Line-to-Ground (Phase C)', sublabel: 'Phase C earth fault' },
    { value: 'LL_AB', label: 'Line-to-Line (A-B)', sublabel: 'Ungrounded phase-to-phase fault' },
    { value: 'LL_BC', label: 'Line-to-Line (B-C)', sublabel: 'Ungrounded phase-to-phase fault' },
    { value: 'LL_AC', label: 'Line-to-Line (A-C)', sublabel: 'Ungrounded phase-to-phase fault' },
    { value: 'DLG_AB', label: 'Double Line-to-Ground (AB-G)', sublabel: 'Two-phase ground fault' },
    { value: 'DLG_BC', label: 'Double Line-to-Ground (BC-G)', sublabel: 'Two-phase ground fault' },
    { value: 'DLG_AC', label: 'Double Line-to-Ground (AC-G)', sublabel: 'Two-phase ground fault' },
    { value: 'THREE_PHASE', label: 'Three-Phase Fault (ABC)', sublabel: 'Balanced three-phase short circuit' },
  ];

  const [nominalKv, setNominalKv] = useState<number>(4.16);
  const [faultResistance, setFaultResistance] = useState<number>(5.0);
  const [samplingRateHz, setSamplingRateHz] = useState<number>(10000);
  const [va, setVa] = useState<number>(85.0);
  const [vb, setVb] = useState<number>(230.0);
  const [vc, setVc] = useState<number>(230.0);
  const [ia, setIa] = useState<number>(480.0);
  const [ib, setIb] = useState<number>(15.0);
  const [ic, setIc] = useState<number>(15.0);
  const [runOpenDssCheck, setRunOpenDssCheck] = useState<boolean>(true);
  const [waveformSamples, setWaveformSamples] = useState<MeasurementSample[]>(() =>
    synthesizeThreePhaseWaveform(85.0, 230.0, 230.0, 480.0, 15.0, 15.0)
  );

  const manualWaveform = useMemo(
    () => synthesizeThreePhaseWaveform(va, vb, vc, ia, ib, ic),
    [va, vb, vc, ia, ib, ic]
  );

  const displayedWaveform = inputMode === 'upload' ? waveformSamples : manualWaveform;

  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadPreviewCount, setUploadPreviewCount] = useState<number>(0);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const uploadDragDepth = useRef<number>(0);

  const [dssBus, setDssBus] = useState<string>('671');
  const [dssMeasurementBus, setDssMeasurementBus] = useState<string>('632');
  const [dssFaultType, setDssFaultType] = useState<string>('SLG_A');
  const [dssResistance, setDssResistance] = useState<number>(5.0);
  const [dssLoading, setDssLoading] = useState<boolean>(false);
  const [dssResult, setDssResult] = useState<OpenDSSSimulationResult | null>(null);
  const [dssHistory, setDssHistory] = useState<OpenDSSSimulationResult[]>([]);

  const [jobStatus, setJobStatus] = useState<FaultJobStatus | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState<boolean>(false);

  const [focusedBranchId, setFocusedBranchId] = useState<string | null>(
    latestAnalysis?.fault_detected ? latestAnalysis.suspected_branch : null
  );
  const [diagramSelection, setDiagramSelection] = useState<{
    type: 'node' | 'edge';
    node?: NetworkNode;
    edge?: NetworkEdge;
  } | null>(null);

  useEffect(() => {
    if (backendConnected) {
      setSubmitError(null);
    }
  }, [backendConnected]);

  useEffect(() => {
    setFocusedBranchId(latestAnalysis?.fault_detected ? latestAnalysis.suspected_branch : null);
    setDiagramSelection(null);
  }, [latestAnalysis?.analysis_id, latestAnalysis?.fault_detected, latestAnalysis?.suspected_branch]);

  useEffect(() => {
    const activeTopo = activeSelectedTopology;
    const kv = activeTopo?.nodes?.[0]?.voltage_kv;
    if (kv && kv > 0 && selectedFeederId !== 'IEEE-13') {
      setNominalKv(kv);
    } else if (selectedFeederId === 'IEEE-13') {
      setNominalKv(4.16);
    }
    if (dssBusOptions.length > 0 && !dssBusOptions.some((o) => o.value === dssBus)) {
      const preferred =
        selectedFeederId === 'IEEE-13' && dssBusOptions.some((o) => o.value === '671')
          ? '671'
          : dssBusOptions[Math.min(1, dssBusOptions.length - 1)].value;
      setDssBus(preferred);
    }
    if (
      dssMeasurementBusOptions.length > 0 &&
      !dssMeasurementBusOptions.some((o) => o.value === dssMeasurementBus)
    ) {
      const preferredMeas =
        selectedFeederId === 'IEEE-13' && dssMeasurementBusOptions.some((o) => o.value === '632')
          ? '632'
          : dssBusOptions[0]?.value || dssMeasurementBusOptions[0].value;
      setDssMeasurementBus(preferredMeas);
    }
  }, [selectedFeederId, activeSelectedTopology, dssBusOptions, dssMeasurementBusOptions, dssBus, dssMeasurementBus]);

  useEffect(() => {
    if (isDemoPreview || !apiConfig.configured || !permissions.run_opendss_sim) return;
    gridApi
      .listOpenDSSSimulations()
      .then((res) => {
        if (res.simulations?.length) {
          setDssHistory(res.simulations);
          setDssResult((prev) => prev || res.simulations[0]);
        }
      })
      .catch(() => {
        // Ignore silent fetch error before auth or connection settles
      });
  }, [isDemoPreview, backendConnected, permissions.run_opendss_sim]);

  const activeResultTopology = useMemo<FeederTopology | undefined>(() => {
    if (!latestAnalysis) return topology;
    if (topology?.feeder_id === latestAnalysis.feeder_id) return topology;
    return topologyMap?.[latestAnalysis.feeder_id] || REFERENCE_TOPOLOGIES[latestAnalysis.feeder_id] || topology;
  }, [latestAnalysis, topology, topologyMap]);

  const faultFlowPath = useMemo<string[]>(() => {
    if (!activeResultTopology || !focusedBranchId) return [];
    const targetEdge = activeResultTopology.edges.find((e) => e.id === focusedBranchId);
    if (!targetEdge) return [];
    const root = activeResultTopology.nodes[0]?.id;
    if (!root) return [];

    const adj = new Map<string, string[]>();
    activeResultTopology.edges.forEach((e) => {
      if (!adj.has(e.source)) adj.set(e.source, []);
      adj.get(e.source)!.push(e.target);
    });

    const queue: string[][] = [[root]];
    const visited = new Set<string>([root]);
    while (queue.length > 0) {
      const path = queue.shift()!;
      const curr = path[path.length - 1];
      if (curr === targetEdge.target) return path;
      for (const nxt of adj.get(curr) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push([...path, nxt]);
        }
      }
    }
    return [targetEdge.source, targetEdge.target];
  }, [activeResultTopology, focusedBranchId]);

  const handleRetryConnection = async () => {
    if (!apiConfig.configured) return;
    setReconnecting(true);
    setSubmitError(null);
    try {
      const ok = await gridApi.wakeBackend(undefined, 4);
      onBackendStatusChange?.(ok);
      if (!ok) {
        setSubmitError('Analytics server is still waking up. Background auto-reconnect is active — please try again shortly.');
      }
    } catch {
      onBackendStatusChange?.(false);
      setSubmitError('Analytics server is still waking up. Please wait a few seconds and try again.');
    } finally {
      setReconnecting(false);
    }
  };

  const applyPresetScenario = (preset: 'slg_a' | 'll_bc' | 'abc' | 'normal') => {
    if (preset === 'slg_a') {
      setVa(85); setVb(230); setVc(230);
      setIa(480); setIb(15); setIc(15);
    } else if (preset === 'll_bc') {
      setVa(230); setVb(112); setVc(116);
      setIa(14); setIb(420); setIc(415);
    } else if (preset === 'abc') {
      setVa(65); setVb(68); setVc(64);
      setIa(620); setIb(615); setIc(618);
    } else {
      setVa(230); setVb(230); setVc(230);
      setIa(14); setIb(14); setIc(14);
    }
  };

  const processMeasurementFile = async (file: File) => {
    setValidationError(null);
    setUploadedFile(null);
    setUploadPreviewCount(0);

    const lower = file.name.toLowerCase();
    const blockedExts = [
      '.exe', '.dll', '.bat', '.cmd', '.sh', '.ps1', '.vbs',
      '.js', '.mjs', '.cjs', '.html', '.htm', '.svg', '.php',
      '.py', '.rb', '.jar', '.msi', '.apk', '.pdf', '.bin',
    ];
    if (blockedExts.some((ext) => lower.endsWith(ext))) {
      setValidationError('Executable, script, or web document files are not permitted for safety.');
      return;
    }

    if (file.size === 0) {
      setValidationError('The uploaded file is empty.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setValidationError('The uploaded file exceeds the 10 MB limit.');
      return;
    }

    // Binary spreadsheets and XML are validated and parsed directly on the backend
    if (
      lower.endsWith('.xlsx') ||
      lower.endsWith('.xls') ||
      lower.endsWith('.xlsm') ||
      lower.endsWith('.ods') ||
      lower.endsWith('.xml')
    ) {
      setUploadedFile(file);
      setUploadPreviewCount(-1);
      return;
    }

    const normCol = (raw: string) =>
      raw
        .trim()
        .replace(/^"|"$/g, '')
        .toLowerCase()
        .replace(/[\(\[].*?[\)\]]/g, '')
        .trim()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');

    const aliasGroups: Record<'va' | 'vb' | 'vc' | 'ia' | 'ib' | 'ic' | 'time', string[]> = {
      va: ['va', 'va_v', 'v_a', 'van', 'voltage_a', 'phase_a_voltage', 'v_phase_a', 'va_rms', 'ua', 'v_1', 'v1'],
      vb: ['vb', 'vb_v', 'v_b', 'vbn', 'voltage_b', 'phase_b_voltage', 'v_phase_b', 'vb_rms', 'ub', 'v_2', 'v2'],
      vc: ['vc', 'vc_v', 'v_c', 'vcn', 'voltage_c', 'phase_c_voltage', 'v_phase_c', 'vc_rms', 'uc', 'v_3', 'v3'],
      ia: ['ia', 'ia_a', 'i_a', 'ian', 'current_a', 'phase_a_current', 'i_phase_a', 'ia_rms', 'i_1', 'i1'],
      ib: ['ib', 'ib_a', 'i_b', 'ibn', 'current_b', 'phase_b_current', 'i_phase_b', 'ib_rms', 'i_2', 'i2'],
      ic: ['ic', 'ic_a', 'i_c', 'icn', 'current_c', 'phase_c_current', 'i_phase_c', 'ic_rms', 'i_3', 'i3'],
      time: ['time_ms', 't_ms', 'time', 't', 'timestamp', 'time_s', 'time_sec', 'sec', 'ms', 'time_us'],
    };

    try {
      const text = await file.text();
      if (text.includes('\u0000')) {
        // Binary file that isn't an allowed spreadsheet signature -> queue for server check
        setUploadedFile(file);
        setUploadPreviewCount(-1);
        return;
      }

      const trimmed = text.trim();
      if (!trimmed) {
        setValidationError('The uploaded file contains no readable data.');
        return;
      }

      // JSON preview support
      if (lower.endsWith('.json') || lower.endsWith('.jsonl') || lower.endsWith('.ndjson') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          let payload: unknown = JSON.parse(trimmed);
          if (payload && !Array.isArray(payload) && typeof payload === 'object') {
            const obj = payload as Record<string, unknown>;
            const wrappedKey = ['samples', 'data', 'measurements', 'rows', 'records', 'waveform'].find((k) =>
              Array.isArray(obj[k])
            );
            payload = wrappedKey ? obj[wrappedKey] : [obj];
          }
          if (Array.isArray(payload) && payload.length > 0 && typeof payload[0] === 'object' && payload[0] !== null && !Array.isArray(payload[0])) {
            const preview: MeasurementSample[] = [];
            for (let r = 0; r < Math.min(payload.length, 200); r++) {
              const rowObj = payload[r] as Record<string, unknown>;
              const normalizedEntries = Object.entries(rowObj).map(([k, v]) => [normCol(k), Number(v)] as const);
              const pick = (keys: string[]) => {
                const found = normalizedEntries.find(([k, v]) => keys.includes(k) && Number.isFinite(v));
                return found ? found[1] : NaN;
              };
              const s: MeasurementSample = {
                time_ms: Number.isFinite(pick(aliasGroups.time)) ? pick(aliasGroups.time) : r * (1000 / samplingRateHz),
                va: pick(aliasGroups.va),
                vb: pick(aliasGroups.vb),
                vc: pick(aliasGroups.vc),
                ia: pick(aliasGroups.ia),
                ib: pick(aliasGroups.ib),
                ic: pick(aliasGroups.ic),
              };
              if (![s.va, s.vb, s.vc, s.ia, s.ib, s.ic].some((v) => !Number.isFinite(v))) {
                preview.push(s);
              }
            }
            if (preview.length > 0) {
              setWaveformSamples(preview);
              setUploadedFile(file);
              setUploadPreviewCount(payload.length);
              return;
            }
          }
        } catch {
          // Fall through cleanly so NDJSON or custom JSON arrays still reach backend parser
        }
        setUploadedFile(file);
        setUploadPreviewCount(-1);
        return;
      }

      // Delimited / plain text / COMTRADE-style preview support
      const lines = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//') && !l.startsWith('%'));

      if (lines.length === 0) {
        setValidationError('The uploaded file contains no readable rows.');
        return;
      }

      const detectDelim = (sample: string): string | RegExp => {
        if (sample.includes(',')) return ',';
        if (sample.includes(';')) return ';';
        if (sample.includes('\t')) return '\t';
        if (sample.includes('|')) return '|';
        return /\s+/;
      };

      const startIdx = Math.max(
        0,
        lines.slice(0, 30).findIndex((ln) => ln.split(detectDelim(ln)).length >= 6)
      );
      const dataLines = lines.slice(startIdx);
      const delim = detectDelim(dataLines[0]);
      const rawHeaders = dataLines[0].split(delim).map(normCol);
      const findIdx = (keys: string[]) => rawHeaders.findIndex((h) => keys.includes(h));

      const idxVa = findIdx(aliasGroups.va);
      const idxVb = findIdx(aliasGroups.vb);
      const idxVc = findIdx(aliasGroups.vc);
      const idxIa = findIdx(aliasGroups.ia);
      const idxIb = findIdx(aliasGroups.ib);
      const idxIc = findIdx(aliasGroups.ic);
      const idxT = findIdx(aliasGroups.time);

      if ([idxVa, idxVb, idxVc, idxIa, idxIb, idxIc].every((idx) => idx !== -1) && dataLines.length >= 2) {
        const parsed: MeasurementSample[] = [];
        for (let r = 1; r < Math.min(dataLines.length, 201); r++) {
          const cols = dataLines[r].split(delim).map((c) => Number(c.trim().replace(/^"|"$/g, '')));
          const sample: MeasurementSample = {
            time_ms: idxT !== -1 && Number.isFinite(cols[idxT]) ? cols[idxT] : (r - 1) * (1000 / samplingRateHz),
            va: cols[idxVa],
            vb: cols[idxVb],
            vc: cols[idxVc],
            ia: cols[idxIa],
            ib: cols[idxIb],
            ic: cols[idxIc],
          };
          if (!Object.values(sample).some((v) => !Number.isFinite(v))) {
            parsed.push(sample);
          }
        }
        if (parsed.length > 0) {
          setWaveformSamples(parsed);
          setUploadedFile(file);
          setUploadPreviewCount(dataLines.length - 1);
          return;
        }
      }

      // Headerless 6/7/8+ numeric columns preview (including COMTRADE ASCII)
      const firstNumericCols = dataLines[0].split(delim).map((c) => Number(c.trim()));
      if (firstNumericCols.length >= 6 && firstNumericCols.slice(0, 6).every((n) => Number.isFinite(n))) {
        const parsed: MeasurementSample[] = [];
        for (let r = 0; r < Math.min(dataLines.length, 200); r++) {
          const cols = dataLines[r].split(delim).map((c) => Number(c.trim()));
          if (cols.length >= 8 && cols.slice(0, 8).every((n) => Number.isFinite(n))) {
            parsed.push({
              time_ms: cols[1] / 1000,
              va: cols[2], vb: cols[3], vc: cols[4],
              ia: cols[5], ib: cols[6], ic: cols[7],
            });
          } else if (cols.length === 7 && cols.every((n) => Number.isFinite(n))) {
            parsed.push({
              time_ms: cols[0],
              va: cols[1], vb: cols[2], vc: cols[3],
              ia: cols[4], ib: cols[5], ic: cols[6],
            });
          } else if (cols.length === 6 && cols.every((n) => Number.isFinite(n))) {
            parsed.push({
              time_ms: r * (1000 / samplingRateHz),
              va: cols[0], vb: cols[1], vc: cols[2],
              ia: cols[3], ib: cols[4], ic: cols[5],
            });
          }
        }
        if (parsed.length > 0) {
          setWaveformSamples(parsed);
          setUploadedFile(file);
          setUploadPreviewCount(dataLines.length);
          return;
        }
      }

      // Fallback: let the backend parser handle custom formats/headers cleanly
      setUploadedFile(file);
      setUploadPreviewCount(-1);
    } catch {
      setUploadedFile(file);
      setUploadPreviewCount(-1);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processMeasurementFile(file);
    }
    e.target.value = '';
  };

  const handleFileDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    uploadDragDepth.current += 1;
    if (permissions.upload_data_sources) {
      setIsDraggingFile(true);
    }
  };

  const handleFileDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = permissions.upload_data_sources ? 'copy' : 'none';
    }
    if (permissions.upload_data_sources && !isDraggingFile) {
      setIsDraggingFile(true);
    }
  };

  const handleFileDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    uploadDragDepth.current = Math.max(0, uploadDragDepth.current - 1);
    if (uploadDragDepth.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    uploadDragDepth.current = 0;
    setIsDraggingFile(false);

    if (!permissions.upload_data_sources) {
      setValidationError('Your account does not have permission to upload measurement datasets.');
      return;
    }

    const droppedFile =
      e.dataTransfer.files?.[0] ||
      Array.from(e.dataTransfer.items || [])
        .find((item) => item.kind === 'file')
        ?.getAsFile();

    if (droppedFile) {
      void processMeasurementFile(droppedFile);
    }
  };

  const handleRunFaultAnalysis = async () => {
    setSubmitError(null);

    if (inputMode === 'upload' && !permissions.upload_data_sources) {
      setSubmitError('Your account does not have permission to upload measurement datasets.');
      return;
    }
    if (inputMode === 'manual' && !permissions.run_fault_analysis) {
      setSubmitError('Your account does not have permission to execute fault analyses.');
      return;
    }

    if (isDemoPreview) {
      if (inputMode === 'upload') {
        if (!uploadedFile) {
          setSubmitError('Please select a valid measurement file first.');
          return;
        }
        const ext = uploadedFile.name.includes('.')
          ? uploadedFile.name.split('.').pop()!.toLowerCase()
          : '';
        const inferredType =
          ext === 'csv'
            ? 'CSV'
            : ['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)
              ? 'Excel'
              : ext
                ? ext.toUpperCase()
                : 'DATA';
        const previewSamples = waveformSamples.length > 0 ? waveformSamples : manualWaveform;
        const previewRes = computePreviewFaultAnalysis({
          feederId: selectedFeederId,
          topology: activeSelectedTopology,
          nominalKv,
          faultResistanceOhm: faultResistance,
          va,
          vb,
          vc,
          ia,
          ib,
          ic,
          samples: previewSamples,
          mode: 'upload',
        });
        onAnalysisComplete(previewRes, 'upload', {
          fileName: uploadedFile.name,
          fileType: inferredType,
          rowsCount: uploadPreviewCount > 0 ? uploadPreviewCount : previewSamples.length,
        });
        return;
      }

      const previewRes = computePreviewFaultAnalysis({
        feederId: selectedFeederId,
        topology: activeSelectedTopology,
        nominalKv,
        faultResistanceOhm: faultResistance,
        va,
        vb,
        vc,
        ia,
        ib,
        ic,
        samples: manualWaveform,
        mode: 'manual',
      });
      onAnalysisComplete(previewRes, 'manual');
      return;
    }

    if (!apiConfig.configured) {
      setSubmitError(
        'Analytics server address is not configured for this environment.'
      );
      return;
    }

    setSubmitting(true);
    setJobStatus(null);

    try {
      const selectedCustomTopology = !BUILT_IN_FEEDER_CODES.has(selectedFeederId)
        ? topology?.feeder_id === selectedFeederId
          ? topology
          : topologyMap?.[selectedFeederId]
        : undefined;

      if (inputMode === 'upload') {
        if (!uploadedFile) {
          setSubmitError('Please select a valid measurement file first.');
          setSubmitting(false);
          return;
        }
        const uploadRes = await gridApi.uploadMeasurementFile(
          uploadedFile,
          selectedFeederId,
          samplingRateHz,
          selectedCustomTopology
        );
        onBackendStatusChange?.(true);
        setSubmitError(null);
        const ext = uploadedFile.name.includes('.')
          ? uploadedFile.name.split('.').pop()!.toLowerCase()
          : '';
        const inferredType =
          (uploadRes as { file_type?: string }).file_type ||
          (ext === 'csv'
            ? 'CSV'
            : ['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)
              ? 'Excel'
              : ext
                ? ext.toUpperCase()
                : 'DATA');
        onAnalysisComplete(uploadRes.data, 'upload', {
          fileName: uploadedFile.name,
          fileType: inferredType,
          rowsCount: uploadRes.rows_parsed,
        });
        setSubmitting(false);
        return;
      }

      const { job_id } = await gridApi.startFaultJob({
        feeder_id: selectedFeederId,
        nominal_kv: nominalKv,
        fault_resistance_ohm: faultResistance,
        sampling_rate_hz: samplingRateHz,
        samples: manualWaveform,
        voltage_a: va,
        voltage_b: vb,
        voltage_c: vc,
        current_a: ia,
        current_b: ib,
        current_c: ic,
        run_opendss_verification: runOpenDssCheck,
        custom_topology: selectedCustomTopology,
      });

      let finished = false;
      let transientErrors = 0;
      let pollCount = 0;
      const MAX_POLLS = 180;
      while (!finished && pollCount < MAX_POLLS) {
        pollCount += 1;
        try {
          const status = await gridApi.getFaultJob(job_id);
          transientErrors = 0;
          onBackendStatusChange?.(true);
          setJobStatus(status);
          if (status.status === 'completed' && status.result) {
            setSubmitError(null);
            onAnalysisComplete(status.result, 'manual');
            finished = true;
          } else if (status.status === 'failed') {
            throw new Error(status.error || 'Fault analysis job failed.');
          } else {
            await new Promise((r) => setTimeout(r, 400));
          }
        } catch (pollErr) {
          const msg = pollErr instanceof Error ? pollErr.message : '';
          const isTransient =
            /fetch|network|timed out|abort|unavailable|502|503|504/i.test(msg);
          if (isTransient && transientErrors < 6) {
            transientErrors += 1;
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
          throw pollErr;
        }
      }
      if (!finished) {
        throw new Error('Fault analysis took longer than expected. Please check Fault Events or retry.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fault analysis execution failed.';
      if (/fetch|network|abort|timed out/i.test(msg)) {
        onBackendStatusChange?.(false);
        setSubmitError('Unable to reach the analytics server right now. Auto-reconnect is retrying — wait a few seconds and click Run again.');
      } else {
        setSubmitError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunOpenDSS = async () => {
    setSubmitError(null);
    if (!permissions.run_opendss_sim) {
      setSubmitError('Your account does not have permission to run power flow fault simulations.');
      return;
    }
    if (isDemoPreview) {
      const previewDss = computePreviewOpenDSS({
        feederId: selectedFeederId,
        topology: activeSelectedTopology,
        faultBus: dssBus,
        faultType: dssFaultType,
        faultResistanceOhm: dssResistance,
        measurementBus: dssMeasurementBus,
      });
      setDssResult(previewDss);
      setDssHistory((prev) => [previewDss, ...prev].slice(0, 15));
      onAuditLog(
        'OpenDSS',
        'OPENDSS_PREVIEW_EXECUTED',
        `Preview power flow screening on ${selectedFeederId} Bus ${dssBus} (${dssFaultType}, Rf=${dssResistance}Ω)`,
        previewDss.simulation_id || `BUS-${dssBus}`
      );
      return;
    }
    if (!apiConfig.configured) {
      setSubmitError('Analytics server address is required to run circuit simulations.');
      return;
    }
    setDssLoading(true);
    setDssResult(null);
    try {
      const selectedCustomTopology = !BUILT_IN_FEEDER_CODES.has(selectedFeederId)
        ? activeSelectedTopology
        : undefined;
      const firstEdge = activeSelectedTopology?.edges.find(
        (e) => e.target === dssMeasurementBus || e.source === dssMeasurementBus
      );
      const measElement =
        selectedFeederId === 'IEEE-13' && !selectedCustomTopology && dssMeasurementBus === '632'
          ? 'Line.650632'
          : firstEdge
            ? `Line.${firstEdge.id}`
            : 'Line.650632';

      const res = await gridApi.runOpenDSS({
        feeder_id: selectedFeederId,
        circuit_id: selectedFeederId === 'IEEE-13' && !selectedCustomTopology ? 'IEEE13Nodeckt' : selectedFeederId,
        fault_bus: dssBus,
        fault_type: dssFaultType,
        fault_resistance_ohm: dssResistance,
        measurement_bus: dssMeasurementBus,
        measurement_element: measElement,
        custom_topology: selectedCustomTopology,
      });
      onBackendStatusChange?.(true);
      setSubmitError(null);
      setDssResult(res);
      setDssHistory((prev) => [res, ...prev.filter((item) => item.simulation_id !== res.simulation_id)].slice(0, 15));
      onAuditLog(
        'OpenDSS',
        'OPENDSS_SIM_EXECUTED',
        `Solved ${selectedFeederId} fault at Bus ${dssBus} (${dssFaultType}, Rf=${dssResistance}Ω)`,
        res.simulation_id || `BUS-${dssBus}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Simulation request failed.';
      if (/fetch|network|abort/i.test(msg)) {
        onBackendStatusChange?.(false);
        setSubmitError('Unable to reach the analytics server right now. Please retry in a few seconds.');
      } else {
        setSubmitError(msg);
      }
    } finally {
      setDssLoading(false);
    }
  };

  return (
    <div className="space-y-6 animate-enter">
      {/* Analysis Service Notice */}
      {isDemoPreview ? (
        <div className="bg-[#FFFFFF] border border-[#E5E5E5] rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs animate-card-in">
          <AlertCircle className="h-4 w-4 text-[#D92332] shrink-0" />
          <span className="text-[#111111]">
            <strong className="font-bold">Preview Test Workspace:</strong>{' '}
            <span className="text-[#707070]">
              Fault analysis, file screening, and power flow tests run locally in your browser. Live server APIs, keys, and database records remain protected.
            </span>
          </span>
        </div>
      ) : (
        (!apiConfig.configured || (!backendConnected && !latestAnalysis)) && (
          <div className="bg-[#FDF2F2] border border-[#F5C2C7] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs animate-card-in">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-[#D92332] shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-[#B91C2B] block">
                  {!apiConfig.configured ? 'Analytics Server Not Configured' : 'Connecting to Analytics Server'}
                </span>
                <span className="text-[#111111]">
                  {!apiConfig.configured
                    ? 'Connect the GridSight AI analytics service to execute fault calculations and circuit power flow checks.'
                    : 'The calculation server may be waking up. You can still run an analysis directly or test the connection.'}
                </span>
              </div>
            </div>
            {apiConfig.configured && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleRetryConnection}
                  disabled={reconnecting}
                  className="bg-[#111111] hover:bg-[#191919] text-white font-semibold px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors flex items-center gap-1.5"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${reconnecting ? 'animate-spin' : ''}`} />
                  <span>{reconnecting ? 'Checking...' : 'Reconnect'}</span>
                </button>
              </div>
            )}
          </div>
        )
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Input & Scenario Configuration */}
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5 animate-card-in">
          <div>
            <h1 className="text-lg font-bold text-[#111111]">Fault Analysis Workspace</h1>
            <p className="text-xs text-[#707070] mt-0.5">
              Enter phase measurements, upload recorder files, or run power flow fault simulations.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg text-xs">
            {[
              { id: 'manual', label: 'Phasor / Wave' },
              { id: 'upload', label: 'File Upload' },
              { id: 'opendss', label: 'Power Flow Sim' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setInputMode(m.id as 'manual' | 'upload' | 'opendss')}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors whitespace-nowrap ${
                  inputMode === m.id ? 'bg-[#111111] text-white' : 'text-[#707070] hover:text-[#111111]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div>
            <label htmlFor="analysis-feeder" className="text-xs font-semibold text-[#111111] block mb-1.5">
              Target Feeder Model
            </label>
            <SelectDropdown
              id="analysis-feeder"
              ariaLabel="Target Feeder Model"
              value={selectedFeederId}
              options={feederOptions}
              onChange={onSelectFeeder}
            />
          </div>

          {inputMode === 'manual' && (
            <div className="space-y-4 animate-enter">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-[#111111] block">Load Reference Scenario</span>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => applyPresetScenario('slg_a')}
                    className="border border-[#E5E5E5] hover:border-[#D92332] rounded-md py-1.5 px-2 font-medium text-[#111111] transition-colors"
                  >
                    SLG Fault (A-G)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPresetScenario('ll_bc')}
                    className="border border-[#E5E5E5] hover:border-[#D92332] rounded-md py-1.5 px-2 font-medium text-[#111111] transition-colors"
                  >
                    Line-Line (B-C)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPresetScenario('abc')}
                    className="border border-[#E5E5E5] hover:border-[#D92332] rounded-md py-1.5 px-2 font-medium text-[#111111] transition-colors"
                  >
                    3-Phase (ABC)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPresetScenario('normal')}
                    className="border border-[#E5E5E5] hover:border-[#111111] rounded-md py-1.5 px-2 font-medium text-[#707070] transition-colors"
                  >
                    Healthy Baseline
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Va (V)</label>
                  <input
                    type="number"
                    value={va}
                    onChange={(e) => setVa(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Vb (V)</label>
                  <input
                    type="number"
                    value={vb}
                    onChange={(e) => setVb(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Vc (V)</label>
                  <input
                    type="number"
                    value={vc}
                    onChange={(e) => setVc(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Ia (A)</label>
                  <input
                    type="number"
                    value={ia}
                    onChange={(e) => setIa(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Ib (A)</label>
                  <input
                    type="number"
                    value={ib}
                    onChange={(e) => setIb(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Ic (A)</label>
                  <input
                    type="number"
                    value={ic}
                    onChange={(e) => setIc(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Nominal kV</label>
                  <input
                    type="number"
                    step="0.01"
                    value={nominalKv}
                    onChange={(e) => setNominalKv(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#707070] block mb-1">Fault R (Ω)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={faultResistance}
                    onChange={(e) => setFaultResistance(Number(e.target.value))}
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#111111] cursor-pointer">
                <input
                  type="checkbox"
                  checked={runOpenDssCheck}
                  onChange={(e) => setRunOpenDssCheck(e.target.checked)}
                  className="accent-[#D92332]"
                />
                <span>Include OpenDSS power flow verification</span>
              </label>

              <button
                type="button"
                onClick={handleRunFaultAnalysis}
                disabled={submitting || !permissions.run_fault_analysis}
                className="w-full bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-40 text-white font-semibold py-2.5 px-4 rounded-lg text-xs flex items-center justify-center gap-2 transition-colors"
              >
                {!permissions.run_fault_analysis ? (
                  <>
                    <Lock className="h-4 w-4" />
                    <span>Run Fault Analysis Restricted</span>
                  </>
                ) : (
                  <>
                    {submitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    <span>{submitting ? 'Running Fault Analysis...' : 'Run Fault Analysis'}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {inputMode === 'upload' && (
            <div className="space-y-4 animate-enter">
              <div
                onDragEnter={handleFileDragEnter}
                onDragOver={handleFileDragOver}
                onDragLeave={handleFileDragLeave}
                onDrop={handleFileDrop}
                className={`border-2 border-dashed rounded-xl p-5 text-center space-y-2 transition-colors ${
                  isDraggingFile
                    ? 'border-[#D92332] bg-[#FDF2F2]'
                    : 'border-[#E5E5E5] hover:border-[#D92332] bg-[#F7F7F7]'
                }`}
              >
                <FileSpreadsheet className="h-8 w-8 text-[#D92332] mx-auto" />
                <div className="text-xs font-semibold text-[#111111]">
                  {isDraggingFile ? 'Drop measurement file to load' : 'Drag & drop or select a measurement file'}
                </div>
                <p className="text-[11px] text-[#707070]">
                  Supports CSV, TSV, TXT, DAT (COMTRADE), Excel, JSON &amp; XML — channels Va, Vb, Vc, Ia, Ib, Ic
                </p>
                {permissions.upload_data_sources ? (
                  <label className="inline-flex items-center gap-1.5 bg-[#111111] hover:bg-[#191919] text-white text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Select File</span>
                    <input type="file" onChange={handleFileChange} className="hidden" />
                  </label>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D92332]">
                    <Lock className="h-3 w-3" /> Upload permission disabled
                  </span>
                )}
              </div>

              {validationError && (
                <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg p-3 text-xs font-medium">
                  {validationError}
                </div>
              )}

              {uploadedFile && (
                <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3 text-xs space-y-1">
                  <div className="font-semibold text-[#111111] truncate">{uploadedFile.name}</div>
                  <div className="text-[#707070] tabular-nums">
                    {uploadPreviewCount > 0
                      ? `Previewed ${uploadPreviewCount} measurement rows`
                      : 'Ready for server parsing & analysis'}
                  </div>
                </div>
              )}

              <div>
                <label className="text-[11px] font-semibold text-[#707070] block mb-1">Sampling Rate (Hz)</label>
                <input
                  type="number"
                  value={samplingRateHz}
                  onChange={(e) => setSamplingRateHz(Number(e.target.value))}
                  className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>

              <button
                type="button"
                onClick={handleRunFaultAnalysis}
                disabled={submitting || !uploadedFile || !permissions.upload_data_sources}
                className="w-full bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-40 text-white font-semibold py-2.5 px-4 rounded-lg text-xs flex items-center justify-center gap-2 transition-colors"
              >
                {submitting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                <span>{submitting ? 'Uploading & Analyzing...' : 'Analyze Uploaded File'}</span>
              </button>
            </div>
          )}

          {inputMode === 'opendss' && (
            <div className="space-y-4 animate-enter">
              <div className="text-xs text-[#707070]">
                Run dynamic OpenDSS power flow and short-circuit simulation on{' '}
                <span className="font-semibold text-[#111111]">
                  {activeSelectedTopology?.feeder_name || selectedFeederId}
                </span>.
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#111111] block mb-1">
                  Fault Bus ({selectedFeederId})
                </label>
                <SelectDropdown
                  ariaLabel={`Fault Bus (${selectedFeederId})`}
                  value={dssBus}
                  options={dssBusOptions}
                  onChange={setDssBus}
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#111111] block mb-1">
                  Measurement Bus ({selectedFeederId})
                </label>
                <SelectDropdown
                  ariaLabel={`Measurement Bus (${selectedFeederId})`}
                  value={dssMeasurementBus}
                  options={dssMeasurementBusOptions}
                  onChange={setDssMeasurementBus}
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#111111] block mb-1">Fault Type</label>
                <SelectDropdown
                  ariaLabel="Fault Type"
                  value={dssFaultType}
                  options={faultTypeOptions}
                  onChange={setDssFaultType}
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#111111] block mb-1">Fault Resistance (Ω)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.01"
                  value={dssResistance}
                  onChange={(e) => setDssResistance(Number(e.target.value))}
                  className="w-full bg-[#FFFFFF] border border-[#E5E5E5] rounded-lg px-3 py-2 text-xs font-mono tabular-nums focus:outline-none focus:border-[#D92332]"
                />
              </div>

              <button
                type="button"
                onClick={handleRunOpenDSS}
                disabled={dssLoading || !permissions.run_opendss_sim || dssBusOptions.length === 0}
                className="w-full bg-[#111111] hover:bg-[#191919] disabled:opacity-40 text-white font-semibold py-2.5 px-4 rounded-lg text-xs flex items-center justify-center gap-2 transition-colors"
              >
                {!permissions.run_opendss_sim ? (
                  <>
                    <Lock className="h-4 w-4 text-[#D92332]" />
                    <span>Power Flow Simulation Restricted</span>
                  </>
                ) : (
                  <>
                    {dssLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4 text-[#D92332]" />}
                    <span>{dssLoading ? 'Solving Power Flow Circuit...' : 'Run Power Flow Fault Simulation'}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {submitError && (
            <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg p-3 text-xs font-medium animate-enter">
              {submitError}
            </div>
          )}
        </div>

        {/* Right 2 Columns */}
        <div className="lg:col-span-2 space-y-6">
          {jobStatus && (
            <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#111111]">
                  Fault Analysis Progress ({jobStatus.job_id})
                </h2>
                <span className="text-xs font-semibold text-[#D92332] uppercase">{jobStatus.status}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {jobStatus.stages.map((st) => (
                  <div
                    key={st.stage}
                    className={`border rounded-lg p-3 text-xs transition-colors ${
                      st.status === 'completed'
                        ? 'border-[#111111] bg-[#FFFFFF]'
                        : st.status === 'running'
                        ? 'border-[#D92332] bg-[#FDF2F2]'
                        : 'border-[#E5E5E5] bg-[#F7F7F7]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold text-[#111111]">
                      <span>
                        {st.stage}. {st.name}
                      </span>
                      {st.status === 'completed' && <CheckCircle2 className="h-3.5 w-3.5 text-[#111111]" />}
                      {st.status === 'running' && <RefreshCw className="h-3.5 w-3.5 text-[#D92332] animate-spin" />}
                    </div>
                    {st.detail && <div className="text-[11px] text-[#707070] mt-1">{st.detail}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {dssResult && (
            <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#111111]">
                    {dssResult.feeder_id || dssResult.circuit_id} Power Flow Simulation Results
                  </h2>
                  <p className="text-xs text-[#707070]">
                    {dssResult.data_origin}
                    {dssResult.measurement_bus ? ` · Measured @ Bus ${dssResult.measurement_bus}` : ''}
                    {dssResult.simulation_id ? ` · Saved (${dssResult.simulation_id})` : ''}
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-[#111111]">
                  Bus {dssResult.fault_bus} · {dssResult.fault_type} · {dssResult.fault_resistance_ohm} Ω
                </span>
              </div>

              {dssHistory.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold text-[#707070] mr-1">Saved Runs:</span>
                  {dssHistory.slice(0, 6).map((item, idx) => (
                    <button
                      key={item.simulation_id || `${item.fault_bus}-${idx}`}
                      type="button"
                      onClick={() => setDssResult(item)}
                      className={`px-2 py-1 rounded border text-[11px] font-mono transition-colors ${
                        dssResult.simulation_id && item.simulation_id === dssResult.simulation_id
                          ? 'bg-[#111111] text-white border-[#111111]'
                          : 'bg-[#F7F7F7] text-[#111111] border-[#E5E5E5] hover:border-[#D92332]'
                      }`}
                    >
                      {item.feeder_id || item.circuit_id}:{item.fault_bus} ({item.fault_type})
                    </button>
                  ))}
                </div>
              )}

              {!dssResult.engine_available || dssResult.error ? (
                <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg p-4 text-xs">
                  <strong>Simulation Unavailable:</strong>{' '}
                  {/attribute|ICircuit|Traceback|Exception/i.test(dssResult.error || '')
                    ? 'The power flow solver encountered a configuration error on the analytics server. Please try again after updating the backend service.'
                    : dssResult.error}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3 rounded-lg">
                      <span className="text-[#707070] block">Converged</span>
                      <span className="font-bold text-[#111111]">{dssResult.converged ? 'YES' : 'NO'}</span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3 rounded-lg">
                      <span className="text-[#707070] block">Pre-Fault Min PU</span>
                      <span className="font-mono font-bold text-[#111111] tabular-nums">
                        {dssResult.pre_fault_min_pu ?? '—'} pu
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3 rounded-lg">
                      <span className="text-[#707070] block">Post-Fault Min PU</span>
                      <span className="font-mono font-bold text-[#D92332] tabular-nums">
                        {dssResult.post_fault_min_pu ?? '—'} pu
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3 rounded-lg">
                      <span className="text-[#707070] block">Fault Current (A)</span>
                      <span className="font-mono font-bold text-[#111111] tabular-nums">
                        {dssResult.fault_current_amps?.join(' / ') || '—'}
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E5E5] text-[#707070]">
                          <th className="py-2 pr-3">Bus</th>
                          <th className="py-2 px-3 text-right">Base kV</th>
                          <th className="py-2 px-3 text-right">V1 (pu)</th>
                          <th className="py-2 px-3 text-right">V2 (pu)</th>
                          <th className="py-2 px-3 text-right">V3 (pu)</th>
                          <th className="py-2 pl-3 text-right">Min (pu)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5] font-mono tabular-nums">
                        {dssResult.bus_voltages.slice(0, 10).map((b) => (
                          <tr key={b.bus}>
                            <td className="py-2 pr-3 font-bold text-[#111111]">{b.bus}</td>
                            <td className="py-2 px-3 text-right">{b.base_kv}</td>
                            <td className="py-2 px-3 text-right">{b.pu_v1 ?? '—'}</td>
                            <td className="py-2 px-3 text-right">{b.pu_v2 ?? '—'}</td>
                            <td className="py-2 px-3 text-right">{b.pu_v3 ?? '—'}</td>
                            <td className={`py-2 pl-3 text-right font-bold ${b.min_pu < 0.9 ? 'text-[#D92332]' : ''}`}>
                              {b.min_pu}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#111111]">Three-Phase Measurement Waveform</h2>
                <p className="text-xs text-[#707070]">
                  Phase voltage waveform (Va, Vb, Vc) evaluated for RMS, symmetrical components, and harmonic transients
                </p>
              </div>
              <Activity className="h-4 w-4 text-[#D92332]" />
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={displayedWaveform.slice(0, 100)}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                  <XAxis dataKey="time_ms" stroke="#707070" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#707070" tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E5E5E5',
                      color: '#111111',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line type="monotone" dataKey="va" stroke="#D92332" strokeWidth={2} name="Va (V)" dot={false} />
                  <Line type="monotone" dataKey="vb" stroke="#111111" strokeWidth={2} name="Vb (V)" dot={false} />
                  <Line type="monotone" dataKey="vc" stroke="#707070" strokeWidth={1.8} name="Vc (V)" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {latestAnalysis ? (
            <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-6 animate-card-in">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E5E5] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#707070]">
                    <span className="font-mono font-bold text-[#D92332]">{latestAnalysis.analysis_id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{latestAnalysis.data_origin}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{latestAnalysis.duration_ms} ms</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#111111] mt-1">
                    {latestAnalysis.fault_type}
                  </h2>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {permissions.export_reports_pdf && (
                    <button
                      type="button"
                      onClick={() => {
                        exportFaultReportPdf(latestAnalysis);
                        onAuditLog(
                          'Reports',
                          'REPORT_PDF_EXPORTED',
                          `Exported PDF diagnostic report for ${latestAnalysis.analysis_id}`,
                          latestAnalysis.analysis_id
                        );
                      }}
                      className="bg-[#111111] hover:bg-[#191919] text-white text-xs font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Export PDF</span>
                    </button>
                  )}
                  {permissions.export_reports_csv && (
                    <button
                      type="button"
                      onClick={() => {
                        downloadFaultEventsCsv([latestAnalysis], `${latestAnalysis.analysis_id}.csv`);
                        onAuditLog(
                          'Reports',
                          'REPORT_CSV_EXPORTED',
                          `Exported CSV summary for ${latestAnalysis.analysis_id}`,
                          latestAnalysis.analysis_id
                        );
                      }}
                      className="bg-[#F7F7F7] hover:bg-[#E5E5E5] text-[#111111] border border-[#E5E5E5] text-xs font-semibold px-3 py-2 rounded-lg whitespace-nowrap"
                    >
                      Export CSV
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs animate-stagger">
                <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3.5 rounded-lg">
                  <span className="text-[#707070] block">Fault Status</span>
                  <span className={`font-bold text-sm ${latestAnalysis.fault_detected ? 'text-[#D92332]' : 'text-[#111111]'}`}>
                    {latestAnalysis.fault_detected ? 'FAULT DETECTED' : 'NO FAULT'}
                  </span>
                </div>
                <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3.5 rounded-lg">
                  <span className="text-[#707070] block">Suspected Branch</span>
                  <span className="font-mono font-bold text-sm text-[#111111]">
                    {latestAnalysis.suspected_branch}
                  </span>
                </div>
                <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3.5 rounded-lg">
                  <span className="text-[#707070] block">Estimated Distance</span>
                  <span className="font-mono font-bold text-sm text-[#111111] tabular-nums">
                    {latestAnalysis.estimated_distance_km !== null ? `${latestAnalysis.estimated_distance_km} km` : '—'}
                  </span>
                </div>
                <div className="bg-[#F7F7F7] border border-[#E5E5E5] p-3.5 rounded-lg">
                  <span className="text-[#707070] block">Apparent Reactance (X_app)</span>
                  <span className="font-mono font-bold text-sm text-[#111111] tabular-nums">
                    {latestAnalysis.electrical_evidence.apparent_reactance_ohm} Ω
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-[#111111]">Phase RMS & Symmetrical Components</h3>
                  <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-4 text-xs space-y-2 font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[#707070]">V_rms (A / B / C):</span>
                      <span className="text-[#111111] font-semibold">
                        {latestAnalysis.electrical_evidence.v_rms.join(' / ')} V
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#707070]">I_rms (A / B / C):</span>
                      <span className="text-[#111111] font-semibold">
                        {latestAnalysis.electrical_evidence.i_rms.join(' / ')} A
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#707070]">V0 / V1 / V2:</span>
                      <span className="text-[#111111]">
                        {latestAnalysis.electrical_evidence.voltage_sequence.zero_seq_mag} /{' '}
                        {latestAnalysis.electrical_evidence.voltage_sequence.pos_seq_mag} /{' '}
                        {latestAnalysis.electrical_evidence.voltage_sequence.neg_seq_mag} V
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#707070]">I0 / I1 / I2:</span>
                      <span className="text-[#111111]">
                        {latestAnalysis.electrical_evidence.current_sequence.zero_seq_mag} /{' '}
                        {latestAnalysis.electrical_evidence.current_sequence.pos_seq_mag} /{' '}
                        {latestAnalysis.electrical_evidence.current_sequence.neg_seq_mag} A
                      </span>
                    </div>
                    {latestAnalysis.electrical_evidence.phase_angles_deg && (
                      <div className="pt-1.5 border-t border-[#E5E5E5] flex justify-between text-[11px]">
                        <span className="text-[#707070]">
                          Phase Angles ({latestAnalysis.measurement_quality?.phase_angles_measured ? 'Measured DFT' : 'Screening'}):
                        </span>
                        <span className="text-[#111111]">
                          {latestAnalysis.electrical_evidence.phase_angles_deg.va_deg ?? latestAnalysis.electrical_evidence.phase_angles_deg.va}° /{' '}
                          {latestAnalysis.electrical_evidence.phase_angles_deg.vb_deg ?? latestAnalysis.electrical_evidence.phase_angles_deg.vb}° /{' '}
                          {latestAnalysis.electrical_evidence.phase_angles_deg.vc_deg ?? latestAnalysis.electrical_evidence.phase_angles_deg.vc}°
                        </span>
                      </div>
                    )}
                    {latestAnalysis.electrical_evidence.symmetrical_components_note && (
                      <div className="pt-1 text-[11px] font-sans text-[#707070] leading-snug">
                        {latestAnalysis.electrical_evidence.symmetrical_components_note}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-[#111111]">Candidate Proximity Comparison</h3>
                  <div className="h-40 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={latestAnalysis.candidates}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                        <XAxis dataKey="branch_id" stroke="#707070" tick={{ fontSize: 10 }} />
                        <YAxis domain={[0, 100]} stroke="#707070" tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="heuristic_score" name="Proximity Score" fill="#D92332" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Dynamic Fault Location Topology Diagram */}
              {activeResultTopology && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#111111] flex items-center gap-1.5">
                        <MapPin className="h-4 w-4 text-[#D92332]" />
                        <span>Fault Location Network Diagram ({activeResultTopology.feeder_id})</span>
                      </h3>
                      <p className="text-[11px] text-[#707070]">
                        {latestAnalysis.fault_detected
                          ? 'Highlighted feeder path from substation to the suspected fault section. Click any candidate row or branch to inspect.'
                          : 'Balanced normal operating state across all feeder branches.'}
                      </p>
                    </div>
                    {onOpenNetworkModel && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectFeeder(latestAnalysis.feeder_id);
                          onOpenNetworkModel();
                        }}
                        className="text-xs font-semibold text-[#111111] hover:text-[#D92332] border border-[#E5E5E5] hover:border-[#D92332] bg-[#F7F7F7] px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1 transition-colors"
                      >
                        <span>Full Network View</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="relative bg-[#111111] border border-[#262626] rounded-xl overflow-hidden">
                    <svg className="w-full h-[250px] sm:h-[310px]" viewBox="0 0 920 440">
                      <defs>
                        <pattern id="analysis-grid-pattern" width="40" height="40" patternUnits="userSpaceOnUse">
                          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1F1F1F" strokeWidth="1" />
                        </pattern>
                      </defs>
                      <rect width="100%" height="100%" fill="url(#analysis-grid-pattern)" />

                      {(() => {
                        const nodeMap = new Map(activeResultTopology.nodes.map((n) => [n.id, n]));
                        const candidateRankMap = new Map(
                          latestAnalysis.candidates.map((c) => [c.branch_id, c])
                        );

                        return (
                          <>
                            {activeResultTopology.edges.map((edge) => {
                              const src = nodeMap.get(edge.source);
                              const tgt = nodeMap.get(edge.target);
                              if (!src || !tgt) return null;

                              const isFocused = focusedBranchId === edge.id;
                              const isUpstreamFlow =
                                faultFlowPath.includes(edge.source) && faultFlowPath.includes(edge.target);
                              const cand = candidateRankMap.get(edge.id);
                              const isSecondaryCandidate = Boolean(cand) && !isFocused;

                              const stroke = isFocused
                                ? '#D92332'
                                : isUpstreamFlow
                                ? '#D92332'
                                : isSecondaryCandidate
                                ? '#A3A3A3'
                                : '#404040';

                              const midX = (src.x + tgt.x) / 2;
                              const midY = (src.y + tgt.y) / 2;

                              return (
                                <g
                                  key={edge.id}
                                  className="cursor-pointer"
                                  onClick={() => {
                                    setFocusedBranchId(edge.id);
                                    setDiagramSelection({ type: 'edge', edge });
                                  }}
                                >
                                  <line
                                    x1={src.x}
                                    y1={src.y}
                                    x2={tgt.x}
                                    y2={tgt.y}
                                    stroke="transparent"
                                    strokeWidth={16}
                                  />
                                  <line
                                    x1={src.x}
                                    y1={src.y}
                                    x2={tgt.x}
                                    y2={tgt.y}
                                    stroke={stroke}
                                    strokeWidth={isFocused ? 5 : isUpstreamFlow ? 3 : 2}
                                    strokeDasharray={isFocused || isUpstreamFlow ? '7 4' : undefined}
                                    className={isUpstreamFlow ? 'animate-signal-flow' : undefined}
                                  />
                                  {isFocused && latestAnalysis.fault_detected && (
                                    <g transform={`translate(${midX}, ${midY})`}>
                                      <circle r={8} fill="#D92332" stroke="#FFFFFF" strokeWidth={2} />
                                      <rect
                                        x={-52}
                                        y={-30}
                                        width={104}
                                        height={18}
                                        rx={4}
                                        fill="#D92332"
                                        stroke="#FFFFFF"
                                        strokeWidth={1}
                                      />
                                      <text
                                        y={-18}
                                        textAnchor="middle"
                                        fill="#FFFFFF"
                                        fontSize="9.5"
                                        fontWeight="700"
                                        fontFamily="JetBrains Mono, monospace"
                                      >
                                        {cand ? `#${cand.rank} ` : ''}
                                        {edge.id}
                                      </text>
                                    </g>
                                  )}
                                  {!isFocused && (
                                    <text
                                      x={midX}
                                      y={midY - 7}
                                      textAnchor="middle"
                                      fill={isSecondaryCandidate ? '#D4D4D4' : '#737373'}
                                      fontSize="9.5"
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {edge.id}
                                    </text>
                                  )}
                                </g>
                              );
                            })}

                            {activeResultTopology.nodes.map((node) => {
                              const isSub = node.node_type === 'substation';
                              const isInFlow = faultFlowPath.includes(node.id);
                              const isSelected =
                                diagramSelection?.type === 'node' && diagramSelection.node?.id === node.id;

                              return (
                                <g
                                  key={node.id}
                                  transform={`translate(${node.x}, ${node.y})`}
                                  className="cursor-pointer"
                                  onClick={() => setDiagramSelection({ type: 'node', node })}
                                >
                                  {isSub ? (
                                    <rect
                                      x={-17}
                                      y={-17}
                                      width={34}
                                      height={34}
                                      rx={6}
                                      fill="#D92332"
                                      stroke="#FFFFFF"
                                      strokeWidth={2}
                                    />
                                  ) : (
                                    <circle
                                      r={13}
                                      fill={isSelected ? '#FFFFFF' : isInFlow ? '#D92332' : '#191919'}
                                      stroke={isSelected ? '#D92332' : '#FFFFFF'}
                                      strokeWidth={isSelected ? 3 : 1.6}
                                    />
                                  )}
                                  <text
                                    y={3.5}
                                    textAnchor="middle"
                                    fill={isSelected ? '#111111' : '#FFFFFF'}
                                    fontSize="9"
                                    fontWeight="700"
                                    fontFamily="JetBrains Mono, monospace"
                                  >
                                    {node.id.slice(0, 6)}
                                  </text>
                                  <text
                                    y={26}
                                    textAnchor="middle"
                                    fill="#D4D4D4"
                                    fontSize="9.5"
                                    fontWeight="500"
                                  >
                                    {node.label}
                                  </text>
                                </g>
                              );
                            })}
                          </>
                        );
                      })()}
                    </svg>

                    <div className="bg-[#191919] border-t border-[#262626] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#D4D4D4]">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-sm bg-[#D92332] inline-block" />
                          <span>{latestAnalysis.fault_detected ? 'Fault Path & Location' : 'Substation'}</span>
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full border border-white bg-[#191919] inline-block" />
                          <span>Bus / Load</span>
                        </span>
                      </div>

                      <div className="font-mono text-white">
                        {diagramSelection?.type === 'edge' && diagramSelection.edge ? (
                          <span>
                            {diagramSelection.edge.id}: {diagramSelection.edge.source} → {diagramSelection.edge.target} ·{' '}
                            {diagramSelection.edge.length_km} km · X1={diagramSelection.edge.x1_ohm} Ω
                          </span>
                        ) : diagramSelection?.type === 'node' && diagramSelection.node ? (
                          <span>
                            {diagramSelection.node.label} ({diagramSelection.node.voltage_kv} kV) ·{' '}
                            {diagramSelection.node.cumulative_distance_km} km from source
                          </span>
                        ) : focusedBranchId && latestAnalysis.fault_detected ? (
                          <span>
                            Focused: {focusedBranchId}
                            {latestAnalysis.estimated_distance_km !== null
                              ? ` · Est. ${latestAnalysis.estimated_distance_km} km`
                              : ''}
                          </span>
                        ) : (
                          <span>Click any bus or branch to inspect</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {latestAnalysis.candidates.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#111111]">Ranked Candidate Fault Sections</h3>
                    <span className="text-[11px] text-[#707070]">Click a row to highlight on diagram</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E5E5] text-[#707070]">
                          <th className="py-2 pr-3">Rank</th>
                          <th className="py-2 px-3">Branch</th>
                          <th className="py-2 px-3">From → To</th>
                          <th className="py-2 px-3 text-right">Dist (km)</th>
                          <th className="py-2 px-3 text-right">ΔX (Ω)</th>
                          <th className="py-2 px-3 text-right">Score</th>
                          <th className="py-2 pl-3">Engineering Rationale</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5]">
                        {latestAnalysis.candidates.map((c) => {
                          const isFocused = focusedBranchId === c.branch_id;
                          return (
                            <tr
                              key={c.branch_id}
                              onClick={() => {
                                setFocusedBranchId(c.branch_id);
                                const matchedEdge = activeResultTopology?.edges.find((e) => e.id === c.branch_id);
                                if (matchedEdge) {
                                  setDiagramSelection({ type: 'edge', edge: matchedEdge });
                                }
                              }}
                              className={`cursor-pointer transition-colors ${
                                isFocused ? 'bg-[#FDF2F2]' : 'hover:bg-[#F7F7F7]'
                              }`}
                            >
                              <td className="py-2.5 pr-3 font-mono font-bold text-[#D92332]">#{c.rank}</td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-[#111111]">{c.branch_id}</td>
                              <td className="py-2.5 px-3 font-mono text-[#707070]">
                                {c.from_bus} → {c.to_bus}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                {c.distance_from_substation_km}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                {c.impedance_mismatch_ohm}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                                {c.heuristic_score}/100
                              </td>
                              <td className="py-2.5 pl-3 text-[#707070]">{c.rationale}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {latestAnalysis.ranking_score_note && (
                    <p className="text-[11px] text-[#707070]">{latestAnalysis.ranking_score_note}</p>
                  )}
                </div>
              )}

              {/* OpenDSS Multi-Bus Candidate Comparison & FLITC / Provenance Transparency */}
              {(latestAnalysis.opendss_comparison || latestAnalysis.flitc_adapter || latestAnalysis.provenance || (latestAnalysis.limitations && latestAnalysis.limitations.length > 0)) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#E5E5E5] text-xs">
                  {latestAnalysis.opendss_comparison && (
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#111111]">Power Flow Candidate Verification</span>
                        <span className="font-mono text-[11px] text-[#D92332] font-semibold">
                          {latestAnalysis.opendss_comparison.engine_available ? 'OpenDSS Active' : 'Unavailable'}
                        </span>
                      </div>
                      {latestAnalysis.opendss_comparison.candidate_simulations &&
                      latestAnalysis.opendss_comparison.candidate_simulations.length > 0 ? (
                        <div className="space-y-1.5 font-mono text-[11px]">
                          {latestAnalysis.opendss_comparison.candidate_simulations.slice(0, 5).map((sim) => (
                            <div
                              key={`${sim.branch_id}-${sim.fault_bus}`}
                              className="flex items-center justify-between bg-white border border-[#E5E5E5] rounded px-2.5 py-1.5"
                            >
                              <span className="text-[#111111]">
                                {sim.branch_id} (Bus {sim.fault_bus})
                              </span>
                              <span className="text-[#707070] tabular-nums">
                                {sim.converged
                                  ? `Min ${sim.post_fault_min_pu ?? '—'} pu · Err ${sim.combined_mismatch ?? sim.match_error ?? '—'}`
                                  : 'Not solved'}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[#707070] leading-snug">
                          {latestAnalysis.opendss_comparison.error || latestAnalysis.opendss_comparison.data_origin}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#111111]">Evidence Provenance & Signal Adapter</span>
                      <span className="font-mono text-[11px] text-[#111111] font-semibold">
                        {latestAnalysis.flitc_adapter?.trained_cnn_available ? 'FLITC CNN Active' : 'Signal Physics'}
                      </span>
                    </div>

                    {latestAnalysis.provenance && (
                      <div className="space-y-1 text-[11px] text-[#111111]">
                        {latestAnalysis.provenance.measured && (
                          <div><strong className="text-[#707070]">Measured:</strong> {latestAnalysis.provenance.measured}</div>
                        )}
                        {latestAnalysis.provenance.calculated && (
                          <div><strong className="text-[#707070]">Calculated:</strong> {latestAnalysis.provenance.calculated}</div>
                        )}
                        {latestAnalysis.provenance.simulated && (
                          <div><strong className="text-[#707070]">Simulated:</strong> {latestAnalysis.provenance.simulated}</div>
                        )}
                        {latestAnalysis.provenance.estimated && (
                          <div><strong className="text-[#707070]">Estimated:</strong> {latestAnalysis.provenance.estimated}</div>
                        )}
                      </div>
                    )}

                    {latestAnalysis.flitc_adapter?.note && (
                      <div className="text-[11px] text-[#707070] border-t border-[#E5E5E5] pt-2 leading-snug">
                        {latestAnalysis.flitc_adapter.note}
                      </div>
                    )}

                    {latestAnalysis.limitations && latestAnalysis.limitations.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#707070] border-t border-[#E5E5E5] pt-2">
                        {latestAnalysis.limitations.map((lim, i) => (
                          <li key={i}>{lim}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-[#E5E5E5] rounded-xl p-10 text-center space-y-2 animate-card-in">
              <Cpu className="h-8 w-8 text-[#D92332] mx-auto" />
              <div className="text-sm font-bold text-[#111111]">Ready for Fault Analysis</div>
              <p className="text-xs text-[#707070] max-w-md mx-auto">
                Configure electrical measurements or upload a CSV/Excel waveform file on the left to run the fault location analysis.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
