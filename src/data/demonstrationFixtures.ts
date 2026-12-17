import {
  FeederSummary,
  FeederTopology,
  FaultAnalysisResult,
  DataSourceRecord,
  ReportRecord,
  MeasurementSample,
} from '../types/grid';

export const DEMO_FEEDERS: FeederSummary[] = [
  {
    feeder_id: 'IEEE-13',
    feeder_name: 'IEEE 13-Node Feeder (4.16 kV)',
    model_source: 'Standard IEEE Distribution Circuit',
    is_demonstration_fixture: true,
    source_node: 'SourceBus',
    node_count: 14,
    branch_count: 13,
    total_length_km: 2.28,
  },
  {
    feeder_id: 'EEU-AA-F01',
    feeder_name: 'EEU Addis Central Feeder F01 (15 kV)',
    model_source: 'EEU Reference Distribution Topology',
    is_demonstration_fixture: true,
    source_node: 'AA-SUB-01',
    node_count: 9,
    branch_count: 8,
    total_length_km: 12.3,
  },
];

export const DEMO_TOPOLOGIES: Record<string, FeederTopology> = {
  'IEEE-13': {
    feeder_id: 'IEEE-13',
    feeder_name: 'IEEE 13-Node Feeder (4.16 kV)',
    model_source: 'IEEE 13-Node Circuit Model',
    is_demonstration_fixture: true,
    nodes: [
      { id: 'SourceBus', label: 'Source 115kV', node_type: 'substation', feeder_id: 'IEEE-13', voltage_kv: 115, x: 60, y: 220, cumulative_distance_km: 0, cumulative_x1_ohm: 0 },
      { id: '650', label: 'Substation Bus 650', node_type: 'substation', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 170, y: 220, cumulative_distance_km: 0.05, cumulative_x1_ohm: 0.14 },
      { id: 'RG60', label: 'Regulator RG60', node_type: 'regulator', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 260, y: 220, cumulative_distance_km: 0.07, cumulative_x1_ohm: 0.16 },
      { id: '632', label: 'Primary Bus 632', node_type: 'junction', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 400, y: 220, cumulative_distance_km: 0.68, cumulative_x1_ohm: 0.55 },
      { id: '633', label: 'Bus 633', node_type: 'bus', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 400, y: 110, cumulative_distance_km: 0.83, cumulative_x1_ohm: 0.66 },
      { id: '634', label: 'Load Bus 634 (480V)', node_type: 'load', feeder_id: 'IEEE-13', voltage_kv: 0.48, x: 530, y: 110, cumulative_distance_km: 0.88, cumulative_x1_ohm: 0.74 },
      { id: '645', label: 'Lateral Bus 645', node_type: 'bus', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 270, y: 110, cumulative_distance_km: 0.83, cumulative_x1_ohm: 0.68 },
      { id: '646', label: 'Lateral End 646', node_type: 'load', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 150, y: 110, cumulative_distance_km: 0.92, cumulative_x1_ohm: 0.76 },
      { id: '670', label: 'Distributed Load 670', node_type: 'bus', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 540, y: 220, cumulative_distance_km: 0.88, cumulative_x1_ohm: 0.68 },
      { id: '671', label: 'Main Hub 671', node_type: 'junction', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 680, y: 220, cumulative_distance_km: 1.29, cumulative_x1_ohm: 0.94 },
      { id: '680', label: 'Feeder End 680', node_type: 'load', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 830, y: 220, cumulative_distance_km: 1.59, cumulative_x1_ohm: 1.13 },
      { id: '692', label: 'Switch Bus 692', node_type: 'bus', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 680, y: 340, cumulative_distance_km: 1.32, cumulative_x1_ohm: 0.96 },
      { id: '675', label: 'Load Center 675', node_type: 'load', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 830, y: 340, cumulative_distance_km: 1.47, cumulative_x1_ohm: 1.06 },
      { id: '684', label: 'Lateral Junction 684', node_type: 'bus', feeder_id: 'IEEE-13', voltage_kv: 4.16, x: 540, y: 340, cumulative_distance_km: 1.38, cumulative_x1_ohm: 1.02 },
    ],
    edges: [
      { id: 'L-Sub', source: 'SourceBus', target: '650', feeder_id: 'IEEE-13', length_km: 0.05, r1_ohm: 0.02, x1_ohm: 0.14, phases: 3, line_code: 'SubstationXfmr' },
      { id: 'L-Reg', source: '650', target: 'RG60', feeder_id: 'IEEE-13', length_km: 0.02, r1_ohm: 0.01, x1_ohm: 0.02, phases: 3, line_code: 'Regulator' },
      { id: 'L-650-632', source: 'RG60', target: '632', feeder_id: 'IEEE-13', length_km: 0.61, r1_ohm: 0.13, x1_ohm: 0.39, phases: 3, line_code: '601' },
      { id: 'L-632-633', source: '632', target: '633', feeder_id: 'IEEE-13', length_km: 0.15, r1_ohm: 0.07, x1_ohm: 0.11, phases: 3, line_code: '602' },
      { id: 'L-633-634', source: '633', target: '634', feeder_id: 'IEEE-13', length_km: 0.05, r1_ohm: 0.03, x1_ohm: 0.08, phases: 3, line_code: 'XFM1' },
      { id: 'L-632-645', source: '632', target: '645', feeder_id: 'IEEE-13', length_km: 0.15, r1_ohm: 0.12, x1_ohm: 0.13, phases: 2, line_code: '603' },
      { id: 'L-645-646', source: '645', target: '646', feeder_id: 'IEEE-13', length_km: 0.09, r1_ohm: 0.08, x1_ohm: 0.08, phases: 2, line_code: '603' },
      { id: 'L-632-670', source: '632', target: '670', feeder_id: 'IEEE-13', length_km: 0.2, r1_ohm: 0.04, x1_ohm: 0.13, phases: 3, line_code: '601' },
      { id: 'L-670-671', source: '670', target: '671', feeder_id: 'IEEE-13', length_km: 0.41, r1_ohm: 0.09, x1_ohm: 0.26, phases: 3, line_code: '601' },
      { id: 'L-671-680', source: '671', target: '680', feeder_id: 'IEEE-13', length_km: 0.3, r1_ohm: 0.07, x1_ohm: 0.19, phases: 3, line_code: '601' },
      { id: 'L-671-692', source: '671', target: '692', feeder_id: 'IEEE-13', length_km: 0.03, r1_ohm: 0.01, x1_ohm: 0.02, phases: 3, line_code: '601' },
      { id: 'L-692-675', source: '692', target: '675', feeder_id: 'IEEE-13', length_km: 0.15, r1_ohm: 0.03, x1_ohm: 0.1, phases: 3, line_code: '601' },
      { id: 'L-671-684', source: '671', target: '684', feeder_id: 'IEEE-13', length_km: 0.09, r1_ohm: 0.07, x1_ohm: 0.08, phases: 2, line_code: '603' },
    ],
    summary: { node_count: 14, edge_count: 13, total_length_km: 2.28, is_tree: true },
  },
  'EEU-AA-F01': {
    feeder_id: 'EEU-AA-F01',
    feeder_name: 'EEU Addis Central Feeder F01 (15 kV)',
    model_source: 'Reference Distribution Topology',
    is_demonstration_fixture: true,
    nodes: [
      { id: 'AA-SUB-01', label: 'Addis Central Sub 33/15kV', node_type: 'substation', feeder_id: 'EEU-AA-F01', voltage_kv: 33, x: 70, y: 220, cumulative_distance_km: 0, cumulative_x1_ohm: 0 },
      { id: 'AA-BUS-101', label: 'Main Trunk Bus 101', node_type: 'bus', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 210, y: 220, cumulative_distance_km: 1.45, cumulative_x1_ohm: 0.52 },
      { id: 'AA-BUS-102', label: 'Trunk Junction 102', node_type: 'junction', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 360, y: 220, cumulative_distance_km: 3.25, cumulative_x1_ohm: 1.17 },
      { id: 'AA-LAT-102A', label: 'North Lateral 102A', node_type: 'bus', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 360, y: 105, cumulative_distance_km: 4.4, cumulative_x1_ohm: 1.61 },
      { id: 'AA-LOAD-102B', label: 'Commercial Load 102B', node_type: 'load', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 520, y: 105, cumulative_distance_km: 5.35, cumulative_x1_ohm: 1.97 },
      { id: 'AA-BUS-103', label: 'Trunk Section 103', node_type: 'bus', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 520, y: 220, cumulative_distance_km: 5.35, cumulative_x1_ohm: 1.93 },
      { id: 'AA-BUS-104', label: 'Industrial Tap 104', node_type: 'junction', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 680, y: 220, cumulative_distance_km: 7.0, cumulative_x1_ohm: 2.52 },
      { id: 'AA-LAT-104A', label: 'South Lateral 104A', node_type: 'load', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 680, y: 335, cumulative_distance_km: 8.3, cumulative_x1_ohm: 3.01 },
      { id: 'AA-END-105', label: 'Feeder Terminus 105', node_type: 'load', feeder_id: 'EEU-AA-F01', voltage_kv: 15, x: 830, y: 220, cumulative_distance_km: 8.9, cumulative_x1_ohm: 3.2 },
    ],
    edges: [
      { id: 'AA-BR-01', source: 'AA-SUB-01', target: 'AA-BUS-101', feeder_id: 'EEU-AA-F01', length_km: 1.45, r1_ohm: 0.29, x1_ohm: 0.52, phases: 3, line_code: 'ACSR-95' },
      { id: 'AA-BR-02', source: 'AA-BUS-101', target: 'AA-BUS-102', feeder_id: 'EEU-AA-F01', length_km: 1.8, r1_ohm: 0.36, x1_ohm: 0.65, phases: 3, line_code: 'ACSR-95' },
      { id: 'AA-BR-02A', source: 'AA-BUS-102', target: 'AA-LAT-102A', feeder_id: 'EEU-AA-F01', length_km: 1.15, r1_ohm: 0.32, x1_ohm: 0.44, phases: 3, line_code: 'ACSR-50' },
      { id: 'AA-BR-02B', source: 'AA-LAT-102A', target: 'AA-LOAD-102B', feeder_id: 'EEU-AA-F01', length_km: 0.95, r1_ohm: 0.27, x1_ohm: 0.36, phases: 3, line_code: 'ACSR-50' },
      { id: 'AA-BR-03', source: 'AA-BUS-102', target: 'AA-BUS-103', feeder_id: 'EEU-AA-F01', length_km: 2.1, r1_ohm: 0.42, x1_ohm: 0.76, phases: 3, line_code: 'ACSR-95' },
      { id: 'AA-BR-04', source: 'AA-BUS-103', target: 'AA-BUS-104', feeder_id: 'EEU-AA-F01', length_km: 1.65, r1_ohm: 0.33, x1_ohm: 0.59, phases: 3, line_code: 'ACSR-95' },
      { id: 'AA-BR-04A', source: 'AA-BUS-104', target: 'AA-LAT-104A', feeder_id: 'EEU-AA-F01', length_km: 1.3, r1_ohm: 0.36, x1_ohm: 0.49, phases: 3, line_code: 'ACSR-50' },
      { id: 'AA-BR-05', source: 'AA-BUS-104', target: 'AA-END-105', feeder_id: 'EEU-AA-F01', length_km: 1.9, r1_ohm: 0.38, x1_ohm: 0.68, phases: 3, line_code: 'ACSR-95' },
    ],
    summary: { node_count: 9, edge_count: 8, total_length_km: 12.3, is_tree: true },
  },
};

export const DEMO_WAVEFORM: MeasurementSample[] = Array.from({ length: 16 }, (_, idx) => {
  const time_ms = Number((idx * 1.25).toFixed(2));
  const theta = 2 * Math.PI * 50 * (time_ms / 1000);
  const va = Math.round(85 * Math.SQRT2 * Math.sin(theta));
  const vb = Math.round(230 * Math.SQRT2 * Math.sin(theta - (2 * Math.PI) / 3));
  const vc = Math.round(230 * Math.SQRT2 * Math.sin(theta + (2 * Math.PI) / 3));
  const ia = Math.round(480 * Math.SQRT2 * Math.sin(theta - 0.35));
  const ib = Math.round(15 * Math.SQRT2 * Math.sin(theta - (2 * Math.PI) / 3 - 0.25));
  const ic = Math.round(15 * Math.SQRT2 * Math.sin(theta + (2 * Math.PI) / 3 - 0.25));
  return { time_ms, va, vb, vc, ia, ib, ic };
});

export const DEMO_EVENTS: FaultAnalysisResult[] = [
  {
    analysis_id: 'FLT-REF-01',
    feeder_id: 'EEU-AA-F01',
    fault_detected: true,
    fault_type: 'Single Line-to-Ground (A-G)',
    suspected_branch: 'AA-BR-02',
    estimated_distance_km: 2.35,
    distance_method: 'Reactance / Apparent Impedance Mapping',
    ranking_score_note: 'Impedance proximity ranking score (0-100) across feeder sections.',
    measurement_quality: { valid: true, completeness_pct: 100, input_mode: 'Reference Waveform' },
    electrical_evidence: {
      v_rms: [88.4, 229.1, 231.0],
      i_rms: [495.2, 18.4, 17.9],
      voltage_sequence: { zero_seq_mag: 48.2, pos_seq_mag: 182.8, neg_seq_mag: 47.4 },
      current_sequence: { zero_seq_mag: 159.1, pos_seq_mag: 177.2, neg_seq_mag: 159.0 },
      apparent_impedance_ohm: 0.99,
      apparent_reactance_ohm: 0.86,
    },
    cwt_summary: { cwt_computed: true, dominant_freq_hz: 1193.66, high_freq_transient_ratio: 0.412 },
    candidates: [
      { rank: 1, branch_id: 'AA-BR-02', from_bus: 'AA-BUS-101', to_bus: 'AA-BUS-102', distance_from_substation_km: 2.35, impedance_mismatch_ohm: 0.015, heuristic_score: 96.4, rationale: 'Branch midpoint X1=0.845 Ω vs apparent X_app=0.86 Ω' },
      { rank: 2, branch_id: 'AA-BR-01', from_bus: 'AA-SUB-01', to_bus: 'AA-BUS-101', distance_from_substation_km: 0.725, impedance_mismatch_ohm: 0.6, heuristic_score: 40.0, rationale: 'Upstream trunk section' },
    ],
    engine_statuses: [],
    duration_ms: 42,
    data_origin: 'Reference Record',
    created_at: new Date(Date.now() - 3600 * 1000 * 2).toISOString(),
  },
  {
    analysis_id: 'FLT-REF-02',
    feeder_id: 'IEEE-13',
    fault_detected: true,
    fault_type: 'Line-to-Line (B-C)',
    suspected_branch: 'L-670-671',
    estimated_distance_km: 1.085,
    distance_method: 'Reactance / Apparent Impedance Mapping',
    ranking_score_note: 'Impedance proximity ranking score (0-100) across feeder sections.',
    measurement_quality: { valid: true, completeness_pct: 100, input_mode: 'Reference Waveform' },
    electrical_evidence: {
      v_rms: [230.2, 112.5, 116.8],
      i_rms: [14.2, 420.5, 418.0],
      voltage_sequence: { zero_seq_mag: 2.1, pos_seq_mag: 153.2, neg_seq_mag: 76.4 },
      current_sequence: { zero_seq_mag: 1.9, pos_seq_mag: 243.1, neg_seq_mag: 238.4 },
      apparent_impedance_ohm: 0.93,
      apparent_reactance_ohm: 0.81,
    },
    cwt_summary: { cwt_computed: true, dominant_freq_hz: 1193.66, high_freq_transient_ratio: 0.388 },
    candidates: [
      { rank: 1, branch_id: 'L-670-671', from_bus: '670', to_bus: '671', distance_from_substation_km: 1.085, impedance_mismatch_ohm: 0.0, heuristic_score: 100.0, rationale: 'Branch midpoint X1=0.81 Ω vs apparent X_app=0.81 Ω' },
    ],
    engine_statuses: [],
    duration_ms: 38,
    data_origin: 'Power Flow Reference',
    created_at: new Date(Date.now() - 3600 * 1000 * 5).toISOString(),
  },
];

export const DEMO_DATA_SOURCES: DataSourceRecord[] = [
  {
    id: 'DS-IEEE13',
    file_name: 'IEEE13Nodeckt.dss',
    file_type: 'OpenDSS Circuit',
    feeder_id: 'IEEE-13',
    rows_count: 13,
    validation_status: 'Verified Circuit',
    source_kind: 'Standard IEEE Circuit Model',
    uploaded_at: new Date().toISOString(),
  },
  {
    id: 'DS-EEU-REF',
    file_name: 'eeu_addis_central_reference.json',
    file_type: 'Reference Topology',
    feeder_id: 'EEU-AA-F01',
    rows_count: 9,
    validation_status: 'Validated',
    source_kind: 'EEU Feeder Reference Model',
    uploaded_at: new Date().toISOString(),
  },
];

export const DEMO_REPORTS: ReportRecord[] = [
  {
    report_id: 'RPT-REF-01',
    analysis_id: 'FLT-REF-01',
    title: 'EEU-AA-F01 — Single Line-to-Ground (A-G)',
    feeder_id: 'EEU-AA-F01',
    suspected_branch: 'AA-BR-02',
    estimated_distance_km: 2.35,
    persisted_to_supabase: false,
    created_at: DEMO_EVENTS[0].created_at,
  },
  {
    report_id: 'RPT-REF-02',
    analysis_id: 'FLT-REF-02',
    title: 'IEEE-13 — Line-to-Line (B-C)',
    feeder_id: 'IEEE-13',
    suspected_branch: 'L-670-671',
    estimated_distance_km: 1.085,
    persisted_to_supabase: false,
    created_at: DEMO_EVENTS[1].created_at,
  },
];
