export type NavTab =
  | 'dashboard'
  | 'network'
  | 'analysis'
  | 'events'
  | 'sources'
  | 'reports'
  | 'audit'
  | 'settings';

export interface UserPermissions {
  // Module visibility
  view_dashboard: boolean;
  view_network: boolean;
  view_analysis: boolean;
  view_events: boolean;
  view_sources: boolean;
  view_reports: boolean;
  view_audit_log: boolean;
  view_settings: boolean;
  // Dashboard KPIs
  view_kpi_health: boolean;
  view_kpi_feeders: boolean;
  view_kpi_analyses: boolean;
  view_kpi_faults: boolean;
  view_kpi_latency: boolean;
  // Engineering & CRUD actions
  run_fault_analysis: boolean;
  run_opendss_sim: boolean;
  upload_data_sources: boolean;
  edit_fault_events: boolean;
  delete_fault_events: boolean;
  export_reports_pdf: boolean;
  export_reports_csv: boolean;
  manage_users_permissions: boolean;
}

export type PermissionKey = keyof UserPermissions;

export const DEFAULT_USER_PERMISSIONS: UserPermissions = {
  view_dashboard: true,
  view_network: true,
  view_analysis: true,
  view_events: true,
  view_sources: true,
  view_reports: true,
  view_audit_log: true,
  view_settings: true,
  view_kpi_health: true,
  view_kpi_feeders: true,
  view_kpi_analyses: true,
  view_kpi_faults: true,
  view_kpi_latency: true,
  run_fault_analysis: true,
  run_opendss_sim: true,
  upload_data_sources: true,
  edit_fault_events: true,
  delete_fault_events: false,
  export_reports_pdf: true,
  export_reports_csv: true,
  manage_users_permissions: false,
};

export const FULL_PERMISSIONS: UserPermissions = {
  view_dashboard: true,
  view_network: true,
  view_analysis: true,
  view_events: true,
  view_sources: true,
  view_reports: true,
  view_audit_log: true,
  view_settings: true,
  view_kpi_health: true,
  view_kpi_feeders: true,
  view_kpi_analyses: true,
  view_kpi_faults: true,
  view_kpi_latency: true,
  run_fault_analysis: true,
  run_opendss_sim: true,
  upload_data_sources: true,
  edit_fault_events: true,
  delete_fault_events: true,
  export_reports_pdf: true,
  export_reports_csv: true,
  manage_users_permissions: true,
};

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  category: 'Modules' | 'Dashboard KPIs' | 'Functions & Actions';
  description: string;
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  // Modules
  { key: 'view_dashboard', label: 'Dashboard Module', category: 'Modules', description: 'Access operations overview' },
  { key: 'view_network', label: 'Network Model Module', category: 'Modules', description: 'View single-line topology & trace paths' },
  { key: 'view_analysis', label: 'Fault Analysis Module', category: 'Modules', description: 'View waveform & fault workbench' },
  { key: 'view_events', label: 'Fault Events Module', category: 'Modules', description: 'View historical fault event log' },
  { key: 'view_sources', label: 'Data Sources Module', category: 'Modules', description: 'Inspect uploaded datasets & feeders' },
  { key: 'view_reports', label: 'Reports Module', category: 'Modules', description: 'View diagnostic reports' },
  { key: 'view_audit_log', label: 'Audit Log Module', category: 'Modules', description: 'Inspect platform activity audit trail' },
  { key: 'view_settings', label: 'Settings Module', category: 'Modules', description: 'Access platform settings & preferences' },
  // Dashboard KPIs
  { key: 'view_kpi_feeders', label: 'KPI: Monitored Feeders', category: 'Dashboard KPIs', description: 'Display feeder count KPI' },
  { key: 'view_kpi_analyses', label: 'KPI: Completed Analyses', category: 'Dashboard KPIs', description: 'Display analysis total KPI' },
  { key: 'view_kpi_faults', label: 'KPI: Faults Detected', category: 'Dashboard KPIs', description: 'Display active fault count KPI' },
  { key: 'view_kpi_latency', label: 'KPI: Analysis Speed & Quality', category: 'Dashboard KPIs', description: 'Display analysis speed and input quality KPI' },
  // Functions & Actions
  { key: 'run_fault_analysis', label: 'Run Fault Analysis', category: 'Functions & Actions', description: 'Execute phasor and waveform fault location analysis' },
  { key: 'run_opendss_sim', label: 'Run Power Flow Simulation', category: 'Functions & Actions', description: 'Execute IEEE-13 circuit fault injection simulation' },
  { key: 'upload_data_sources', label: 'Upload Measurement Files', category: 'Functions & Actions', description: 'Upload and validate tabular waveform datasets' },
  { key: 'edit_fault_events', label: 'Edit Fault Events', category: 'Functions & Actions', description: 'Modify fault event classification or branch' },
  { key: 'delete_fault_events', label: 'Delete Fault Events', category: 'Functions & Actions', description: 'Remove fault event records' },
  { key: 'export_reports_pdf', label: 'Export PDF Reports', category: 'Functions & Actions', description: 'Download formatted PDF diagnostic reports' },
  { key: 'export_reports_csv', label: 'Export Spreadsheet Data', category: 'Functions & Actions', description: 'Download fault event summary spreadsheets' },
  { key: 'manage_users_permissions', label: 'Manage Users & Permissions', category: 'Functions & Actions', description: 'Add users and edit per-user permissions' },
];

export interface ManagedUser {
  id: string;
  full_name: string;
  email: string;
  role?: string;
  created_at?: string;
  permissions: UserPermissions;
}

export interface AuditLogEntry {
  id: string;
  actor_id?: string | null;
  actor_email: string;
  actor_name: string;
  module: string;
  action: string;
  target_id?: string | null;
  details: string;
  created_at: string;
}

export interface FeederSummary {
  feeder_id: string;
  feeder_name: string;
  model_source: string;
  is_demonstration_fixture: boolean;
  source_node: string;
  node_count: number;
  branch_count: number;
  total_length_km: number;
}

export interface NetworkNode {
  id: string;
  label: string;
  node_type: string;
  feeder_id: string;
  voltage_kv: number;
  x: number;
  y: number;
  cumulative_distance_km: number;
  cumulative_x1_ohm: number;
  metadata?: Record<string, unknown>;
}

export interface NetworkEdge {
  id: string;
  source: string;
  target: string;
  feeder_id: string;
  length_km: number;
  r1_ohm: number;
  x1_ohm: number;
  phases: number;
  line_code: string;
}

export interface FeederTopology {
  feeder_id: string;
  feeder_name: string;
  model_source: string;
  is_demonstration_fixture: boolean;
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  summary: {
    node_count: number;
    edge_count: number;
    total_length_km: number;
    is_tree: boolean;
  };
}

export interface MeasurementSample {
  time_ms: number;
  va: number;
  vb: number;
  vc: number;
  ia: number;
  ib: number;
  ic: number;
}

export interface CandidateLocation {
  rank: number;
  branch_id: string;
  from_bus: string;
  to_bus: string;
  distance_from_substation_km: number;
  impedance_mismatch_ohm: number;
  heuristic_score: number;
  opendss_match_error?: number | null;
  rationale: string;
}

export interface EngineComponentStatus {
  component: string;
  status: string;
  detail: string;
}

export interface OpenDSSBusMeasurement {
  bus: string;
  base_kv: number;
  pu_v1?: number | null;
  pu_v2?: number | null;
  pu_v3?: number | null;
  min_pu: number;
}

export interface OpenDSSCandidateSimulation {
  branch_id: string;
  fault_bus: string;
  converged: boolean;
  post_fault_min_pu?: number | null;
  feeder_head_current_amps?: number[] | null;
  bus_voltages_min_pu?: number[];
  combined_mismatch?: number | null;
  match_error?: number | null;
  error?: string | null;
}

export interface OpenDSSSimulationResult {
  simulation_id?: string;
  created_at?: string;
  feeder_id?: string;
  engine_available: boolean;
  circuit_id: string;
  fault_bus: string;
  fault_type: string;
  fault_resistance_ohm: number;
  measurement_bus?: string | null;
  measurement_element?: string | null;
  converged: boolean;
  error?: string | null;
  pre_fault_min_pu?: number | null;
  post_fault_min_pu?: number | null;
  fault_current_amps?: number[] | null;
  feeder_head_current_amps?: number[] | null;
  bus_voltages: OpenDSSBusMeasurement[];
  candidate_simulations?: OpenDSSCandidateSimulation[];
  best_opendss_branch?: string | null;
  data_origin: string;
}

export interface FlitcAdapterSummary {
  adapter_mode: string;
  trained_cnn_available: boolean;
  weights_found: string[];
  research_artifacts_missing?: string[];
  dmd_features?: Record<string, unknown> | null;
  cwt_peak_scales?: Record<string, unknown> | null;
  note: string;
}

export interface FaultAnalysisResult {
  analysis_id: string;
  feeder_id: string;
  fault_detected: boolean;
  fault_type: string;
  suspected_branch: string;
  estimated_distance_km: number | null;
  distance_method: string;
  ranking_score_note: string;
  measurement_quality: {
    valid: boolean;
    completeness_pct: number;
    input_mode: string;
    phase_angles_measured?: boolean;
  };
  electrical_evidence: {
    v_rms: number[];
    i_rms: number[];
    phase_angles_deg?: {
      va_deg?: number;
      vb_deg?: number;
      vc_deg?: number;
      ia_deg?: number;
      ib_deg?: number;
      ic_deg?: number;
      va?: number;
      vb?: number;
      vc?: number;
      ia?: number;
      ib?: number;
      ic?: number;
      angles_measured?: boolean;
    };
    symmetrical_components_note?: string;
    voltage_sequence: Record<string, number>;
    current_sequence: Record<string, number>;
    apparent_impedance_ohm: number;
    apparent_reactance_ohm: number;
  };
  cwt_summary: Record<string, unknown>;
  flitc_adapter?: FlitcAdapterSummary | null;
  candidates: CandidateLocation[];
  engine_statuses: EngineComponentStatus[];
  opendss_comparison?: OpenDSSSimulationResult | null;
  provenance?: {
    measured?: string;
    calculated?: string;
    simulated?: string;
    estimated?: string;
  } | null;
  limitations?: string[];
  duration_ms: number;
  data_origin: string;
  created_at: string;
}

export interface JobStage {
  stage: number;
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  detail?: string | null;
}

export interface FaultJobStatus {
  job_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  current_stage: number;
  stages: JobStage[];
  result?: FaultAnalysisResult | null;
  error?: string | null;
}

export interface DataSourceRecord {
  id: string;
  file_name: string;
  file_type: string;
  feeder_id: string;
  rows_count: number;
  validation_status: string;
  source_kind: string;
  uploaded_at: string;
}

export interface ReportRecord {
  report_id: string;
  analysis_id: string;
  title: string;
  feeder_id: string;
  suspected_branch: string;
  estimated_distance_km: number | null;
  persisted_to_supabase?: boolean;
  created_at: string;
}
