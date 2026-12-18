import { supabase } from './supabase';
import {
  AuditLogEntry,
  DataSourceRecord,
  DEFAULT_USER_PERMISSIONS,
  FaultAnalysisResult,
  FeederSummary,
  FeederTopology,
  ManagedUser,
  NetworkEdge,
  NetworkNode,
  ReportRecord,
  UserPermissions,
} from '../types/grid';
import { REFERENCE_TOPOLOGIES } from '../data/referenceFeeders';

export const BUILT_IN_FEEDER_CODES = new Set(['IEEE-13', 'EEU-AA-F01']);

export function normalizePermissions(raw?: Record<string, unknown> | null): UserPermissions {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_USER_PERMISSIONS };
  }
  const merged: UserPermissions = { ...DEFAULT_USER_PERMISSIONS };
  (Object.keys(DEFAULT_USER_PERMISSIONS) as (keyof UserPermissions)[]).forEach((key) => {
    if (typeof raw[key] === 'boolean') {
      merged[key] = raw[key] as boolean;
    }
  });
  return merged;
}

export async function fetchUserProfile(userId: string) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) return null;
  return data as {
    id: string;
    email?: string;
    full_name?: string;
    role?: string;
    organization?: string;
    reduced_motion?: boolean;
  } | null;
}

export async function fetchUserPermissions(userId: string): Promise<UserPermissions | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('user_permissions')
    .select('permissions')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return normalizePermissions(data.permissions as Record<string, unknown>);
}

export async function fetchAllUsersWithPermissions(): Promise<ManagedUser[] | null> {
  if (!supabase) return null;
  const [{ data: profiles, error: profErr }, { data: perms }] = await Promise.all([
    supabase.from('profiles').select('*').order('created_at', { ascending: true }),
    supabase.from('user_permissions').select('*'),
  ]);
  if (profErr || !profiles) return null;

  const permMap = new Map<string, Record<string, unknown>>();
  (perms || []).forEach((p) => {
    permMap.set(String(p.user_id), (p.permissions as Record<string, unknown>) || {});
  });

  return profiles.map((p) => ({
    id: String(p.id),
    full_name: String(p.full_name || ''),
    email: String(p.email || ''),
    role: p.role ? String(p.role) : 'operator',
    created_at: p.created_at ? String(p.created_at) : undefined,
    permissions: normalizePermissions(permMap.get(String(p.id))),
  }));
}

export async function updateUserPermissionsInSupabase(
  userId: string,
  permissions: UserPermissions,
  actorId?: string | null
) {
  if (!supabase) return false;
  const { error } = await supabase.from('user_permissions').upsert({
    user_id: userId,
    permissions,
    updated_by: actorId || null,
    updated_at: new Date().toISOString(),
  });
  return !error;
}

export async function updateUserReducedMotion(userId: string, reducedMotion: boolean) {
  if (!supabase) return;
  await supabase
    .from('profiles')
    .update({ reduced_motion: reducedMotion, updated_at: new Date().toISOString() })
    .eq('id', userId);
}

export async function fetchSupabaseFeeders(): Promise<FeederSummary[] | null> {
  if (!supabase) return null;
  const [{ data, error }, { data: components }] = await Promise.all([
    supabase.from('feeders').select('*').order('created_at', { ascending: true }),
    supabase.from('network_components').select('feeder_id, component_type'),
  ]);
  if (error || !data || data.length === 0) return null;

  const countsByFeederUuid = new Map<string, { nodes: number; branches: number }>();
  (components || []).forEach((comp) => {
    const fid = String(comp.feeder_id);
    const entry = countsByFeederUuid.get(fid) || { nodes: 0, branches: 0 };
    if (String(comp.component_type) === 'line') {
      entry.branches += 1;
    } else {
      entry.nodes += 1;
    }
    countsByFeederUuid.set(fid, entry);
  });

  return data.map((row) => {
    const code = String(row.feeder_code);
    const refTopo = REFERENCE_TOPOLOGIES[code];
    const counts = countsByFeederUuid.get(String(row.id));
    const rawName = String(row.name || '').replace(/\bTest Feeder\b/gi, 'Feeder');
    const rawSource = String(row.model_source || 'Registered Feeder Model')
      .replace(/\(Not Live SCADA\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      feeder_id: code,
      feeder_name: rawName,
      model_source: rawSource,
      is_demonstration_fixture: Boolean(row.is_demonstration),
      source_node: String(row.substation),
      node_count: refTopo ? refTopo.summary.node_count : counts?.nodes || 0,
      branch_count: refTopo ? refTopo.summary.edge_count : counts?.branches || 0,
      total_length_km: Number(row.total_length_km || 0),
    };
  });
}

export async function fetchSupabaseCustomTopologies(): Promise<Record<string, FeederTopology>> {
  const result: Record<string, FeederTopology> = {};
  if (!supabase) return result;

  const { data: feederRows, error: fErr } = await supabase
    .from('feeders')
    .select('*')
    .order('created_at', { ascending: true });
  if (fErr || !feederRows) return result;

  const customRows = feederRows.filter((r) => !BUILT_IN_FEEDER_CODES.has(String(r.feeder_code)));
  if (customRows.length === 0) return result;

  const feederIds = customRows.map((r) => String(r.id));
  const { data: compRows, error: cErr } = await supabase
    .from('network_components')
    .select('*')
    .in('feeder_id', feederIds);
  if (cErr || !compRows) return result;

  customRows.forEach((f) => {
    const code = String(f.feeder_code);
    const comps = compRows.filter((c) => String(c.feeder_id) === String(f.id));
    const nodes: NetworkNode[] = [];
    const edges: NetworkEdge[] = [];

    comps.forEach((c) => {
      if (String(c.component_type) === 'line') {
        const metaBranchId = (c.metadata as Record<string, unknown> | null)?.branch_id;
        edges.push({
          id: String(metaBranchId || c.component_code),
          source: String(c.from_node || ''),
          target: String(c.to_node || ''),
          feeder_id: code,
          length_km: Number(c.length_km || 0.45),
          r1_ohm: Number(c.r1_ohm || 0.1),
          x1_ohm: Number(c.x1_ohm || 0.2),
          phases: Number(c.phases || 3),
          line_code: String(c.line_code || 'CUSTOM'),
        });
      } else {
        nodes.push({
          id: String(c.component_code),
          label: String((c.metadata as Record<string, unknown> | null)?.label || c.component_code),
          node_type: String(c.component_type || 'bus'),
          feeder_id: code,
          voltage_kv: Number(c.voltage_kv || f.voltage_kv || 15.0),
          x: Number(c.pos_x || 200),
          y: Number(c.pos_y || 220),
          cumulative_distance_km: Number(c.cumulative_distance_km || 0),
          cumulative_x1_ohm: Number(c.cumulative_x1_ohm || 0),
          metadata: (c.metadata as Record<string, unknown>) || {},
        });
      }
    });

    if (nodes.length > 0 && edges.length > 0) {
      result[code] = {
        feeder_id: code,
        feeder_name: String(f.name),
        model_source: String(f.model_source || 'Custom Uploaded Network Model'),
        is_demonstration_fixture: false,
        nodes,
        edges,
        summary: {
          node_count: nodes.length,
          edge_count: edges.length,
          total_length_km: Number(
            edges.reduce((acc, e) => acc + e.length_km, 0).toFixed(2)
          ),
          is_tree: edges.length === nodes.length - 1,
        },
      };
    }
  });

  return result;
}

export async function saveCustomNetworkModelToSupabase(
  userId: string,
  topology: FeederTopology
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: true };

  const subNode =
    topology.nodes.find((n) => n.node_type === 'substation') || topology.nodes[0];

  const { data: insertedFeeder, error: feederErr } = await supabase
    .from('feeders')
    .insert({
      feeder_code: topology.feeder_id,
      name: topology.feeder_name,
      substation: subNode?.label || subNode?.id || 'Substation',
      voltage_kv: subNode?.voltage_kv || 15.0,
      total_length_km: topology.summary.total_length_km,
      model_source: topology.model_source,
      is_demonstration: false,
      status: 'Operational',
      owner_id: userId,
    })
    .select('id')
    .single();

  if (feederErr || !insertedFeeder) {
    return {
      ok: false,
      error: feederErr?.message || 'Unable to save custom network model to database.',
    };
  }

  const allowedNodeTypes = new Set(['substation', 'regulator', 'bus', 'load', 'junction', 'transformer']);
  const componentRows = [
    ...topology.nodes.map((n) => ({
      feeder_id: insertedFeeder.id,
      component_code: n.id,
      component_type: allowedNodeTypes.has(n.node_type) ? n.node_type : 'bus',
      voltage_kv: n.voltage_kv,
      pos_x: n.x,
      pos_y: n.y,
      cumulative_distance_km: n.cumulative_distance_km,
      cumulative_x1_ohm: n.cumulative_x1_ohm,
      metadata: { label: n.label, ...(n.metadata || {}) },
    })),
    ...topology.edges.map((e) => ({
      feeder_id: insertedFeeder.id,
      component_code: `EDGE-${e.id}`,
      component_type: 'line',
      from_node: e.source,
      to_node: e.target,
      length_km: e.length_km,
      r1_ohm: e.r1_ohm,
      x1_ohm: e.x1_ohm,
      phases: e.phases,
      line_code: e.line_code,
      metadata: { branch_id: e.id },
    })),
  ];

  // Store clean edge id when it doesn't collide with node ids
  const nodeIds = new Set(topology.nodes.map((n) => n.id));
  componentRows.forEach((row) => {
    if (row.component_type === 'line') {
      const branchId = String((row.metadata as Record<string, unknown>).branch_id);
      row.component_code = nodeIds.has(branchId) ? `EDGE-${branchId}` : branchId;
    }
  });

  const { error: compErr } = await supabase.from('network_components').insert(componentRows);
  if (compErr) {
    // Roll back feeder row if components fail
    await supabase.from('feeders').delete().eq('id', insertedFeeder.id);
    return { ok: false, error: compErr.message };
  }

  return { ok: true };
}

export async function deleteCustomNetworkModelFromSupabase(feederCode: string): Promise<boolean> {
  if (!supabase || BUILT_IN_FEEDER_CODES.has(feederCode)) return false;

  // Cascade delete linked records across tables
  await Promise.all([
    supabase.from('data_sources').delete().eq('feeder_code', feederCode),
    supabase.from('fault_analyses').delete().eq('feeder_code', feederCode),
  ]);

  const { error } = await supabase.from('feeders').delete().eq('feeder_code', feederCode);
  return !error;
}

export async function fetchSupabaseFaultAnalyses(): Promise<FaultAnalysisResult[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('fault_analyses')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error || !data) return null;
  return data.map((row) => ({
    analysis_id: String(row.analysis_code),
    feeder_id: String(row.feeder_code),
    fault_detected: Boolean(row.fault_detected),
    fault_type: String(row.fault_type),
    suspected_branch: String(row.suspected_branch),
    estimated_distance_km:
      row.estimated_distance_km !== null ? Number(row.estimated_distance_km) : null,
    distance_method: String(row.distance_method),
    ranking_score_note: String(row.ranking_score_note || ''),
    measurement_quality: (row.measurement_quality as FaultAnalysisResult['measurement_quality']) || {
      valid: true,
      completeness_pct: 100,
      input_mode: 'Stored Measurement',
    },
    electrical_evidence: row.electrical_evidence as FaultAnalysisResult['electrical_evidence'],
    cwt_summary: (row.cwt_summary as Record<string, unknown>) || {},
    candidates: (row.candidates as FaultAnalysisResult['candidates']) || [],
    engine_statuses: (row.engine_statuses as FaultAnalysisResult['engine_statuses']) || [],
    duration_ms: Number(row.duration_ms || 0),
    data_origin: String(row.data_origin || 'Stored Analysis Record'),
    created_at: String(row.created_at),
  }));
}

export async function saveFaultAnalysisToSupabase(userId: string, result: FaultAnalysisResult) {
  if (!supabase) return;
  const { data: existing } = await supabase
    .from('fault_analyses')
    .select('id')
    .eq('analysis_code', result.analysis_id)
    .maybeSingle();
  if (existing?.id) return;

  const { data: inserted, error } = await supabase
    .from('fault_analyses')
    .insert({
      analysis_code: result.analysis_id,
      feeder_code: result.feeder_id,
      fault_detected: result.fault_detected,
      fault_type: result.fault_type,
      suspected_branch: result.suspected_branch,
      estimated_distance_km: result.estimated_distance_km,
      distance_method: result.distance_method,
      ranking_score_note: result.ranking_score_note,
      candidates: result.candidates,
      electrical_evidence: result.electrical_evidence,
      cwt_summary: result.cwt_summary,
      engine_statuses: result.engine_statuses,
      measurement_quality: result.measurement_quality,
      duration_ms: result.duration_ms,
      data_origin: result.data_origin,
      created_by: userId,
    })
    .select('id')
    .single();

  if (error || !inserted) return;

  await supabase.from('fault_events').insert({
    event_code: `EVT-${result.analysis_id.slice(4)}`,
    analysis_id: inserted.id,
    feeder_code: result.feeder_id,
    branch_name: result.suspected_branch,
    fault_type: result.fault_type,
    severity: result.fault_detected ? 'Critical' : 'Normal',
    created_by: userId,
  });

  await supabase.from('reports').insert({
    report_code: `RPT-${result.analysis_id.slice(4)}`,
    analysis_id: inserted.id,
    title: `${result.feeder_id} — ${result.fault_type}`,
    feeder_code: result.feeder_id,
    suspected_branch: result.suspected_branch,
    estimated_distance_km: result.estimated_distance_km,
    generated_by: userId,
  });
}

export async function updateFaultAnalysisInSupabase(
  analysisCode: string,
  updates: { fault_type?: string; suspected_branch?: string; estimated_distance_km?: number | null }
) {
  if (!supabase) return false;
  const { error } = await supabase
    .from('fault_analyses')
    .update(updates)
    .eq('analysis_code', analysisCode);
  return !error;
}

export async function deleteFaultAnalysisFromSupabase(analysisCode: string) {
  if (!supabase) return false;
  const { error } = await supabase
    .from('fault_analyses')
    .delete()
    .eq('analysis_code', analysisCode);
  return !error;
}

export async function fetchSupabaseDataSources(): Promise<DataSourceRecord[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('data_sources')
    .select('*')
    .order('uploaded_at', { ascending: false })
    .limit(50);
  if (error || !data) return null;
  return data.map((row) => ({
    id: String(row.id),
    file_name: String(row.file_name),
    file_type: String(row.file_type),
    feeder_id: String(row.feeder_code),
    rows_count: Number(row.rows_count || 0),
    validation_status: String(row.validation_status),
    source_kind: String(row.source_kind),
    uploaded_at: String(row.uploaded_at),
  }));
}

export async function saveDataSourceToSupabase(
  userId: string,
  record: {
    file_name: string;
    file_type: string;
    feeder_id: string;
    rows_count: number;
    validation_status?: string;
    source_kind?: string;
  }
): Promise<DataSourceRecord | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('data_sources')
    .insert({
      file_name: record.file_name,
      file_type: record.file_type,
      feeder_code: record.feeder_id,
      rows_count: record.rows_count,
      validation_status: record.validation_status || 'Validated',
      source_kind: record.source_kind || 'Uploaded Measurement Dataset',
      uploaded_by: userId,
    })
    .select('*')
    .single();
  if (error || !data) return null;
  return {
    id: String(data.id),
    file_name: String(data.file_name),
    file_type: String(data.file_type),
    feeder_id: String(data.feeder_code),
    rows_count: Number(data.rows_count || 0),
    validation_status: String(data.validation_status),
    source_kind: String(data.source_kind),
    uploaded_at: String(data.uploaded_at),
  };
}

export async function fetchSupabaseReports(): Promise<ReportRecord[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('reports')
    .select('*, fault_analyses(analysis_code)')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error || !data) return null;
  return data.map((row) => {
    const joined = row.fault_analyses as { analysis_code?: string } | null;
    return {
      report_id: String(row.report_code),
      analysis_id: String(joined?.analysis_code || row.analysis_id),
      title: String(row.title),
      feeder_id: String(row.feeder_code),
      suspected_branch: String(row.suspected_branch),
      estimated_distance_km:
        row.estimated_distance_km !== null ? Number(row.estimated_distance_km) : null,
      persisted_to_supabase: true,
      created_at: String(row.created_at),
    };
  });
}

export async function fetchSupabaseAuditLogs(): Promise<AuditLogEntry[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(150);
  if (error || !data) return null;
  return data.map((row) => ({
    id: String(row.id),
    actor_id: row.actor_id ? String(row.actor_id) : null,
    actor_email: String(row.actor_email || 'system'),
    actor_name: String(row.actor_name || 'System'),
    module: String(row.module),
    action: String(row.action),
    target_id: row.target_id ? String(row.target_id) : null,
    details: String(row.details || ''),
    created_at: String(row.created_at),
  }));
}

export async function insertSupabaseAuditLog(entry: Omit<AuditLogEntry, 'id' | 'created_at'>) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('audit_logs')
    .insert({
      actor_id: entry.actor_id || null,
      actor_email: entry.actor_email,
      actor_name: entry.actor_name,
      module: entry.module,
      action: entry.action,
      target_id: entry.target_id || null,
      details: entry.details,
    })
    .select('*')
    .single();
  if (error || !data) return null;
  return {
    id: String(data.id),
    actor_id: data.actor_id ? String(data.actor_id) : null,
    actor_email: String(data.actor_email || 'system'),
    actor_name: String(data.actor_name || 'System'),
    module: String(data.module),
    action: String(data.action),
    target_id: data.target_id ? String(data.target_id) : null,
    details: String(data.details || ''),
    created_at: String(data.created_at),
  } as AuditLogEntry;
}
