import React, { useMemo, useState } from 'react';
import {
  Activity,
  Download,
  Filter,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';
import { AuditLogEntry } from '../types/grid';

interface AuditLogViewProps {
  logs: AuditLogEntry[];
  loading: boolean;
  canExportCsv: boolean;
  onExportCsvAudit: (filteredLogs: AuditLogEntry[]) => void;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({
  logs,
  loading,
  canExportCsv,
  onExportCsvAudit,
}) => {
  const [query, setQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');

  const modules = useMemo(() => {
    const unique = Array.from(new Set(logs.map((l) => l.module))).sort();
    return ['ALL', ...unique];
  }, [logs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      const matchModule = moduleFilter === 'ALL' || entry.module === moduleFilter;
      const matchQuery =
        !q ||
        entry.actor_name.toLowerCase().includes(q) ||
        entry.actor_email.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.module.toLowerCase().includes(q) ||
        entry.details.toLowerCase().includes(q) ||
        (entry.target_id || '').toLowerCase().includes(q);
      return matchModule && matchQuery;
    });
  }, [logs, query, moduleFilter]);

  const uniqueActors = useMemo(
    () => new Set(logs.map((l) => l.actor_email).filter(Boolean)).size,
    [logs]
  );

  const exportCsv = () => {
    const headers = ['Timestamp', 'Actor', 'Email', 'Module', 'Action', 'Target ID', 'Details'];
    const rows = filtered.map((l) => [
      l.created_at,
      l.actor_name,
      l.actor_email,
      l.module,
      l.action,
      l.target_id || '',
      l.details,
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
            const nextActor = currentIdx === -1 || currentIdx === actors.length - 1 ? actors[0] : actors[currentIdx + 1];
            setQuery(nextActor);
          }}
          className="text-left p-5 transition-colors hover:bg-[#F7F7F7] focus:outline-none"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#707070]">
            Active Actors
          </div>
          <div className="text-2xl font-extrabold text-[#D92332] tabular-nums mt-1">
            {uniqueActors}
          </div>
          <div className="text-xs text-[#707070] mt-0.5">Click to cycle filter by actor</div>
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
            {moduleFilter === 'ALL' ? 'Click to cycle module filter' : `Module: ${moduleFilter}`}
          </div>
        </button>
      </div>

      {/* Controls & Dynamic Activity Timeline */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-[#E5E5E5] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#D92332]" />
              <h1 className="text-lg font-bold text-[#111111]">Audit Trail & Activity Log</h1>
            </div>
            <p className="text-xs text-[#707070] mt-0.5">
              Chronological record of authentication, fault analyses, OpenDSS runs, exports, edits, and permission updates.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search actor, action, target..."
                className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#111111] transition-colors"
              />
            </div>

            <div className="relative flex items-center">
              <Filter className="h-3.5 w-3.5 text-[#707070] absolute left-3 pointer-events-none" />
              <select
                aria-label="Filter Audit Module"
                value={moduleFilter}
                onChange={(e) => setModuleFilter(e.target.value)}
                className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs font-semibold text-[#111111] focus:outline-none focus:border-[#111111]"
              >
                {modules.map((m) => (
                  <option key={m} value={m}>
                    {m === 'ALL' ? 'All Modules' : m}
                  </option>
                ))}
              </select>
            </div>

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

        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-14 bg-[#F7F7F7] rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center space-y-2 text-xs text-[#707070]">
            <Activity className="h-7 w-7 text-[#D92332] mx-auto opacity-80" />
            <div className="font-semibold text-[#111111]">No Audit Activities Recorded</div>
            <p>Perform an action in the workspace to record live audit entries.</p>
          </div>
        ) : (
          <div className="space-y-2.5 animate-stagger">
            {filtered.map((entry, idx) => {
              const isDanger =
                entry.action.includes('DELETED') ||
                entry.action.includes('SIGN_OUT') ||
                entry.action.includes('FAILED');
              const isHighlight =
                entry.action.includes('CREATED') ||
                entry.action.includes('UPDATED') ||
                entry.action.includes('FAULT');

              return (
                <div
                  key={entry.id}
                  style={{ animationDelay: `${Math.min(idx * 30, 240)}ms` }}
                  className="animate-row-in bg-[#FFFFFF] hover:bg-[#F7F7F7] border border-[#E5E5E5] hover:border-[#111111] rounded-lg p-3.5 transition-all duration-150 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 h-8 w-8 rounded-md flex items-center justify-center shrink-0 border ${
                        isDanger
                          ? 'bg-[#D92332] border-[#D92332] text-white'
                          : isHighlight
                          ? 'bg-[#111111] border-[#111111] text-white'
                          : 'bg-[#F7F7F7] border-[#E5E5E5] text-[#111111]'
                      }`}
                    >
                      <User className="h-3.5 w-3.5" />
                    </div>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-[#111111]">{entry.action}</span>
                        <span className="text-[#707070]" aria-hidden="true">·</span>
                        <span className="font-semibold text-[#D92332]">{entry.module}</span>
                        {entry.target_id && (
                          <>
                            <span className="text-[#707070]" aria-hidden="true">·</span>
                            <span className="font-mono text-[#111111]">{entry.target_id}</span>
                          </>
                        )}
                      </div>
                      <div className="text-xs text-[#111111] break-words">{entry.details}</div>
                      <div className="text-[11px] text-[#707070] flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#111111]">{entry.actor_name}</span>
                        <span className="font-mono">{entry.actor_email}</span>
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] font-mono text-[#707070] tabular-nums shrink-0 sm:text-right">
                    {new Date(entry.created_at).toLocaleString()}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
