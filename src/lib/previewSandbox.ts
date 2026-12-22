import {
  AuditLogEntry,
  DataSourceRecord,
  FaultAnalysisResult,
  FeederTopology,
  MeasurementSample,
  OpenDSSSimulationResult,
  ReportRecord,
} from '../types/grid';
import { REFERENCE_TOPOLOGIES } from '../data/referenceFeeders';

/**
 * Pure client-side sandbox engine used strictly in Bypass / Preview Test Mode.
 * Makes zero authenticated network calls and never touches Supabase or backend secrets.
 */

export function createPreviewSeedData(): {
  events: FaultAnalysisResult[];
  dataSources: DataSourceRecord[];
  reports: ReportRecord[];
  auditLogs: AuditLogEntry[];
} {
  const now = Date.now();
  const t1 = new Date(now - 38 * 60 * 1000).toISOString();
  const t2 = new Date(now - 14 * 60 * 1000).toISOString();

  const ev1: FaultAnalysisResult = {
    analysis_id: 'FLT-PRV-101',
    feeder_id: 'IEEE-13',
    fault_detected: true,
    fault_type: 'Single Line-to-Ground (Phase A)',
    suspected_branch: 'L-670-671',
    estimated_distance_km: 1.18,
    distance_method: 'Preview Sandbox · Reactance + Topology Screening',
    ranking_score_note: 'Local preview topology screening based on branch cumulative reactance.',
    measurement_quality: {
      valid: true,
      completeness_pct: 100,
      input_mode: 'Preview Sandbox Input',
      phase_angles_measured: false,
    },
    electrical_evidence: {
      v_rms: [85.0, 230.0, 230.0],
      i_rms: [480.0, 15.0, 15.0],
      phase_angles_deg: { va_deg: 0, vb_deg: -120, vc_deg: 120 },
      symmetrical_components_note: 'Elevated zero-sequence and Phase A current indicate SLG-A fault.',
      voltage_sequence: { zero_seq_mag: 48.3, pos_seq_mag: 181.7, neg_seq_mag: 48.3 },
      current_sequence: { zero_seq_mag: 155.0, pos_seq_mag: 170.0, neg_seq_mag: 155.0 },
      apparent_impedance_ohm: 0.96,
      apparent_reactance_ohm: 0.89,
    },
    cwt_summary: { dominant_band: 'Preview Screening', transient_energy_index: 4.2 },
    candidates: [
      {
        rank: 1,
        branch_id: 'L-670-671',
        from_bus: '670',
        to_bus: '671',
        distance_from_substation_km: 1.18,
        impedance_mismatch_ohm: 0.05,
        heuristic_score: 94,
        rationale: 'Closest positive-sequence reactance match along main IEEE-13 trunk.',
      },
      {
        rank: 2,
        branch_id: 'L-632-670',
        from_bus: '632',
        to_bus: '670',
        distance_from_substation_km: 0.88,
        impedance_mismatch_ohm: 0.21,
        heuristic_score: 79,
        rationale: 'Upstream feeder trunk section immediately preceding Bus 670.',
      },
    ],
    engine_statuses: [
      { component: 'Preview Signal Analyzer', status: 'Active', detail: 'Client-side sandbox active' },
      { component: 'Topology Impedances', status: 'Active', detail: 'IEEE-13 & EEU-AA-F01 loaded' },
    ],
    duration_ms: 42,
    data_origin: 'Preview Sandbox Simulation',
    created_at: t1,
  };

  const ev2: FaultAnalysisResult = {
    analysis_id: 'FLT-PRV-102',
    feeder_id: 'EEU-AA-F01',
    fault_detected: true,
    fault_type: 'Line-to-Line (B-C)',
    suspected_branch: 'AA-BR-03',
    estimated_distance_km: 4.85,
    distance_method: 'Preview Sandbox · Reactance + Topology Screening',
    ranking_score_note: 'Local preview topology screening based on EEU-AA-F01 trunk parameters.',
    measurement_quality: {
      valid: true,
      completeness_pct: 100,
      input_mode: 'Preview Uploaded Sample',
      phase_angles_measured: false,
    },
    electrical_evidence: {
      v_rms: [230.0, 112.0, 116.0],
      i_rms: [14.0, 420.0, 415.0],
      phase_angles_deg: { va_deg: 0, vb_deg: -120, vc_deg: 120 },
      symmetrical_components_note: 'High negative-sequence current across Phases B & C with low I0.',
      voltage_sequence: { zero_seq_mag: 1.4, pos_seq_mag: 152.3, neg_seq_mag: 76.8 },
      current_sequence: { zero_seq_mag: 2.1, pos_seq_mag: 245.6, neg_seq_mag: 231.9 },
      apparent_impedance_ohm: 1.88,
      apparent_reactance_ohm: 1.79,
    },
    cwt_summary: { dominant_band: 'Preview Screening', transient_energy_index: 3.7 },
    candidates: [
      {
        rank: 1,
        branch_id: 'AA-BR-03',
        from_bus: 'AA-BUS-102',
        to_bus: 'AA-BUS-103',
        distance_from_substation_km: 4.85,
        impedance_mismatch_ohm: 0.11,
        heuristic_score: 91,
        rationale: 'Primary trunk section matching B-C loop reactance on EEU Addis Central F01.',
      },
    ],
    engine_statuses: [
      { component: 'Preview Signal Analyzer', status: 'Active', detail: 'Client-side sandbox active' },
    ],
    duration_ms: 36,
    data_origin: 'Preview Sandbox Simulation',
    created_at: t2,
  };

  const dataSources: DataSourceRecord[] = [
    {
      id: 'DS-PRV-102',
      file_name: 'eeu_f01_bc_preview_sample.csv',
      file_type: 'CSV',
      feeder_id: 'EEU-AA-F01',
      rows_count: 160,
      validation_status: 'Validated (Preview)',
      source_kind: 'Preview Sandbox Dataset',
      uploaded_at: t2,
    },
  ];

  const reports: ReportRecord[] = [
    {
      report_id: 'RPT-PRV-102',
      analysis_id: ev2.analysis_id,
      title: `${ev2.feeder_id} — ${ev2.fault_type}`,
      feeder_id: ev2.feeder_id,
      suspected_branch: ev2.suspected_branch,
      estimated_distance_km: ev2.estimated_distance_km,
      persisted_to_supabase: false,
      created_at: t2,
    },
    {
      report_id: 'RPT-PRV-101',
      analysis_id: ev1.analysis_id,
      title: `${ev1.feeder_id} — ${ev1.fault_type}`,
      feeder_id: ev1.feeder_id,
      suspected_branch: ev1.suspected_branch,
      estimated_distance_km: ev1.estimated_distance_km,
      persisted_to_supabase: false,
      created_at: t1,
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'AUD-PRV-1',
      actor_id: null,
      actor_email: 'preview@eeu.local',
      actor_name: 'Preview Tester',
      module: 'Auth',
      action: 'PREVIEW_SESSION_OPENED',
      target_id: null,
      details: 'Opened isolated client-side preview workspace (no server secrets or database access)',
      created_at: new Date().toISOString(),
    },
  ];

  return { events: [ev2, ev1], dataSources, reports, auditLogs };
}

function rmsFromSeries(values: number[]): number {
  if (values.length === 0) return 0;
  const meanSq = values.reduce((acc, v) => acc + v * v, 0) / values.length;
  return Number(Math.sqrt(meanSq).toFixed(2));
}

export function computePreviewFaultAnalysis(params: {
  feederId: string;
  topology?: FeederTopology;
  nominalKv: number;
  faultResistanceOhm?: number;
  va: number;
  vb: number;
  vc: number;
  ia: number;
  ib: number;
  ic: number;
  samples?: MeasurementSample[];
  mode: 'manual' | 'upload';
}): FaultAnalysisResult {
  const topo = params.topology || REFERENCE_TOPOLOGIES[params.feederId] || REFERENCE_TOPOLOGIES['IEEE-13'];

  const useSamples = Array.isArray(params.samples) && params.samples.length > 0;
  const vRms = useSamples
    ? [
        rmsFromSeries(params.samples!.map((s) => s.va)),
        rmsFromSeries(params.samples!.map((s) => s.vb)),
        rmsFromSeries(params.samples!.map((s) => s.vc)),
      ]
    : [Math.abs(params.va), Math.abs(params.vb), Math.abs(params.vc)];

  const iRms = useSamples
    ? [
        rmsFromSeries(params.samples!.map((s) => s.ia)),
        rmsFromSeries(params.samples!.map((s) => s.ib)),
        rmsFromSeries(params.samples!.map((s) => s.ic)),
      ]
    : [Math.abs(params.ia), Math.abs(params.ib), Math.abs(params.ic)];

  const maxI = Math.max(...iRms, 1);
  const minV = Math.min(...vRms);
  const meanV = (vRms[0] + vRms[1] + vRms[2]) / 3 || 1;
  const faultDetected = maxI > 60 || minV < meanV * 0.8;

  let faultType = 'Normal / No Fault Detected';
  if (faultDetected) {
    const highA = iRms[0] > 80;
    const highB = iRms[1] > 80;
    const highC = iRms[2] > 80;
    if (highA && highB && highC) faultType = 'Three-Phase Fault (ABC)';
    else if (highA && highB) faultType = 'Line-to-Line (A-B)';
    else if (highB && highC) faultType = 'Line-to-Line (B-C)';
    else if (highA && highC) faultType = 'Line-to-Line (A-C)';
    else if (highA) faultType = 'Single Line-to-Ground (Phase A)';
    else if (highB) faultType = 'Single Line-to-Ground (Phase B)';
    else if (highC) faultType = 'Single Line-to-Ground (Phase C)';
    else faultType = 'Undervoltage Disturbance';
  }

  const faultIdx = iRms.indexOf(Math.max(...iRms));
  const vLoop = Math.max(vRms[faultIdx] || meanV, 1);
  const iLoop = Math.max(iRms[faultIdx] || 1, 1);
  const zApp = Number((vLoop / iLoop).toFixed(3));
  const rf = Number(params.faultResistanceOhm ?? 0);
  const xApp = Number(Math.max(0.05, zApp * 0.88 - Math.min(rf * 0.02, zApp * 0.25)).toFixed(3));

  const nodeById = new Map(topo.nodes.map((n) => [n.id, n]));
  const ranked = topo.edges
    .map((edge) => {
      const targetNode = nodeById.get(edge.target);
      const cumX = Number(targetNode?.cumulative_x1_ohm ?? edge.x1_ohm ?? 0.5);
      const cumDist = Number(targetNode?.cumulative_distance_km ?? edge.length_km ?? 0.5);
      const mismatch = Number(Math.abs(cumX - xApp).toFixed(3));
      const score = Math.max(35, Math.min(98, Math.round(100 - mismatch * 35)));
      return {
        edge,
        cumDist: Number(cumDist.toFixed(3)),
        mismatch,
        score,
      };
    })
    .sort((a, b) => a.mismatch - b.mismatch)
    .slice(0, 5)
    .map((item, idx) => ({
      rank: idx + 1,
      branch_id: item.edge.id,
      from_bus: item.edge.source,
      to_bus: item.edge.target,
      distance_from_substation_km: item.cumDist,
      impedance_mismatch_ohm: item.mismatch,
      heuristic_score: item.score,
      rationale:
        idx === 0
          ? `Closest positive-sequence reactance match (ΔX=${item.mismatch} Ω) on ${topo.feeder_id}.`
          : `Alternative candidate branch within ΔX=${item.mismatch} Ω on ${topo.feeder_id}.`,
    }));

  const top = ranked[0];
  const idSuffix = Math.random().toString(36).slice(2, 7).toUpperCase();

  return {
    analysis_id: `FLT-PRV-${idSuffix}`,
    feeder_id: topo.feeder_id,
    fault_detected: faultDetected,
    fault_type: faultType,
    suspected_branch: faultDetected ? top?.branch_id || topo.edges[0]?.id || '—' : 'None (Healthy)',
    estimated_distance_km: faultDetected && top ? top.distance_from_substation_km : null,
    distance_method: 'Preview Sandbox · Local Topology Reactance Estimate',
    ranking_score_note: 'Calculated locally in Preview Test Mode without sending data to protected servers.',
    measurement_quality: {
      valid: true,
      completeness_pct: 100,
      input_mode: params.mode === 'upload' ? 'Preview File Upload' : 'Preview Manual Phasor',
      phase_angles_measured: false,
    },
    electrical_evidence: {
      v_rms: vRms.map((v) => Number(v.toFixed(2))),
      i_rms: iRms.map((i) => Number(i.toFixed(2))),
      phase_angles_deg: { va_deg: 0, vb_deg: -120, vc_deg: 120 },
      symmetrical_components_note: faultDetected
        ? `Preview screening detected ${faultType} (${params.nominalKv} kV base).`
        : 'Balanced operating magnitudes within healthy tolerance.',
      voltage_sequence: {
        zero_seq_mag: Number(((Math.max(...vRms) - Math.min(...vRms)) / 3).toFixed(2)),
        pos_seq_mag: Number(meanV.toFixed(2)),
        neg_seq_mag: Number(((Math.max(...vRms) - Math.min(...vRms)) * 0.33).toFixed(2)),
      },
      current_sequence: {
        zero_seq_mag: Number(((Math.max(...iRms) - Math.min(...iRms)) * 0.33).toFixed(2)),
        pos_seq_mag: Number(((iRms[0] + iRms[1] + iRms[2]) / 3).toFixed(2)),
        neg_seq_mag: Number(((Math.max(...iRms) - Math.min(...iRms)) * 0.31).toFixed(2)),
      },
      apparent_impedance_ohm: zApp,
      apparent_reactance_ohm: xApp,
    },
    cwt_summary: { dominant_band: 'Preview Sandbox', transient_energy_index: faultDetected ? 4.1 : 0.4 },
    candidates: faultDetected ? ranked : [],
    engine_statuses: [
      { component: 'Preview Sandbox Engine', status: 'Active', detail: 'Isolated browser execution' },
    ],
    duration_ms: 28,
    data_origin: 'Preview Sandbox Simulation',
    created_at: new Date().toISOString(),
  };
}

export function computePreviewOpenDSS(params: {
  feederId: string;
  topology?: FeederTopology;
  faultBus: string;
  faultType: string;
  faultResistanceOhm: number;
  measurementBus?: string;
}): OpenDSSSimulationResult {
  const topo = params.topology || REFERENCE_TOPOLOGIES[params.feederId] || REFERENCE_TOPOLOGIES['IEEE-13'];
  const faultNode = topo.nodes.find((n) => n.id === params.faultBus) || topo.nodes[topo.nodes.length - 1];
  const faultDist = Math.max(0.1, Number(faultNode?.cumulative_distance_km || 1.0));
  const faultCurrentBase = Math.max(180, Math.round(2800 / (1 + params.faultResistanceOhm * 0.25 + faultDist * 0.4)));

  const busVoltages = topo.nodes.slice(0, 12).map((n) => {
    const distDiff = Math.abs((n.cumulative_distance_km || 0) - faultDist);
    const sag = Math.max(0.15, 0.78 - distDiff * 0.14);
    const affectedV = Number(Math.max(0.12, 1.0 - sag).toFixed(3));
    const healthyV = 0.992;

    const isA = params.faultType.includes('A') || params.faultType === 'THREE_PHASE' || params.faultType.includes('AB') || params.faultType.includes('AC');
    const isB = params.faultType.includes('B') || params.faultType === 'THREE_PHASE' || params.faultType.includes('AB') || params.faultType.includes('BC');
    const isC = params.faultType.includes('C') || params.faultType === 'THREE_PHASE' || params.faultType.includes('BC') || params.faultType.includes('AC');

    const pu_v1 = n.node_type === 'substation' ? 1.0 : isA ? affectedV : healthyV;
    const pu_v2 = n.node_type === 'substation' ? 1.0 : isB ? affectedV : healthyV;
    const pu_v3 = n.node_type === 'substation' ? 1.0 : isC ? affectedV : healthyV;

    return {
      bus: n.id,
      base_kv: n.voltage_kv,
      pu_v1,
      pu_v2,
      pu_v3,
      min_pu: Number(Math.min(pu_v1, pu_v2, pu_v3).toFixed(3)),
    };
  });

  const postMin = Math.min(...busVoltages.map((b) => b.min_pu));

  return {
    simulation_id: `SIM-PRV-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    feeder_id: topo.feeder_id,
    circuit_id: topo.feeder_id,
    engine_available: true,
    converged: true,
    fault_bus: params.faultBus,
    fault_type: params.faultType,
    fault_resistance_ohm: params.faultResistanceOhm,
    measurement_bus: params.measurementBus || topo.nodes[0]?.id,
    pre_fault_min_pu: 0.988,
    post_fault_min_pu: Number(postMin.toFixed(3)),
    fault_current_amps: [
      params.faultType.includes('A') || params.faultType === 'THREE_PHASE' ? faultCurrentBase : 14,
      params.faultType.includes('B') || params.faultType === 'THREE_PHASE' ? faultCurrentBase : 14,
      params.faultType.includes('C') || params.faultType === 'THREE_PHASE' ? faultCurrentBase : 14,
    ],
    bus_voltages: busVoltages,
    data_origin: 'Preview Sandbox Power Flow Estimate (No Server Secrets Exposed)',
  };
}
