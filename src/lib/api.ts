import { supabase } from './supabase';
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

function formatFriendlyHttpError(status: number, serverDetail?: string | null): string {
  const cleanDetail = serverDetail?.trim();
  const isTechnical =
    !cleanDetail ||
    /traceback|exception|attributeerror|keyerror|stack|jwt|jwks|pyjwt/i.test(cleanDetail);

  if (status === 401) {
    return !isTechnical && cleanDetail
      ? cleanDetail
      : 'Please sign in with an authorized account to run this action.';
  }
  if (status === 403) {
    return !isTechnical && cleanDetail
      ? cleanDetail
      : 'You do not have permission to perform this action.';
  }
  if (status === 413) {
    return 'The selected file is too large. Please upload a file under 10 MB.';
  }
  if (status === 422) {
    return 'Some input values or file columns were missing or invalid. Please review and try again.';
  }
  if (status >= 500) {
    return 'The calculation server could not complete this request right now. Please try again shortly.';
  }
  return !isTechnical && cleanDetail ? cleanDetail : `Request could not be completed (code ${status}).`;
}

async function getActiveAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function apiFetch<T>(path: string, init?: RequestInit, retryAuth = true): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error('The analytics server connection is not configured yet.');
  }

  const headers = new Headers(init?.headers || {});
  if (!headers.has('Authorization')) {
    const token = await getActiveAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  if (res.status === 401 && retryAuth && supabase) {
    try {
      const { data: refreshed } = await supabase.auth.refreshSession();
      const freshToken = refreshed.session?.access_token;
      if (freshToken) {
        const retryHeaders = new Headers(init?.headers || {});
        retryHeaders.set('Authorization', `Bearer ${freshToken}`);
        return apiFetch<T>(path, { ...init, headers: retryHeaders }, false);
      }
    } catch {
      // Fall through to normal 401 error message
    }
  }

  if (!res.ok) {
    let serverDetail: string | null = null;
    try {
      const body = await res.json();
      if (body?.detail) {
        serverDetail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(formatFriendlyHttpError(res.status, serverDetail));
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
