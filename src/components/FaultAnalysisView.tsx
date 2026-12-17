import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Download,
  FileSpreadsheet,
  Lock,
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
  OpenDSSSimulationResult,
  UserPermissions,
} from '../types/grid';
import { apiConfig, gridApi } from '../lib/api';
import { DEMO_WAVEFORM } from '../data/demonstrationFixtures';
import { downloadFaultEventsCsv, exportFaultReportPdf } from '../lib/exportUtils';
import { SelectDropdown } from './SelectDropdown';

interface FaultAnalysisViewProps {
  feeders: FeederSummary[];
  selectedFeederId: string;
  onSelectFeeder: (id: string) => void;
  topology?: FeederTopology;
  backendConnected: boolean;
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
  backendConnected,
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

  const dssBusOptions = (
    topology?.feeder_id === 'IEEE-13' && topology.nodes.length > 0
      ? topology.nodes
          .filter((n) => n.id !== 'SourceBus' && n.id !== 'RG60')
          .map((n) => ({
            value: n.id,
            label: `Bus ${n.id}`,
            sublabel: `${n.label} (${n.voltage_kv} kV)`,
          }))
      : ['632', '633', '634', '645', '646', '670', '671', '675', '680', '692'].map((b) => ({
          value: b,
          label: `Bus ${b}`,
        }))
  );

  const faultTypeOptions = [
    { value: 'SLG_A', label: 'Single Line-to-Ground (Phase A)', sublabel: 'Phase A earth fault' },
    { value: 'SLG_B', label: 'Single Line-to-Ground (Phase B)', sublabel: 'Phase B earth fault' },
    { value: 'SLG_C', label: 'Single Line-to-Ground (Phase C)', sublabel: 'Phase C earth fault' },
    { value: 'LL_AB', label: 'Line-to-Line (A-B)', sublabel: 'Phase-to-phase short circuit' },
    { value: 'LL_BC', label: 'Line-to-Line (B-C)', sublabel: 'Phase-to-phase short circuit' },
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
  const [waveformSamples, setWaveformSamples] = useState<MeasurementSample[]>(DEMO_WAVEFORM);

  const manualWaveform = useMemo(
    () => synthesizeThreePhaseWaveform(va, vb, vc, ia, ib, ic),
    [va, vb, vc, ia, ib, ic]
  );

  const displayedWaveform = inputMode === 'upload' ? waveformSamples : manualWaveform;

  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadPreviewCount, setUploadPreviewCount] = useState<number>(0);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [dssBus, setDssBus] = useState<string>('671');
  const [dssFaultType, setDssFaultType] = useState<string>('SLG_A');
  const [dssResistance, setDssResistance] = useState<number>(5.0);
  const [dssLoading, setDssLoading] = useState<boolean>(false);
  const [dssResult, setDssResult] = useState<OpenDSSSimulationResult | null>(null);

  const [jobStatus, setJobStatus] = useState<FaultJobStatus | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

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

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setValidationError(null);
    setUploadedFile(null);
    setUploadPreviewCount(0);

    const file = e.target.files?.[0];
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      setValidationError('Unsupported file extension. Upload a .csv, .xlsx, or .xls measurement file.');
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

    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      setUploadedFile(file);
      setUploadPreviewCount(-1);
      return;
    }

    try {
      const text = await file.text();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      if (lines.length < 2) {
        setValidationError('CSV must contain a header row and at least one measurement row.');
        return;
      }

      const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
      const findIdx = (a: string, b: string) => {
        const i = headers.indexOf(a);
        return i !== -1 ? i : headers.indexOf(b);
      };

      const idxVa = findIdx('va', 'voltage_a');
      const idxVb = findIdx('vb', 'voltage_b');
      const idxVc = findIdx('vc', 'voltage_c');
      const idxIa = findIdx('ia', 'current_a');
      const idxIb = findIdx('ib', 'current_b');
      const idxIc = findIdx('ic', 'current_c');
      const idxT = findIdx('time_ms', 'time');

      if ([idxVa, idxVb, idxVc, idxIa, idxIb, idxIc].some((idx) => idx === -1)) {
        setValidationError(
          'Missing required columns. Include Va, Vb, Vc, Ia, Ib, Ic (or voltage_a..c, current_a..c).'
        );
        return;
      }

      const parsed: MeasurementSample[] = [];
      for (let r = 1; r < Math.min(lines.length, 201); r++) {
        const cols = lines[r].split(',').map((c) => Number(c.trim().replace(/^"|"$/g, '')));
        const sample: MeasurementSample = {
          time_ms: idxT !== -1 && Number.isFinite(cols[idxT]) ? cols[idxT] : (r - 1) * (1000 / samplingRateHz),
          va: cols[idxVa],
          vb: cols[idxVb],
          vc: cols[idxVc],
          ia: cols[idxIa],
          ib: cols[idxIb],
          ic: cols[idxIc],
        };
        if (Object.values(sample).some((v) => !Number.isFinite(v))) {
          setValidationError(`Invalid or missing numeric measurement on row ${r + 1}.`);
          return;
        }
        parsed.push(sample);
      }

      setWaveformSamples(parsed);
      setUploadedFile(file);
      setUploadPreviewCount(lines.length - 1);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to parse CSV file.');
    }
  };

  const downloadSampleCsv = () => {
    const header = 'time_ms,Va,Vb,Vc,Ia,Ib,Ic\n';
    const body = DEMO_WAVEFORM.map((s) => `${s.time_ms},${s.va},${s.vb},${s.vc},${s.ia},${s.ib},${s.ic}`).join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gridsight_sample_measurements.csv';
    a.click();
    URL.revokeObjectURL(url);
    onAuditLog('Fault Analysis', 'SAMPLE_CSV_DOWNLOADED', 'Downloaded sample three-phase waveform CSV template');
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

    if (!apiConfig.configured || !backendConnected) {
      setSubmitError(
        'Analysis service is currently unavailable. Please verify that the calculation server is connected.'
      );
      return;
    }

    setSubmitting(true);
    setJobStatus(null);

    try {
      if (inputMode === 'upload') {
        if (!uploadedFile) {
          setSubmitError('Please select a valid CSV or Excel measurement file first.');
          setSubmitting(false);
          return;
        }
        const uploadRes = await gridApi.uploadMeasurementFile(uploadedFile, selectedFeederId, samplingRateHz);
        onAnalysisComplete(uploadRes.data, 'upload', {
          fileName: uploadedFile.name,
          fileType: uploadedFile.name.toLowerCase().endsWith('.csv') ? 'CSV' : 'Excel',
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
      });

      let finished = false;
      while (!finished) {
        const status = await gridApi.getFaultJob(job_id);
        setJobStatus(status);
        if (status.status === 'completed' && status.result) {
          onAnalysisComplete(status.result, 'manual');
          finished = true;
        } else if (status.status === 'failed') {
          throw new Error(status.error || 'Fault analysis job failed.');
        } else {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Fault analysis execution failed.');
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
    if (!apiConfig.configured || !backendConnected) {
      setSubmitError('Power flow analysis service is required to run circuit simulations.');
      return;
    }
    setDssLoading(true);
    setDssResult(null);
    try {
      const res = await gridApi.runOpenDSS({
        circuit_id: 'IEEE13Nodeckt',
        fault_bus: dssBus,
        fault_type: dssFaultType,
        fault_resistance_ohm: dssResistance,
      });
      setDssResult(res);
      onAuditLog(
        'OpenDSS',
        'OPENDSS_SIM_EXECUTED',
        `Solved IEEE13Nodeckt fault at Bus ${dssBus} (${dssFaultType}, Rf=${dssResistance}Ω)`,
        `BUS-${dssBus}`
      );
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'OpenDSS request failed.');
    } finally {
      setDssLoading(false);
    }
  };

  return (
    <div className="space-y-6 animate-enter">
      {/* Analysis Service Notice */}
      {(!apiConfig.configured || !backendConnected) && (
        <div className="bg-[#FDF2F2] border border-[#F5C2C7] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs animate-card-in">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-[#D92332] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-[#B91C2B] block">
                Analysis Service Not Connected
              </span>
              <span className="text-[#111111]">
                Connect the GridSight AI analysis service to execute server-side fault calculations and circuit power flow checks.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={downloadSampleCsv}
            className="bg-white border border-[#E5E5E5] hover:border-[#111111] text-[#111111] font-semibold px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-colors"
          >
            Download Sample CSV
          </button>
        </div>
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
              { id: 'upload', label: 'Spreadsheet' },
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
                <span>Include IEEE-13 power flow verification</span>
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
              <div className="border-2 border-dashed border-[#E5E5E5] rounded-xl p-5 text-center space-y-2 bg-[#F7F7F7]">
                <FileSpreadsheet className="h-8 w-8 text-[#D92332] mx-auto" />
                <div className="text-xs font-semibold text-[#111111]">Upload CSV or Excel Measurements</div>
                <p className="text-[11px] text-[#707070]">Required columns: Va, Vb, Vc, Ia, Ib, Ic</p>
                {permissions.upload_data_sources ? (
                  <label className="inline-flex items-center gap-1.5 bg-[#111111] hover:bg-[#191919] text-white text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Select File</span>
                    <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFileChange} className="hidden" />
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
                    {uploadPreviewCount >= 0
                      ? `Validated ${uploadPreviewCount} CSV measurement rows`
                      : 'Excel workbook ready for server validation'}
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
                Run power flow and fault simulation on the IEEE 13-Node distribution feeder.
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#111111] block mb-1">Fault Bus (IEEE-13)</label>
                <SelectDropdown
                  ariaLabel="Fault Bus (IEEE-13)"
                  value={dssBus}
                  options={dssBusOptions}
                  onChange={setDssBus}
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
                disabled={dssLoading || !permissions.run_opendss_sim}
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
                    IEEE-13 Power Flow Simulation Results
                  </h2>
                  <p className="text-xs text-[#707070]">{dssResult.data_origin}</p>
                </div>
                <span className="text-xs font-mono font-semibold text-[#111111]">
                  Bus {dssResult.fault_bus} · {dssResult.fault_type} · {dssResult.fault_resistance_ohm} Ω
                </span>
              </div>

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

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#111111]">Ranked Candidate Fault Sections</h3>
                  <span className="text-[11px] text-[#707070]">{latestAnalysis.ranking_score_note}</span>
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
                      {latestAnalysis.candidates.map((c) => (
                        <tr key={c.branch_id}>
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
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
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
