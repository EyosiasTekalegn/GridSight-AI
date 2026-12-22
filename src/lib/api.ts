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
};

function formatFriendlyHttpError(status: number, serverDetail?: string | null): string {
  const cleanDetail = serverDetail?.trim();
  const isTechnical =
    !cleanDetail ||
    /traceback|exception|attributeerror|keyerror|stack|jwt|jwks|pyjwt|sb_secret|sb_publishable|https?:\/\/|bearer\s+/i.test(
      cleanDetail
    );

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

type BackendStatusListener = (connected: boolean) => void;
const statusListeners = new Set<BackendStatusListener>();
let lastKnownConnected: boolean | null = null;

export function subscribeBackendStatus(listener: BackendStatusListener): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function notifyBackendStatus(connected: boolean): void {
  if (lastKnownConnected === connected) return;
  lastKnownConnected = connected;
  statusListeners.forEach((cb) => {
    try {
      cb(connected);
    } catch {
      // ignore listener error
    }
  });
}

function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError') return false;
  const msg = err.message.toLowerCase();
  return (
    err instanceof TypeError ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed') ||
    msg.includes('timed out')
  );
}

const RETRYABLE_GATEWAY_STATUSES = new Set([502, 503, 504]);

async function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface ApiFetchOptions {
  retryAuth?: boolean;
  skipAuth?: boolean;
  timeoutMs?: number;
  retries?: number;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new Error('Request timed out while waiting for the analytics server.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  options: ApiFetchOptions = {}
): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error('The analytics server connection is not configured yet.');
  }

  const method = (init?.method || 'GET').toUpperCase();
  const isSafeMethod = method === 'GET' || method === 'HEAD';
  const {
    retryAuth = true,
    skipAuth = false,
    timeoutMs = isSafeMethod ? 20000 : 35000,
    retries = isSafeMethod ? 2 : 1,
  } = options;

  const headers = new Headers(init?.headers || {});
  if (!skipAuth && !headers.has('Authorization')) {
    const token = await getActiveAccessToken();
    if (!token) {
      throw new Error('Please sign in with an authorized account to run this action.');
    }
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      res = await fetchWithTimeout(
        `${API_BASE_URL}${path}`,
        { ...init, headers },
        timeoutMs,
        init?.signal ?? undefined
      );

      if (RETRYABLE_GATEWAY_STATUSES.has(res.status) && attempt < retries) {
        await sleepMs(1000 * (attempt + 1), init?.signal ?? undefined);
        continue;
      }
      break;
    } catch (err) {
      lastError = err;
      if (init?.signal?.aborted) {
        throw err;
      }
      if (attempt < retries && isRetryableNetworkError(err)) {
        await sleepMs(900 * (attempt + 1), init?.signal ?? undefined);
        continue;
      }
      notifyBackendStatus(false);
      throw err instanceof Error
        ? err
        : new Error('Unable to reach the analytics server right now.');
    }
  }

  if (!res) {
    notifyBackendStatus(false);
    throw lastError instanceof Error
      ? lastError
      : new Error('Unable to reach the analytics server right now.');
  }

  if (res.status === 401 && retryAuth && !skipAuth && supabase) {
    try {
      const { data: refreshed } = await supabase.auth.refreshSession();
      const freshToken = refreshed.session?.access_token;
      if (freshToken) {
        const retryHeaders = new Headers(init?.headers || {});
        retryHeaders.set('Authorization', `Bearer ${freshToken}`);
        return apiFetch<T>(
          path,
          { ...init, headers: retryHeaders },
          { ...options, retryAuth: false }
        );
      }
    } catch {
      // Fall through to normal 401 error message
    }
  }

  if (RETRYABLE_GATEWAY_STATUSES.has(res.status)) {
    notifyBackendStatus(false);
  } else {
    notifyBackendStatus(true);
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
    }>('/api/health', init, { skipAuth: true, timeoutMs: 18000, retries: 1 }),

  wakeBackend: async (signal?: AbortSignal, maxAttempts = 6): Promise<boolean> => {
    if (!API_BASE_URL) return false;
    for (let i = 0; i < maxAttempts; i++) {
      if (signal?.aborted) return false;
      try {
        await apiFetch(
          '/api/health',
          { signal },
          { skipAuth: true, timeoutMs: 12000, retries: 0 }
        );
        return true;
      } catch {
        if (signal?.aborted) return false;
        if (i < maxAttempts - 1) {
          await sleepMs(3000, signal).catch(() => {});
        }
      }
    }
    return false;
  },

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

  startFaultJob: (
    payload: {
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
      measurement_bus?: string;
      measurement_element?: string;
      idempotency_key?: string;
      custom_topology?: FeederTopology;
    },
    idempotencyKey?: string
  ) => {
    const key =
      idempotencyKey ||
      payload.idempotency_key ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `job-${crypto.randomUUID()}`
        : `job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    return apiFetch<{
      job_id: string;
      status: string;
      execution_mode?: string;
      deduplicated?: boolean;
    }>('/api/fault/jobs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ ...payload, idempotency_key: key }),
    });
  },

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
    return apiFetch<{ success: boolean; rows_parsed: number; file_type?: string; data: FaultAnalysisResult }>(
      '/api/fault/upload',
      {
        method: 'POST',
        body: form,
      }
    );
  },

  runOpenDSS: (payload: {
    feeder_id: string;
    circuit_id?: string;
    fault_bus: string;
    fault_type: string;
    fault_resistance_ohm: number;
    measurement_bus?: string;
    measurement_element?: string;
    fault_line?: string;
    fault_location_pu?: number;
    custom_topology?: FeederTopology;
  }) =>
    apiFetch<OpenDSSSimulationResult>('/api/simulation/opendss', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  listOpenDSSSimulations: () =>
    apiFetch<{ source: string; simulations: OpenDSSSimulationResult[] }>('/api/simulation/opendss'),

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
