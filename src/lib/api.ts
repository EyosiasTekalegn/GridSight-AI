import {
  AuditLogEntry,
  DataSourceRecord,
  EngineComponentStatus,
  FaultAnalysisResult,
  FaultJobStatus,
  FeederSummary,
  FeederTopology,
  ManagedUser,
  MeasurementSample,
  OpenDSSSimulationResult,
  ReportRecord,
  UserPermissions,
} from '../types/grid';

const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || '';
export const API_BASE_URL = rawBase.replace(/\/+$/, '');

export const apiConfig = {
  configured: Boolean(API_BASE_URL),
  baseUrl: API_BASE_URL,
};

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error('VITE_API_BASE_URL is not configured in environment variables.');
  }
  const res = await fetch(`${API_BASE_URL}${path}`, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const gridApi = {
  checkHealth: (init?: RequestInit) =>
    apiFetch<{
      status: string;
      environment: string;
      supabase_configured: boolean;
      opendss: { available: boolean; version?: string | null; error?: string };
    }>('/api/health', init),

  getEngineStatus: () =>
    apiFetch<{ components: EngineComponentStatus[]; supabase_configured: boolean }>('/api/engine/status'),

  listFeeders: () => apiFetch<{ feeders: FeederSummary[] }>('/api/feeders'),

  getTopology: (feederId: string) => apiFetch<FeederTopology>(`/api/topology/${encodeURIComponent(feederId)}`),

  tracePath: (feederId: string, targetNode: string) =>
    apiFetch<{ feeder_id: string; target_node: string; path: string[] }>(
      `/api/topology/${encodeURIComponent(feederId)}/path?target_node=${encodeURIComponent(targetNode)}`
    ),

  parseNetworkFile: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<{
      filename: string;
      kind: 'excel' | 'text';
      sheets?: Record<string, Record<string, unknown>[]>;
      text?: string;
    }>('/api/feeders/parse-file', {
      method: 'POST',
      body: form,
    });
  },

  saveCustomFeeder: (topology: FeederTopology) =>
    apiFetch<{ success: boolean; topology: FeederTopology; feeders: FeederSummary[] }>('/api/feeders/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(topology),
    }),

  deleteCustomFeeder: (feederId: string) =>
    apiFetch<{ success: boolean; deleted_feeder_id: string; feeders: FeederSummary[] }>(
      `/api/feeders/custom/${encodeURIComponent(feederId)}`,
      { method: 'DELETE' }
    ),

  startFaultJob: (payload: {
    feeder_id: string;
    nominal_kv: number;
    fault_resistance_ohm?: number;
    sampling_rate_hz: number;
    samples?: MeasurementSample[];
    voltage_a: number;
    voltage_b: number;
    voltage_c: number;
    current_a: number;
    current_b: number;
    current_c: number;
    run_opendss_verification: boolean;
    custom_topology?: FeederTopology;
  }) =>
    apiFetch<{ job_id: string; status: string }>('/api/fault/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getFaultJob: (jobId: string) => apiFetch<FaultJobStatus>(`/api/fault/jobs/${encodeURIComponent(jobId)}`),

  uploadMeasurementFile: (
    file: File,
    feederId: string,
    samplingRateHz: number,
    customTopology?: FeederTopology
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('feeder_id', feederId);
    form.append('sampling_rate_hz', String(samplingRateHz));
    if (customTopology) {
      form.append('custom_topology_json', JSON.stringify(customTopology));
    }
    return apiFetch<{ success: boolean; rows_parsed: number; data: FaultAnalysisResult }>('/api/fault/upload', {
      method: 'POST',
      body: form,
    });
  },

  runOpenDSS: (payload: {
    circuit_id: string;
    fault_bus: string;
    fault_type: string;
    fault_resistance_ohm: number;
  }) =>
    apiFetch<OpenDSSSimulationResult>('/api/simulation/opendss', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  listEvents: () => apiFetch<{ source: string; events: FaultAnalysisResult[] }>('/api/events'),

  updateEvent: (
    analysisId: string,
    payload: { fault_type?: string; suspected_branch?: string; estimated_distance_km?: number }
  ) =>
    apiFetch<{ success: boolean; analysis_id: string }>(`/api/events/${encodeURIComponent(analysisId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteEvent: (analysisId: string) =>
    apiFetch<{ success: boolean; analysis_id: string }>(`/api/events/${encodeURIComponent(analysisId)}`, {
      method: 'DELETE',
    }),

  listDataSources: () => apiFetch<{ data_sources: DataSourceRecord[] }>('/api/data-sources'),

  listReports: () => apiFetch<{ reports: ReportRecord[] }>('/api/reports'),

  listUsers: () => apiFetch<{ users: ManagedUser[] }>('/api/users'),

  createUser: (payload: { full_name: string; email: string; password: string }) =>
    apiFetch<{ user: ManagedUser }>('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateUserPermissions: (userId: string, permissions: UserPermissions) =>
    apiFetch<{ success: boolean; user_id: string; permissions: UserPermissions }>(
      `/api/users/${encodeURIComponent(userId)}/permissions`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions }),
      }
    ),

  listAuditLogs: () => apiFetch<{ source: string; logs: AuditLogEntry[] }>('/api/audit-logs'),

  createAuditLog: (payload: {
    actor_id?: string | null;
    actor_email: string;
    actor_name: string;
    module: string;
    action: string;
    target_id?: string | null;
    details: string;
  }) =>
    apiFetch<{ success: boolean; log: AuditLogEntry }>('/api/audit-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
};
