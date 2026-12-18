import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Clock,
  Download,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import { AuditLogEntry } from '../types/grid';
import { SelectDropdown } from './SelectDropdown';

interface AuditLogViewProps {
  logs: AuditLogEntry[];
  loading: boolean;
  loadError?: string | null;
  onRefresh?: () => Promise<void> | void;
  canExportCsv: boolean;
  onExportCsvAudit: (filteredLogs: AuditLogEntry[]) => void;
}

function getInitials(name?: string | null): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SY';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatAuditTimestamp(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({
  logs,
  loading,
  loadError = null,
  onRefresh,
  canExportCsv,
  onExportCsvAudit,
}) => {
  const [query, setQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');

  const modules = useMemo(() => {
    const unique = Array.from(new Set(logs.map((l) => l.module || 'System'))).sort();
    return ['ALL', ...unique];
  }, [logs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      const mod = entry.module || 'System';
      const matchModule = moduleFilter === 'ALL' || mod === moduleFilter;
      const matchQuery =
        !q ||
        (entry.actor_name || '').toLowerCase().includes(q) ||
        (entry.actor_email || '').toLowerCase().includes(q) ||
        (entry.action || '').toLowerCase().includes(q) ||
        mod.toLowerCase().includes(q) ||
        (entry.details || '').toLowerCase().includes(q) ||
        (entry.target_id || '').toLowerCase().includes(q);
      return matchModule && matchQuery;
    });
  }, [logs, query, moduleFilter]);

  const uniqueActors = useMemo(
    () => new Set(logs.map((l) => l.actor_email).filter(Boolean)).size,
    [logs]
  );

  const exportCsv = () => {
    const headers = ['Timestamp', 'User', 'Email', 'Module', 'Action', 'Target ID', 'Details'];
    const rows = filtered.map((l) => [
      l.created_at || '',
      l.actor_name || 'System',
      l.actor_email || 'system',
      l.module || 'System',
      l.action || 'EVENT',
      l.target_id || '',
      l.details || '',
    ]);
    const csvContent = [headers, ...rows]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'gridsight_audit_log.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onExportCsvAudit(filtered);
  };

  return (
    <div className="space-y-6 animate-enter">
      {/* Interactive Summary KPI Strip */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E5] animate-stagger overflow-hidden">
        <button
          type="button"
          onClick={() => {
            setModuleFilter('ALL');
            setQuery('');
          }}
          className={`text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none ${
            moduleFilter === 'ALL' && !query ? 'border-t-2 border-t-[#D92332]' : ''
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Total Activity Records
          </div>
          <div className="text-2xl font-extrabold text-[#111111] tabular-nums mt-1">
            {logs.length}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">Click to show all records</div>
        </button>

        <button
          type="button"
          onClick={() => {
            const actors = Array.from(new Set(logs.map((l) => l.actor_email).filter(Boolean)));
            if (actors.length === 0) return;
            const currentIdx = actors.indexOf(query);
            const nextActor =
              currentIdx === -1 || currentIdx === actors.length - 1 ? actors[0] : actors[currentIdx + 1];
            setQuery(nextActor);
          }}
          className="text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Active Users
          </div>
          <div className="text-2xl font-extrabold text-[#D92332] tabular-nums mt-1">
            {uniqueActors}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">Click to filter by user</div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (modules.length <= 1) return;
            const idx = modules.indexOf(moduleFilter);
            const next = modules[(idx + 1) % modules.length];
            setModuleFilter(next);
          }}
          className="text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Filtered Entries
          </div>
          <div className="text-2xl font-extrabold text-[#111111] tabular-nums mt-1">
            {filtered.length}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">
            {moduleFilter === 'ALL' ? 'Click to filter by module' : `Module: ${moduleFilter}`}
          </div>
        </button>
      </div>

      {/* Filter Header Card */}
      <div className="relative z-20 bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4 animate-card-in">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#D92332]" />
              <h1 className="text-lg font-bold text-[#111111]">Audit Trail & Activity Log</h1>
            </div>
            <p className="text-xs text-[#707070] mt-0.5">
              Chronological cards of sign-ins, fault analyses, simulations, exports, edits, and access updates.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search user, action, target..."
                className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#111111] transition-colors"
              />
            </div>

            <div className="w-44 relative z-30">
              <SelectDropdown
                ariaLabel="Filter Audit Module"
                value={moduleFilter}
                prefixIcon={<Filter className="h-3.5 w-3.5" />}
                options={modules.map((m) => ({
                  value: m,
                  label: m === 'ALL' ? 'All Modules' : m,
                }))}
                onChange={setModuleFilter}
              />
            </div>

            {onRefresh && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void onRefresh()}
                title="Refresh audit log"
                className="bg-white hover:bg-[#F7F7F7] border border-[#E5E5E5] hover:border-[#111111] text-[#111111] text-xs font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}

            {canExportCsv && (
              <button
                type="button"
                onClick={exportCsv}
                disabled={filtered.length === 0}
                className="bg-[#111111] hover:bg-[#191919] disabled:opacity-40 text-white text-xs font-semibold px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap"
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
      </div>

      {/* Card Grid */}
      {loading ? (
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-40 bg-white border border-[#E5E5E5] rounded-xl p-5 animate-pulse space-y-3">
              <div className="h-3 w-24 bg-[#E5E5E5] rounded" />
              <div className="h-4 w-3/4 bg-[#F7F7F7] rounded" />
              <div className="h-8 w-full bg-[#F7F7F7] rounded" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="relative z-10 bg-white border border-[#E5E5E5] rounded-xl py-14 px-6 text-center space-y-2 text-xs text-[#707070] animate-card-in">
          <Activity className="h-7 w-7 text-[#D92332] mx-auto opacity-85" />
          <div className="font-bold text-sm text-[#111111]">No Audit Activities Recorded</div>
          <p>
            {logs.length === 0
              ? 'Platform activities will appear here as clean activity cards.'
              : 'No audit activities match the current filter criteria.'}
          </p>
        </div>
      ) : (
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 animate-stagger">
          {filtered.map((entry, idx) => {
            const actionStr = entry.action || 'EVENT';
            const actorName = entry.actor_name || 'System';
            const actorEmail = entry.actor_email || 'system';
            const isDanger =
              actionStr.includes('DELETED') ||
              actionStr.includes('SIGNED_OUT') ||
              actionStr.includes('FAILED');
            const isPrimary =
              actionStr.includes('CREATED') ||
              actionStr.includes('UPDATED') ||
              actionStr.includes('FAULT');

            const accentColor = isDanger
              ? 'bg-[#D92332]'
              : isPrimary
              ? 'bg-[#111111]'
              : 'bg-[#D4D4D4]';

            return (
              <article
                key={entry.id}
                style={{ animationDelay: `${Math.min(idx * 25, 220)}ms` }}
                className="animate-card-in bg-white border border-[#E5E5E5] hover:border-[#111111] rounded-xl overflow-hidden flex flex-col justify-between transition-all duration-150 hover:-translate-y-0.5 shadow-[0_6px_18px_-14px_rgba(17,17,17,0.18)]"
              >
                <div className={`h-1 w-full ${accentColor}`} />

                <div className="p-5 space-y-3 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#D92332]">
                      {entry.module || 'System'}
                    </span>
                    {entry.target_id && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-[#111111] bg-[#F7F7F7] border border-[#E5E5E5] px-2 py-0.5 rounded">
                        <Tag className="h-2.5 w-2.5 text-[#707070]" />
                        {entry.target_id}
                      </span>
                    )}
                  </div>

                  <div>
                    <div className="font-mono text-xs font-extrabold text-[#111111] tracking-tight">
                      {actionStr.replace(/_/g, ' ')}
                    </div>
                    <p className="text-xs text-[#404040] mt-1.5 leading-relaxed break-words">
                      {entry.details || '—'}
                    </p>
                  </div>
                </div>

                <div className="px-5 py-3 bg-[#F7F7F7] border-t border-[#E5E5E5] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`h-7 w-7 rounded-md flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                        isDanger
                          ? 'bg-[#D92332] text-white'
                          : 'bg-[#111111] text-white'
                      }`}
                    >
                      {getInitials(actorName)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#111111] truncate">
                        {actorName}
                      </div>
                      <div className="text-[10px] font-mono text-[#707070] truncate">
                        {actorEmail}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 text-[10px] font-mono text-[#707070] tabular-nums shrink-0">
                    <Clock className="h-3 w-3 text-[#707070]" />
                    <span>{formatAuditTimestamp(entry.created_at)}</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
