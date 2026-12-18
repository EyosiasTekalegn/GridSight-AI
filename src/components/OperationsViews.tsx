import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Database,
  Download,
  Edit3,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  PieChart as PieChartIcon,
  RefreshCw,
  Save,
  Search,
  Settings,
  Shield,
  Sliders,
  Trash2,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DataSourceRecord,
  DEFAULT_USER_PERMISSIONS,
  FaultAnalysisResult,
  FeederSummary,
  FULL_PERMISSIONS,
  ManagedUser,
  PERMISSION_CATALOG,
  PermissionKey,
  ReportRecord,
  UserPermissions,
} from '../types/grid';
import { downloadFaultEventsCsv, exportFaultReportPdf } from '../lib/exportUtils';
import { apiConfig } from '../lib/api';
import { SelectDropdown } from './SelectDropdown';

/* -------------------- 1. FAULT EVENTS VIEW -------------------- */
interface FaultEventsViewProps {
  events: FaultAnalysisResult[];
  feeders?: FeederSummary[];
  loading?: boolean;
  loadError?: string | null;
  onRefresh?: () => Promise<void> | void;
  permissions: UserPermissions;
  onOpenAnalysis: (ev: FaultAnalysisResult) => void;
  onUpdateEvent: (
    analysisId: string,
    updates: { fault_type: string; suspected_branch: string; estimated_distance_km: number | null }
  ) => Promise<void>;
  onDeleteEvent: (analysisId: string) => Promise<void>;
  onAuditLog: (module: string, action: string, details: string, targetId?: string) => void;
}

function formatEventTimestamp(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

function formatRmsValues(values?: number[]): string {
  if (!Array.isArray(values) || values.length === 0) return '—';
  return values
    .map((v) => {
      const n = Number(v);
      return Number.isFinite(n) ? Number(n.toFixed(1)).toString() : String(v);
    })
    .join(' / ');
}

function formatDistanceKm(dist: number | null | undefined): string {
  if (dist === null || dist === undefined) return '—';
  const n = Number(dist);
  if (!Number.isFinite(n)) return '—';
  return `${Number(n.toFixed(3))} km`;
}

export const FaultEventsView: React.FC<FaultEventsViewProps> = ({
  events,
  feeders: configuredFeeders = [],
  loading = false,
  loadError = null,
  onRefresh,
  permissions,
  onOpenAnalysis,
  onUpdateEvent,
  onDeleteEvent,
  onAuditLog,
}) => {
  const [query, setQuery] = useState('');
  const [feederFilter, setFeederFilter] = useState('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFaultType, setEditFaultType] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editDistance, setEditDistance] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const feederFilterOptions = useMemo(() => {
    const ids = new Set<string>();
    configuredFeeders.forEach((f) => {
      if (f.feeder_id) ids.add(f.feeder_id);
    });
    events.forEach((e) => {
      if (e.feeder_id) ids.add(e.feeder_id);
    });
    return [
      { value: 'ALL', label: 'All Feeders' },
      ...Array.from(ids).map((fid) => {
        const match = configuredFeeders.find((f) => f.feeder_id === fid);
        return {
          value: fid,
          label: fid,
          sublabel: match?.feeder_name,
        };
      }),
    ];
  }, [configuredFeeders, events]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      const matchFeeder = feederFilter === 'ALL' || ev.feeder_id === feederFilter;
      const matchQuery =
        !q ||
        (ev.analysis_id || '').toLowerCase().includes(q) ||
        (ev.fault_type || '').toLowerCase().includes(q) ||
        (ev.suspected_branch || '').toLowerCase().includes(q) ||
        (ev.feeder_id || '').toLowerCase().includes(q);
      return matchFeeder && matchQuery;
    });
  }, [events, query, feederFilter]);

  const startEdit = (ev: FaultAnalysisResult) => {
    setEditingId(ev.analysis_id);
    setEditFaultType(ev.fault_type || '');
    setEditBranch(ev.suspected_branch || '');
    setEditDistance(
      ev.estimated_distance_km !== null && ev.estimated_distance_km !== undefined
        ? String(ev.estimated_distance_km)
        : ''
    );
  };

  const saveEdit = async (analysisId: string) => {
    setBusyId(analysisId);
    try {
      const distVal = editDistance.trim() === '' ? null : Number(editDistance);
      await onUpdateEvent(analysisId, {
        fault_type: editFaultType.trim(),
        suspected_branch: editBranch.trim(),
        estimated_distance_km: Number.isFinite(distVal as number) ? distVal : null,
      });
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const detectedCount = useMemo(() => filtered.filter((e) => e.fault_detected).length, [filtered]);
  const healthyCount = filtered.length - detectedCount;

  return (
    <div className="space-y-6 animate-enter">
      {/* Header & Filter Toolbar Card (higher z-index so feeder dropdown sits cleanly over cards below) */}
      <div className="relative z-20 bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5 animate-card-in">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-[#111111]">Fault Events & Analysis History</h1>
            <p className="text-xs text-[#707070] mt-0.5">
              Inspect, update, manage, and export recorded electrical fault detections and healthy grid checks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ID, fault type, branch..."
                className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#D92332]"
              />
            </div>

            <div className="w-44 relative z-30">
              <SelectDropdown
                ariaLabel="Filter by Feeder"
                value={feederFilter}
                options={feederFilterOptions}
                onChange={setFeederFilter}
              />
            </div>

            {onRefresh && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void onRefresh()}
                title="Refresh fault events"
                className="bg-white hover:bg-[#F7F7F7] border border-[#E5E5E5] hover:border-[#111111] text-[#111111] text-xs font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}

            {permissions.export_reports_csv && (
              <button
                type="button"
                onClick={() => {
                  downloadFaultEventsCsv(filtered);
                  onAuditLog('Fault Events', 'EVENTS_CSV_EXPORTED', `Exported ${filtered.length} fault events to CSV`);
                }}
                className="bg-[#111111] hover:bg-[#191919] text-white text-xs font-semibold px-3.5 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
            )}
          </div>
        </div>

        {loadError && (
          <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {/* Summary Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-4 py-3 flex items-center justify-between">
            <span className="text-[#707070] font-medium">Total Records</span>
            <span className="text-base font-extrabold text-[#111111] font-mono tabular-nums">
              {filtered.length}
            </span>
          </div>
          <div className="bg-[#FDF2F2] border border-[#F5C2C7] rounded-lg px-4 py-3 flex items-center justify-between">
            <span className="text-[#B91C2B] font-medium">Faults Detected</span>
            <span className="text-base font-extrabold text-[#D92332] font-mono tabular-nums">
              {detectedCount}
            </span>
          </div>
          <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-4 py-3 flex items-center justify-between">
            <span className="text-[#707070] font-medium">Healthy / Normal Checks</span>
            <span className="text-base font-extrabold text-[#111111] font-mono tabular-nums">
              {healthyCount}
            </span>
          </div>
        </div>
      </div>

      {/* Card Grid */}
      {filtered.length === 0 ? (
        <div className="relative z-10 bg-white border border-[#E5E5E5] rounded-xl py-14 px-6 text-center text-xs text-[#707070] space-y-2">
          <div>
            {loading
              ? 'Loading recorded fault events...'
              : events.length === 0
              ? 'No fault analyses have been recorded for this account yet. Run an analysis or upload measurements in Fault Analysis to record events.'
              : 'No fault events match the current filter criteria.'}
          </div>
        </div>
      ) : (
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-2 gap-4 animate-stagger">
          {filtered.map((ev, idx) => {
            const isEditing = editingId === ev.analysis_id;
            const vRms = formatRmsValues(ev.electrical_evidence?.v_rms);
            const iRms = formatRmsValues(ev.electrical_evidence?.i_rms);

            return (
              <div
                key={ev.analysis_id}
                role={isEditing ? undefined : 'button'}
                tabIndex={isEditing ? undefined : 0}
                onClick={() => {
                  if (!isEditing) onOpenAnalysis(ev);
                }}
                onKeyDown={(e) => {
                  if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    onOpenAnalysis(ev);
                  }
                }}
                style={{ animationDelay: `${Math.min(idx * 30, 240)}ms` }}
                className={`bg-white border border-[#E5E5E5] rounded-xl p-5 space-y-4 transition-all duration-200 animate-card-in flex flex-col justify-between ${
                  isEditing
                    ? 'border-[#111111]'
                    : 'cursor-pointer hover:border-[#D92332] hover:shadow-[0_10px_28px_-14px_rgba(217,35,50,0.25)] focus:outline-none focus:border-[#D92332]'
                }`}
              >
                <div className="space-y-3">
                  {/* Top Meta Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#D92332]">
                        {ev.analysis_id}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded border ${
                          ev.fault_detected
                            ? 'bg-[#FDF2F2] text-[#B91C2B] border-[#F5C2C7]'
                            : 'bg-[#F7F7F7] text-[#111111] border-[#E5E5E5]'
                        }`}
                      >
                        {ev.fault_detected ? 'Fault Detected' : 'Normal / Healthy'}
                      </span>
                      <span className="text-[11px] font-mono font-semibold text-[#111111] bg-[#F7F7F7] border border-[#E5E5E5] px-2 py-0.5 rounded">
                        {ev.feeder_id || 'IEEE-13'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#707070]">
                      {formatEventTimestamp(ev.created_at)}
                    </span>
                  </div>

                  {/* Fault Type Title */}
                  {isEditing ? (
                    <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                      <label className="text-[11px] font-semibold text-[#707070] block">Fault Type</label>
                      <input
                        type="text"
                        value={editFaultType}
                        onChange={(e) => setEditFaultType(e.target.value)}
                        className="w-full bg-[#F7F7F7] border border-[#111111] rounded-lg px-3 py-1.5 text-xs font-semibold text-[#111111]"
                      />
                    </div>
                  ) : (
                    <h2 className="text-base font-bold text-[#111111] leading-snug">
                      {ev.fault_type || 'Unknown Event'}
                    </h2>
                  )}

                  {/* Needed Info Grid */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3" onClick={isEditing ? (e) => e.stopPropagation() : undefined}>
                      <span className="text-[11px] text-[#707070] block">Suspected Branch</span>
                      {isEditing ? (
                        <input
                          type="text"
                          value={editBranch}
                          onChange={(e) => setEditBranch(e.target.value)}
                          className="mt-1 w-full bg-white border border-[#111111] rounded px-2 py-1 text-xs font-mono"
                        />
                      ) : (
                        <span className="font-mono font-bold text-[#111111] mt-0.5 block">
                          {ev.suspected_branch || '—'}
                        </span>
                      )}
                    </div>

                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3" onClick={isEditing ? (e) => e.stopPropagation() : undefined}>
                      <span className="text-[11px] text-[#707070] block">Estimated Distance</span>
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          value={editDistance}
                          onChange={(e) => setEditDistance(e.target.value)}
                          className="mt-1 w-full bg-white border border-[#111111] rounded px-2 py-1 text-xs font-mono"
                        />
                      ) : (
                        <span className="font-mono font-bold text-[#111111] tabular-nums mt-0.5 block">
                          {formatDistanceKm(ev.estimated_distance_km)}
                        </span>
                      )}
                    </div>

                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[11px] text-[#707070] block">Phase Voltage (V RMS)</span>
                      <span className="font-mono font-semibold text-[#111111] tabular-nums mt-0.5 block truncate" title={vRms !== '—' ? `${vRms} V` : 'Not available'}>
                        {vRms !== '—' ? `${vRms} V` : '—'}
                      </span>
                    </div>

                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[11px] text-[#707070] block">Phase Current (A RMS)</span>
                      <span className="font-mono font-semibold text-[#111111] tabular-nums mt-0.5 block truncate" title={iRms !== '—' ? `${iRms} A` : 'Not available'}>
                        {iRms !== '—' ? `${iRms} A` : '—'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Footer & Card Actions */}
                <div className="pt-3 border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] text-[#707070] truncate max-w-[210px]">
                    {ev.data_origin || 'Analytical Engine'} · <span className="font-mono tabular-nums">{Number.isFinite(Number(ev.duration_ms)) ? ev.duration_ms : 0} ms</span>
                  </span>

                  <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === ev.analysis_id}
                          onClick={() => saveEdit(ev.analysis_id)}
                          className="inline-flex items-center gap-1 bg-[#111111] text-white px-2.5 py-1.5 rounded-lg font-semibold"
                        >
                          <Check className="h-3.5 w-3.5" /> Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 border border-[#E5E5E5] bg-white px-2.5 py-1.5 rounded-lg text-[#707070]"
                        >
                          <X className="h-3.5 w-3.5" /> Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        {permissions.export_reports_pdf && (
                          <button
                            type="button"
                            onClick={() => {
                              exportFaultReportPdf(ev);
                              onAuditLog(
                                'Reports',
                                'REPORT_PDF_EXPORTED',
                                `Exported PDF from Fault Events for ${ev.analysis_id}`,
                                ev.analysis_id
                              );
                            }}
                            className="bg-[#FDF2F2] hover:bg-[#D92332] hover:text-white text-[#D92332] border border-[#F5C2C7] font-semibold px-2.5 py-1.5 rounded-lg transition-colors"
                          >
                            PDF
                          </button>
                        )}
                        {permissions.edit_fault_events && (
                          <button
                            type="button"
                            onClick={() => startEdit(ev)}
                            title="Edit event"
                            className="p-1.5 rounded-lg border border-[#E5E5E5] text-[#707070] hover:text-[#111111] hover:border-[#111111] transition-colors"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {permissions.delete_fault_events && (
                          <button
                            type="button"
                            disabled={busyId === ev.analysis_id}
                            onClick={async () => {
                              setBusyId(ev.analysis_id);
                              try {
                                await onDeleteEvent(ev.analysis_id);
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            title="Delete event"
                            className="p-1.5 rounded-lg border border-[#E5E5E5] text-[#707070] hover:text-[#D92332] hover:border-[#D92332] transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* -------------------- 2. DATA SOURCES VIEW -------------------- */
interface DataSourcesViewProps {
  dataSources: DataSourceRecord[];
  feeders: FeederSummary[];
  loading?: boolean;
  loadError?: string | null;
  onRefresh?: () => Promise<void> | void;
  canUpload: boolean;
  onGoToUpload: () => void;
}

export const DataSourcesView: React.FC<DataSourcesViewProps> = ({
  dataSources,
  feeders,
  loading = false,
  loadError = null,
  onRefresh,
  canUpload,
  onGoToUpload,
}) => {
  return (
    <div className="space-y-6 animate-enter">
      <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-[#111111]">Data Sources & Distribution Feeders</h1>
            <p className="text-xs text-[#707070]">
              Uploaded measurement records, feeder circuit models, and data validation statuses.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {onRefresh && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void onRefresh()}
                title="Refresh data sources"
                className="bg-white hover:bg-[#F7F7F7] border border-[#E5E5E5] hover:border-[#111111] text-[#111111] text-xs font-semibold px-3 py-2.5 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
            {canUpload && (
              <button
                type="button"
                onClick={onGoToUpload}
                className="bg-[#D92332] hover:bg-[#B91C2B] text-white text-xs font-semibold px-4 py-2.5 rounded-lg whitespace-nowrap shrink-0 transition-colors"
              >
                Upload Measurements
              </button>
            )}
          </div>
        </div>

        {loadError && (
          <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[#111111]">
            <Database className="h-4 w-4 text-[#D92332]" />
            <span>Registered Datasets & Circuit Models</span>
          </div>
          <span className="text-[11px] font-mono text-[#707070] tabular-nums">
            {dataSources.length} dataset{dataSources.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E5E5] text-[#707070]">
                <th className="py-2.5 pr-3">ID</th>
                <th className="py-2.5 px-3">File / Model</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Feeder</th>
                <th className="py-2.5 px-3 text-right">Rows / Nodes</th>
                <th className="py-2.5 px-3">Validation</th>
                <th className="py-2.5 px-3">Source Classification</th>
                <th className="py-2.5 pl-3">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E5]">
              {dataSources.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#707070]">
                    {loading ? 'Loading uploaded measurement datasets...' : 'No measurement datasets uploaded yet.'}
                  </td>
                </tr>
              ) : (
                dataSources.map((ds) => (
                  <tr key={ds.id} className="hover:bg-[#F7F7F7] transition-colors">
                    <td className="py-3 pr-3 font-mono font-bold text-[#D92332] whitespace-nowrap">{ds.id}</td>
                    <td className="py-3 px-3 font-medium text-[#111111]">{ds.file_name || 'Measurement File'}</td>
                    <td className="py-3 px-3 text-[#707070]">{ds.file_type || 'DATA'}</td>
                    <td className="py-3 px-3 font-mono">{ds.feeder_id || 'IEEE-13'}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">{ds.rows_count ?? 0}</td>
                    <td className="py-3 px-3 font-semibold text-[#111111]">{ds.validation_status || 'Validated'}</td>
                    <td className="py-3 px-3 text-[#707070]">{ds.source_kind || 'Uploaded Measurement Dataset'}</td>
                    <td className="py-3 pl-3 font-mono text-[11px] text-[#707070] whitespace-nowrap tabular-nums">
                      {formatEventTimestamp(ds.uploaded_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-3 animate-card-in">
        <h2 className="text-sm font-bold text-[#111111]">Configured Distribution Feeders</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs animate-stagger">
          {feeders.map((f) => (
            <div key={f.feeder_id} className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-4 space-y-1">
              <div className="font-bold text-[#111111]">{f.feeder_name}</div>
              <div className="text-[#707070]">{f.model_source}</div>
              <div className="font-mono text-[#111111] pt-1 tabular-nums">
                {f.node_count} buses · {f.branch_count} branches · {f.total_length_km} km
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* -------------------- 3. DYNAMIC INFORMATIVE REPORTS VIEW -------------------- */
const REPORT_CHART_COLORS = ['#D92332', '#111111', '#525252', '#B91C2B', '#737373'];

interface ReportsViewProps {
  reports: ReportRecord[];
  events: FaultAnalysisResult[];
  feeders?: FeederSummary[];
  loading?: boolean;
  loadError?: string | null;
  onRefresh?: () => Promise<void> | void;
  permissions: UserPermissions;
  onAuditLog: (module: string, action: string, details: string, targetId?: string) => void;
}

function formatReportDate(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  reports,
  events,
  feeders: configuredFeeders = [],
  loading = false,
  loadError = null,
  onRefresh,
  permissions,
  onAuditLog,
}) => {
  const [query, setQuery] = useState('');
  const [feederFilter, setFeederFilter] = useState('ALL');
  const [selectedReportId, setSelectedReportId] = useState<string | null>(reports[0]?.report_id || null);

  useEffect(() => {
    if (!selectedReportId && reports.length > 0) {
      setSelectedReportId(reports[0].report_id);
    }
  }, [reports, selectedReportId]);

  const feederFilterOptions = useMemo(() => {
    const ids = new Set<string>();
    configuredFeeders.forEach((f) => {
      if (f.feeder_id) ids.add(f.feeder_id);
    });
    reports.forEach((r) => {
      if (r.feeder_id) ids.add(r.feeder_id);
    });
    events.forEach((e) => {
      if (e.feeder_id) ids.add(e.feeder_id);
    });
    return [
      { value: 'ALL', label: 'All Feeders' },
      ...Array.from(ids).map((fid) => {
        const match = configuredFeeders.find((f) => f.feeder_id === fid);
        return {
          value: fid,
          label: fid,
          sublabel: match?.feeder_name,
        };
      }),
    ];
  }, [configuredFeeders, reports, events]);

  const feeders = useMemo(
    () => feederFilterOptions.map((o) => o.value),
    [feederFilterOptions]
  );

  const filteredReports = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reports.filter((r) => {
      const matchFeeder = feederFilter === 'ALL' || r.feeder_id === feederFilter;
      const matchQ =
        !q ||
        (r.report_id || '').toLowerCase().includes(q) ||
        (r.title || '').toLowerCase().includes(q) ||
        (r.suspected_branch || '').toLowerCase().includes(q);
      return matchFeeder && matchQ;
    });
  }, [reports, query, feederFilter]);

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      const matchFeeder = feederFilter === 'ALL' || ev.feeder_id === feederFilter;
      const matchQ =
        !q ||
        (ev.analysis_id || '').toLowerCase().includes(q) ||
        (ev.fault_type || '').toLowerCase().includes(q) ||
        (ev.suspected_branch || '').toLowerCase().includes(q);
      return matchFeeder && matchQ;
    });
  }, [events, query, feederFilter]);

  const activeReport =
    filteredReports.find((r) => r.report_id === selectedReportId) || filteredReports[0] || null;
  const matchedEvent = activeReport
    ? events.find((e) => e.analysis_id === activeReport.analysis_id) ||
      events.find((e) => e.feeder_id === activeReport.feeder_id && e.suspected_branch === activeReport.suspected_branch) ||
      null
    : null;

  const avgDistanceKm = useMemo(() => {
    const valid = filteredReports.filter(
      (r) => r.estimated_distance_km !== null && r.estimated_distance_km !== undefined && Number.isFinite(Number(r.estimated_distance_km))
    );
    if (valid.length === 0) return null;
    const sum = valid.reduce((acc, r) => acc + Number(r.estimated_distance_km || 0), 0);
    return (sum / valid.length).toFixed(2);
  }, [filteredReports]);

  const detectedFaultCount = useMemo(
    () => filteredEvents.filter((e) => e.fault_detected).length,
    [filteredEvents]
  );

  const faultTypePieData = useMemo(() => {
    const counts = new Map<string, number>();
    if (filteredEvents.length > 0) {
      filteredEvents.forEach((ev) => {
        const ft = ev.fault_type || 'Unknown';
        const label = ft.split('(')[0].trim() || ft;
        counts.set(label, (counts.get(label) || 0) + 1);
      });
    } else {
      filteredReports.forEach((rep) => {
        const title = rep.title || 'Diagnostic Report';
        const parts = title.split('—');
        const label = (parts[1] || title).split('(')[0].trim();
        counts.set(label, (counts.get(label) || 0) + 1);
      });
    }
    return Array.from(counts.entries()).map(([name, value]) => ({ name, value }));
  }, [filteredEvents, filteredReports]);

  const feederBarData = useMemo(() => {
    const map = new Map<string, { feeder: string; reports: number; distSum: number; distCount: number }>();
    filteredReports.forEach((rep) => {
      const entry = map.get(rep.feeder_id) || { feeder: rep.feeder_id, reports: 0, distSum: 0, distCount: 0 };
      entry.reports += 1;
      if (rep.estimated_distance_km !== null) {
        entry.distSum += Number(rep.estimated_distance_km);
        entry.distCount += 1;
      }
      map.set(rep.feeder_id, entry);
    });
    return Array.from(map.values()).map((item) => ({
      feeder: item.feeder,
      reports: item.reports,
      avgDistanceKm: item.distCount > 0 ? Number((item.distSum / item.distCount).toFixed(2)) : 0,
    }));
  }, [filteredReports]);

  const phaseComparisonData = useMemo(() => {
    if (!matchedEvent) return [];
    const phases = ['Phase A', 'Phase B', 'Phase C'];
    return phases.map((phase, idx) => ({
      phase,
      voltageRms: Number(matchedEvent.electrical_evidence?.v_rms?.[idx] ?? 0),
      currentRms: Number(matchedEvent.electrical_evidence?.i_rms?.[idx] ?? 0),
    }));
  }, [matchedEvent]);

  return (
    <div className="space-y-6 animate-enter">
      {/* Interactive Dynamic Summary KPI Strip */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E5] animate-stagger overflow-hidden">
        <button
          type="button"
          onClick={() => {
            setFeederFilter('ALL');
            setQuery('');
          }}
          className={`text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none ${
            feederFilter === 'ALL' && !query ? 'border-t-2 border-t-[#D92332]' : ''
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Generated Reports
          </div>
          <div className="text-2xl font-extrabold text-[#111111] tabular-nums mt-1">
            {filteredReports.length}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">Click to reset filters</div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (feeders.length <= 1) return;
            const idx = feeders.indexOf(feederFilter);
            setFeederFilter(feeders[(idx + 1) % feeders.length]);
          }}
          className="text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Feeders Covered
          </div>
          <div className="text-2xl font-extrabold text-[#D92332] tabular-nums mt-1">
            {Math.max(0, feeders.length - 1)}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">
            {feederFilter === 'ALL' ? 'Click to filter by feeder' : `Showing ${feederFilter}`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            const firstFault = filteredEvents.find((e) => e.fault_detected);
            if (!firstFault) return;
            const rep = filteredReports.find((r) => r.analysis_id === firstFault.analysis_id);
            if (rep) setSelectedReportId(rep.report_id);
          }}
          className="text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Confirmed Faults
          </div>
          <div className="text-2xl font-extrabold text-[#D92332] tabular-nums mt-1">
            {detectedFaultCount}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">Click to inspect latest fault</div>
        </button>

        <button
          type="button"
          onClick={() => {
            const withDist = filteredReports
              .filter((r) => r.estimated_distance_km !== null)
              .sort((a, b) => Number(b.estimated_distance_km || 0) - Number(a.estimated_distance_km || 0));
            if (withDist[0]) setSelectedReportId(withDist[0].report_id);
          }}
          className="text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Mean Estimated Distance
          </div>
          <div className="text-2xl font-extrabold text-[#111111] tabular-nums mt-1">
            {avgDistanceKm !== null ? `${avgDistanceKm} km` : '—'}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">Click to inspect furthest fault</div>
        </button>
      </div>

      {/* Real-Data Pie Chart & Bar Chart Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-stagger">
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">
                Fault Classification Share
              </h2>
              <p className="text-xs text-[#707070] mt-0.5">
                Proportional breakdown across recorded diagnostic reports
              </p>
            </div>
            <PieChartIcon className="h-4 w-4 text-[#D92332]" />
          </div>

          <div className="h-64 w-full">
            {faultTypePieData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={faultTypePieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="48%"
                    innerRadius={52}
                    outerRadius={84}
                    paddingAngle={3}
                  >
                    {faultTypePieData.map((entry, index) => (
                      <Cell
                        key={entry.name}
                        fill={REPORT_CHART_COLORS[index % REPORT_CHART_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#111111',
                      borderColor: '#111111',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#707070]">
                Run a fault analysis to populate fault classification proportions.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">
                Feeder Reports & Mean Distance
              </h2>
              <p className="text-xs text-[#707070] mt-0.5">
                Report volume and average estimated fault distance (km) by feeder
              </p>
            </div>
          </div>

          <div className="h-64 w-full">
            {feederBarData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={feederBarData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                  <XAxis dataKey="feeder" stroke="#707070" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="left" allowDecimals={false} stroke="#707070" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="right" orientation="right" stroke="#707070" tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#111111',
                      borderColor: '#111111',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    yAxisId="left"
                    dataKey="reports"
                    name="Reports"
                    fill="#D92332"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    yAxisId="right"
                    dataKey="avgDistanceKm"
                    name="Avg Distance (km)"
                    fill="#111111"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#707070]">
                Run a fault analysis to populate feeder comparison metrics.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Reports Workspace: List + Clean Diagnostic Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="relative z-20 lg:col-span-6 bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E5E5] pb-4">
            <div>
              <h1 className="text-lg font-bold text-[#111111]">Engineering Diagnostic Reports</h1>
              <p className="text-xs text-[#707070]">
                Select any report to inspect electrical measurements or export PDF/CSV.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onRefresh && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void onRefresh()}
                  title="Refresh reports"
                  className="bg-white hover:bg-[#F7F7F7] border border-[#E5E5E5] hover:border-[#111111] text-[#111111] text-xs font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              )}
              {permissions.export_reports_csv && (
                <button
                  type="button"
                  disabled={events.length === 0}
                  onClick={() => {
                    downloadFaultEventsCsv(events, 'gridsight_all_reports_summary.csv');
                    onAuditLog('Reports', 'REPORT_SUMMARY_CSV_EXPORTED', `Exported summary CSV (${events.length} records)`);
                  }}
                  className="bg-[#111111] hover:bg-[#191919] disabled:opacity-40 text-white text-xs font-semibold px-3.5 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </button>
              )}
            </div>
          </div>

          {loadError && (
            <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg px-3.5 py-2.5 text-xs flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          <div className="relative z-30 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search report ID, feeder, or branch..."
                className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#111111]"
              />
            </div>
            <div className="w-44 relative z-30">
              <SelectDropdown
                ariaLabel="Filter Reports by Feeder"
                value={feederFilter}
                options={feederFilterOptions}
                onChange={setFeederFilter}
              />
            </div>
          </div>

          <div className="space-y-2">
            {filteredReports.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#707070]">
                {loading
                  ? 'Loading diagnostic reports...'
                  : reports.length === 0
                  ? 'No reports available yet. Run a fault analysis to generate a diagnostic report.'
                  : 'No reports match the current filter criteria.'}
              </div>
            ) : (
              filteredReports.map((rep, idx) => {
                const isSelected = activeReport?.report_id === rep.report_id;
                return (
                  <button
                    key={rep.report_id}
                    type="button"
                    style={{ animationDelay: `${Math.min(idx * 25, 180)}ms` }}
                    onClick={() => setSelectedReportId(rep.report_id)}
                    className={`animate-row-in w-full text-left p-4 rounded-lg border transition-all duration-150 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#111111] text-white border-[#111111]'
                        : 'bg-[#FFFFFF] hover:bg-[#F7F7F7] text-[#111111] border-[#E5E5E5]'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <FileText className="h-4 w-4 text-[#D92332] shrink-0" />
                        <span className="font-mono font-bold text-[#D92332]">
                          {rep.report_id}
                        </span>
                        <span className="opacity-50">·</span>
                        <span className="font-semibold truncate">{rep.title || 'Diagnostic Report'}</span>
                      </div>
                      <div className={`text-[11px] font-mono tabular-nums ${isSelected ? 'text-[#D4D4D4]' : 'text-[#707070]'}`}>
                        Branch {rep.suspected_branch || '—'} ·{' '}
                        {formatDistanceKm(rep.estimated_distance_km)}
                      </div>
                    </div>
                    <div className={`text-[11px] font-mono shrink-0 ${isSelected ? 'text-[#A3A3A3]' : 'text-[#707070]'}`}>
                      {formatReportDate(rep.created_at)}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Clean Informative Diagnostic Preview */}
        <div className="relative z-10 lg:col-span-6 bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5 animate-card-in">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">
                Diagnostic Summary
              </h2>
              <p className="text-xs text-[#707070]">Selected report measurements & topology ranking</p>
            </div>
            {activeReport && permissions.export_reports_pdf && matchedEvent && (
              <button
                type="button"
                onClick={() => {
                  exportFaultReportPdf(matchedEvent);
                  onAuditLog(
                    'Reports',
                    'REPORT_PDF_EXPORTED',
                    `Downloaded PDF diagnostic report ${activeReport.report_id}`,
                    activeReport.report_id
                  );
                }}
                className="bg-[#D92332] hover:bg-[#B91C2B] text-white text-xs font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download PDF</span>
              </button>
            )}
          </div>

          {!activeReport ? (
            <div className="py-12 text-center text-xs text-[#707070]">
              Select a report on the left to inspect its engineering metrics.
            </div>
          ) : (
            <div key={activeReport.report_id} className="space-y-4 text-xs animate-enter">
              <div>
                <div className="font-mono text-[#D92332] font-bold">{activeReport.report_id}</div>
                <div className="text-base font-bold text-[#111111] mt-0.5">{activeReport.title || 'Diagnostic Report'}</div>
                <div className="text-[11px] text-[#707070] mt-0.5">
                  Generated {formatEventTimestamp(activeReport.created_at)}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3.5">
                <div>
                  <span className="text-[#707070] block">Feeder</span>
                  <span className="font-mono font-bold text-[#111111]">{activeReport.feeder_id || 'IEEE-13'}</span>
                </div>
                <div>
                  <span className="text-[#707070] block">Suspected Branch</span>
                  <span className="font-mono font-bold text-[#D92332]">{activeReport.suspected_branch || '—'}</span>
                </div>
                <div>
                  <span className="text-[#707070] block">Est. Distance</span>
                  <span className="font-mono font-bold text-[#111111] tabular-nums">
                    {formatDistanceKm(activeReport.estimated_distance_km)}
                  </span>
                </div>
                <div>
                  <span className="text-[#707070] block">Apparent Z</span>
                  <span className="font-mono font-bold text-[#111111] tabular-nums">
                    {matchedEvent && Number.isFinite(Number(matchedEvent.electrical_evidence?.apparent_impedance_ohm))
                      ? `${matchedEvent.electrical_evidence.apparent_impedance_ohm} Ω`
                      : '—'}
                  </span>
                </div>
              </div>

              {matchedEvent && (
                <>
                  {phaseComparisonData.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-bold text-[#111111]">Per-Phase RMS Voltage & Current</div>
                      <div className="h-44 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={phaseComparisonData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                            <XAxis dataKey="phase" stroke="#707070" tick={{ fontSize: 11 }} />
                            <YAxis stroke="#707070" tick={{ fontSize: 11 }} />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: '#111111',
                                borderColor: '#111111',
                                color: '#FFFFFF',
                                fontSize: '12px',
                              }}
                            />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar dataKey="voltageRms" name="V_rms (V)" fill="#111111" radius={[3, 3, 0, 0]} />
                            <Bar dataKey="currentRms" name="I_rms (A)" fill="#D92332" radius={[3, 3, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 font-mono bg-[#111111] text-white rounded-lg p-3.5 text-[11px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[#A3A3A3]">V_rms (A/B/C):</span>
                      <span>{formatRmsValues(matchedEvent.electrical_evidence?.v_rms)} V</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#A3A3A3]">I_rms (A/B/C):</span>
                      <span>{formatRmsValues(matchedEvent.electrical_evidence?.i_rms)} A</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#A3A3A3]">Seq V0/V1/V2:</span>
                      <span>
                        {matchedEvent.electrical_evidence?.voltage_sequence?.zero_seq_mag ?? '—'} /{' '}
                        {matchedEvent.electrical_evidence?.voltage_sequence?.pos_seq_mag ?? '—'} /{' '}
                        {matchedEvent.electrical_evidence?.voltage_sequence?.neg_seq_mag ?? '—'} V
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#A3A3A3]">Method:</span>
                      <span className="text-[#D92332] font-semibold">{matchedEvent.distance_method || '—'}</span>
                    </div>
                  </div>

                  {Array.isArray(matchedEvent.candidates) && matchedEvent.candidates.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-bold text-[#111111]">Top Candidate Sections</div>
                      <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-lg overflow-hidden">
                        {matchedEvent.candidates.slice(0, 3).map((c) => (
                          <div key={c.branch_id} className="px-3 py-2 flex items-center justify-between bg-white">
                            <div>
                              <span className="font-mono font-bold text-[#D92332] mr-2">#{c.rank}</span>
                              <span className="font-mono font-semibold text-[#111111]">{c.branch_id}</span>
                              <span className="text-[#707070] ml-2">({c.from_bus} → {c.to_bus})</span>
                            </div>
                            <span className="font-mono font-bold text-[#111111] tabular-nums">
                              {c.heuristic_score}/100
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* -------------------- 4. SETTINGS + USER & PERMISSIONS VIEW -------------------- */
interface SettingsViewProps {
  currentUserId: string | null;
  userEmail: string | null;
  userName: string;
  isDemoSession: boolean;
  reducedMotion: boolean;
  onToggleReducedMotion: (val: boolean) => void;
  backendConnected: boolean;
  permissions: UserPermissions;
  managedUsers: ManagedUser[];
  onCreateUser: (payload: { full_name: string; email: string; password: string }) => Promise<void>;
  onSaveUserPermissions: (userId: string, nextPerms: UserPermissions) => Promise<void>;
  onSignOut: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUserId,
  userEmail,
  userName,
  isDemoSession,
  reducedMotion,
  onToggleReducedMotion,
  backendConnected,
  permissions,
  managedUsers,
  onCreateUser,
  onSaveUserPermissions,
  onSignOut,
}) => {
  // Add User Form — strictly ONLY Full Name, Email, Password (no role field)
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);
  const [userFormFeedback, setUserFormFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Per-User Permission Matrix
  const [selectedUserId, setSelectedUserId] = useState<string>(
    managedUsers[0]?.id || currentUserId || 'demo-session'
  );
  const [draftPermissions, setDraftPermissions] = useState<UserPermissions>(
    managedUsers[0]?.permissions || permissions
  );
  const [savingPerms, setSavingPerms] = useState(false);
  const [permFeedback, setPermFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const matched = managedUsers.find((u) => u.id === selectedUserId) || managedUsers[0];
    if (matched) {
      setSelectedUserId(matched.id);
      setDraftPermissions({ ...matched.permissions });
    }
  }, [managedUsers, selectedUserId]);

  const handleAddUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFormFeedback(null);
    setCreatingUser(true);
    try {
      await onCreateUser({
        full_name: newFullName.trim(),
        email: newEmail.trim(),
        password: newPassword,
      });
      setNewFullName('');
      setNewEmail('');
      setNewPassword('');
      setUserFormFeedback({
        type: 'ok',
        text: 'User created. Configure their individual module, KPI, and action permissions below.',
      });
    } catch (err) {
      setUserFormFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to create user.',
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleTogglePerm = (key: PermissionKey) => {
    setDraftPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
    setPermFeedback(null);
  };

  const handleSavePermissions = async () => {
    if (!selectedUserId) return;
    setSavingPerms(true);
    setPermFeedback(null);
    try {
      await onSaveUserPermissions(selectedUserId, draftPermissions);
      setPermFeedback({ type: 'ok', text: 'User permissions saved and applied.' });
    } catch (err) {
      setPermFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save permissions.',
      });
    } finally {
      setSavingPerms(false);
    }
  };

  const selectedUser = managedUsers.find((u) => u.id === selectedUserId);
  const categories: ('Modules' | 'Dashboard KPIs' | 'Functions & Actions')[] = [
    'Modules',
    'Dashboard KPIs',
    'Functions & Actions',
  ];

  return (
    <div className="space-y-6 animate-enter">
      {/* Account & Motion Preferences */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5 animate-card-in">
        <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-4">
          <div>
            <h1 className="text-lg font-bold text-[#111111]">Platform Settings, Users & Permissions</h1>
            <p className="text-xs text-[#707070]">
              Manage engineering users, configure per-user access controls, and adjust interface preferences.
            </p>
          </div>
          <Settings className="h-5 w-5 text-[#D92332]" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-[#111111] flex items-center gap-1.5">
              <Shield className="h-4 w-4 text-[#D92332]" />
              <span>Active Session</span>
            </h2>
            <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-4 space-y-2">
              <div className="flex justify-between">
                <span className="text-[#707070]">Session Mode:</span>
                <span className="font-semibold text-[#111111]">
                  {isDemoSession ? 'Preview Workspace' : 'Authenticated Cloud Session'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707070]">Engineer Name:</span>
                <span className="font-semibold text-[#111111]">{userName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#707070]">Email:</span>
                <span className="font-mono text-[#111111]">{userEmail || 'Not signed in'}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={onSignOut}
              className="bg-[#111111] hover:bg-[#191919] text-white font-semibold px-4 py-2 rounded-lg text-xs flex items-center gap-2 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{isDemoSession ? 'Return to Sign-In Screen' : 'Sign Out'}</span>
            </button>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-bold text-[#111111] flex items-center gap-1.5">
              <Sliders className="h-4 w-4 text-[#D92332]" />
              <span>Accessibility & Motion</span>
            </h2>
            <label className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-4 flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-semibold text-[#111111]">Reduced Motion Mode</div>
                <div className="text-[#707070] mt-0.5">
                  Disables entrance transitions and animated metric counters.
                </div>
              </div>
              <input
                type="checkbox"
                checked={reducedMotion}
                onChange={(e) => onToggleReducedMotion(e.target.checked)}
                className="accent-[#D92332] h-4 w-4"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Add User + Granular Per-User Permission Matrix */}
      {permissions.manage_users_permissions ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Add User Form — Strictly Full Name, Email, Password ONLY */}
          <div className="lg:col-span-4 bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-4 animate-card-in">
            <div className="border-b border-[#E5E5E5] pb-3">
              <h2 className="text-sm font-bold text-[#111111] flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#D92332]" />
                <span>Add Engineer User</span>
              </h2>
              <p className="text-xs text-[#707070] mt-0.5">
                Create an account with Full Name, Email, and Password, then assign granular permissions.
              </p>
            </div>

            {userFormFeedback && (
              <div
                className={`rounded-lg p-3 text-xs font-medium border animate-enter ${
                  userFormFeedback.type === 'ok'
                    ? 'bg-[#F7F7F7] border-[#111111] text-[#111111]'
                    : 'bg-[#FDF2F2] border-[#D92332] text-[#B91C2B]'
                }`}
              >
                {userFormFeedback.text}
              </div>
            )}

            <form onSubmit={handleAddUserSubmit} className="space-y-3.5 text-xs">
              <div>
                <label htmlFor="add-user-name" className="font-bold text-[#111111] block mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <UserIcon className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="add-user-name"
                    type="text"
                    required
                    minLength={2}
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="Abebe Bikila"
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="add-user-email" className="font-bold text-[#111111] block mb-1">
                  Email
                </label>
                <div className="relative">
                  <Mail className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="add-user-email"
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="engineer@eeu.gov.et"
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="add-user-password" className="font-bold text-[#111111] block mb-1">
                  Password
                </label>
                <div className="relative">
                  <KeyRound className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="add-user-password"
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingUser}
                className="w-full bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-40 text-white font-semibold py-2.5 px-4 rounded-lg text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{creatingUser ? 'Creating User...' : 'Create User'}</span>
              </button>
            </form>

            {(!apiConfig.configured || !backendConnected) && (
              <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3 text-[11px] text-[#707070] flex items-start gap-2">
                <AlertCircle className="h-3.5 w-3.5 text-[#D92332] shrink-0 mt-0.5" />
                <span>
                  Creating new engineer accounts requires an active server connection. In preview mode, new accounts remain active for the current session only.
                </span>
              </div>
            )}
          </div>

          {/* Granular Per-User Permissions Matrix */}
          <div className="relative z-20 lg:col-span-8 bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5 animate-card-in">
            <div className="relative z-30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E5E5] pb-4">
              <div>
                <h2 className="text-sm font-bold text-[#111111] flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#D92332]" />
                  <span>Granular Per-User Permissions</span>
                </h2>
                <p className="text-xs text-[#707070]">
                  Control every module display, Dashboard KPI card, edit, delete, export, and admin function per user.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="w-64 sm:w-72 relative z-30">
                  <SelectDropdown
                    ariaLabel="Select User for Permissions"
                    value={selectedUserId}
                    options={managedUsers.map((u) => ({
                      value: u.id,
                      label: u.full_name || u.email,
                      sublabel: `${u.email}${u.role ? ` · ${u.role}` : ''}`,
                    }))}
                    onChange={(val) => {
                      setSelectedUserId(val);
                      setPermFeedback(null);
                    }}
                  />
                </div>

                <button
                  type="button"
                  disabled={savingPerms || !selectedUser}
                  onClick={handleSavePermissions}
                  className="bg-[#111111] hover:bg-[#191919] disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingPerms ? 'Saving...' : 'Save Permissions'}</span>
                </button>
              </div>
            </div>

            {permFeedback && (
              <div
                className={`rounded-lg p-3 text-xs font-medium border animate-enter ${
                  permFeedback.type === 'ok'
                    ? 'bg-[#F7F7F7] border-[#111111] text-[#111111]'
                    : 'bg-[#FDF2F2] border-[#D92332] text-[#B91C2B]'
                }`}
              >
                {permFeedback.text}
              </div>
            )}

            {/* Quick Presets for Selected User */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-3.5 py-2.5">
              <span className="font-semibold text-[#111111]">
                Editing: <span className="text-[#D92332]">{selectedUser?.full_name || userName}</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDraftPermissions({ ...FULL_PERMISSIONS })}
                  className="px-2.5 py-1 rounded border border-[#111111] bg-white hover:bg-[#111111] hover:text-white font-semibold transition-colors"
                >
                  Enable All
                </button>
                <button
                  type="button"
                  onClick={() => setDraftPermissions({ ...DEFAULT_USER_PERMISSIONS })}
                  className="px-2.5 py-1 rounded border border-[#E5E5E5] bg-white hover:border-[#111111] font-semibold transition-colors"
                >
                  Standard Defaults
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftPermissions({
                      ...DEFAULT_USER_PERMISSIONS,
                      run_fault_analysis: false,
                      run_opendss_sim: false,
                      upload_data_sources: false,
                      edit_fault_events: false,
                      delete_fault_events: false,
                      manage_users_permissions: false,
                    })
                  }
                  className="px-2.5 py-1 rounded border border-[#E5E5E5] bg-white hover:border-[#D92332] hover:text-[#D92332] font-semibold transition-colors"
                >
                  View-Only
                </button>
              </div>
            </div>

            <div className="space-y-5">
              {categories.map((cat) => {
                const items = PERMISSION_CATALOG.filter((p) => p.category === cat);
                return (
                  <div key={cat} className="space-y-2.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-[#111111] border-b border-[#E5E5E5] pb-1.5">
                      {cat}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {items.map((item) => {
                        const enabled = Boolean(draftPermissions[item.key]);
                        return (
                          <label
                            key={item.key}
                            className={`border rounded-lg p-3 flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                              enabled
                                ? 'bg-[#FFFFFF] border-[#111111]'
                                : 'bg-[#F7F7F7] border-[#E5E5E5] opacity-80'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#111111]">{item.label}</div>
                              <div className="text-[11px] text-[#707070] mt-0.5">{item.description}</div>
                            </div>
                            <input
                              type="checkbox"
                              checked={enabled}
                              onChange={() => handleTogglePerm(item.key)}
                              className="accent-[#D92332] h-4 w-4 mt-0.5 shrink-0"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 text-xs text-[#707070] flex items-center gap-3">
          <Lock className="h-4 w-4 text-[#D92332] shrink-0" />
          <span>
            User provisioning and permission management require administrator access (<span className="font-mono text-[#111111]">manage_users_permissions</span>).
          </span>
        </div>
      )}
    </div>
  );
};
