import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  FileText,
  GitBranch,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  FaultAnalysisResult,
  FeederSummary,
  NavTab,
  ReportRecord,
  UserPermissions,
} from '../types/grid';
import { AnimatedCounter } from './AnimatedCounter';

interface DashboardViewProps {
  userName: string;
  feeders: FeederSummary[];
  events: FaultAnalysisResult[];
  reports: ReportRecord[];
  backendConnected: boolean;
  supabaseAuthenticated: boolean;
  isDemoData: boolean;
  loading: boolean;
  reducedMotion: boolean;
  permissions: UserPermissions;
  onNavigate: (tab: NavTab) => void;
  onSelectFeeder: (feederId: string) => void;
  onLoadDemoFixtures: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  userName,
  feeders,
  events,
  reports,
  backendConnected,
  supabaseAuthenticated,
  isDemoData,
  loading,
  reducedMotion,
  permissions,
  onNavigate,
  onSelectFeeder,
  onLoadDemoFixtures,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [selectedKpi, setSelectedKpi] = useState<
    'health' | 'feeders' | 'analyses' | 'faults' | 'latency' | null
  >(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hours24 = now.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const amPm = hours24 >= 12 ? 'PM' : 'AM';
  const weekday = now.toLocaleDateString(undefined, { weekday: 'long' });
  const dateFormatted = now.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const activeFaultCount = events.filter((e) => e.fault_detected).length;
  const avgDurationMs =
    events.length > 0
      ? Math.round(events.reduce((acc, e) => acc + (e.duration_ms || 0), 0) / events.length)
      : 0;
  const validMeasurements = events.filter((e) => e.measurement_quality?.valid !== false).length;
  const qualityPct = events.length > 0 ? Math.round((validMeasurements / events.length) * 100) : 0;

  const faultTypeCounts = events.reduce<Record<string, number>>((acc, ev) => {
    const key = ev.fault_type.split('(')[0].trim();
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const distributionData = Object.entries(faultTypeCounts).map(([name, count]) => ({
    name,
    count,
  }));

  const activityData = events
    .slice(0, 8)
    .reverse()
    .map((ev, i) => ({
      label: ev.analysis_id.slice(-4) || `#${i + 1}`,
      durationMs: ev.duration_ms || 0,
      apparentZ: ev.electrical_evidence?.apparent_impedance_ohm || 0,
    }));

  const dataSourceLabel = isDemoData
    ? 'DEMONSTRATION DATA'
    : supabaseAuthenticated && backendConnected
    ? 'LIVE SUPABASE + FASTAPI'
    : supabaseAuthenticated
    ? 'LIVE SUPABASE DATABASE'
    : backendConnected
    ? 'FASTAPI SESSION ENGINE'
    : 'NO RECORDS LOADED';

  const kpiItems = [
    permissions.view_kpi_health && {
      key: 'health',
      label: 'Engine Health',
      icon: (
        <ShieldCheck className={`h-4 w-4 ${backendConnected ? 'text-[#111111]' : 'text-[#D92332]'}`} />
      ),
      value: <span className="text-lg font-extrabold text-[#111111]">{backendConnected ? 'Online' : 'Backend Offline'}</span>,
      sub: backendConnected ? 'FastAPI /api/health OK' : 'Awaiting FastAPI URL',
    },
    permissions.view_kpi_feeders && {
      key: 'feeders',
      label: 'Monitored Feeders',
      icon: <GitBranch className="h-4 w-4 text-[#D92332]" />,
      value: (
        <span className="text-2xl font-extrabold text-[#111111]">
          <AnimatedCounter value={feeders.length} reducedMotion={reducedMotion} />
        </span>
      ),
      sub: 'Configured topology models',
    },
    permissions.view_kpi_analyses && {
      key: 'analyses',
      label: 'Completed Analyses',
      icon: <Activity className="h-4 w-4 text-[#111111]" />,
      value: (
        <span className="text-2xl font-extrabold text-[#111111]">
          <AnimatedCounter value={events.length} reducedMotion={reducedMotion} />
        </span>
      ),
      sub: 'Stored fault evaluations',
    },
    permissions.view_kpi_faults && {
      key: 'faults',
      label: 'Faults Detected',
      icon: <AlertTriangle className="h-4 w-4 text-[#D92332]" />,
      value: (
        <span className="text-2xl font-extrabold text-[#D92332]">
          <AnimatedCounter value={activeFaultCount} reducedMotion={reducedMotion} />
        </span>
      ),
      sub: 'Active fault events',
    },
    permissions.view_kpi_latency && {
      key: 'latency',
      label: 'Avg Latency · Quality',
      icon: <Clock className="h-4 w-4 text-[#111111]" />,
      value: (
        <span className="text-2xl font-extrabold text-[#111111] tabular-nums">
          <AnimatedCounter value={avgDurationMs} suffix=" ms" reducedMotion={reducedMotion} />
        </span>
      ),
      sub: events.length > 0 ? `${qualityPct}% valid inputs` : 'No measurements yet',
    },
  ].filter(Boolean) as {
    key: string;
    label: string;
    icon: React.ReactNode;
    value: React.ReactNode;
    sub: string;
  }[];

  return (
    <div className="space-y-6 animate-enter">
      {/* Sharp Architectural Command Header + Dynamic Live Date/Time Widget */}
      <div className="bg-[#111111] text-white border border-[#191919] rounded-xl p-5 sm:p-6 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-5 animate-card-in">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#A3A3A3]">
            <span>ETHIOPIAN ELECTRIC UTILITY (EEU)</span>
            <span aria-hidden="true">/</span>
            <span className="text-[#D92332] font-bold">{dataSourceLabel}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
            Operations Overview — {userName}
          </h1>
          <p className="text-xs text-[#A3A3A3] max-w-2xl">
            Real-time distribution feeder supervision, waveform screening, and topology-ranked fault location.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            {permissions.view_analysis && (
              <button
                type="button"
                onClick={() => onNavigate('analysis')}
                className="bg-[#D92332] hover:bg-[#B91C2B] text-white text-xs font-bold px-4 py-2.5 rounded-lg transition-all duration-150 hover:-translate-y-0.5 flex items-center gap-2 whitespace-nowrap"
              >
                <Cpu className="h-4 w-4" />
                <span>Run Fault Analysis</span>
              </button>
            )}
            {permissions.view_network && (
              <button
                type="button"
                onClick={() => onNavigate('network')}
                className="bg-[#191919] hover:bg-[#262626] border border-[#333333] text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition-all duration-150 hover:-translate-y-0.5 flex items-center gap-2 whitespace-nowrap"
              >
                <GitBranch className="h-4 w-4 text-[#D92332]" />
                <span>Network Schematic</span>
              </button>
            )}
          </div>
        </div>

        {/* Dynamic Live Clock & Calendar Panel */}
        <div className="bg-[#191919] border border-[#2A2A2A] rounded-xl px-5 py-4 flex flex-col sm:flex-row xl:flex-col items-start sm:items-center xl:items-end justify-between gap-3 shrink-0 min-w-[240px]">
          <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {String(hours12).padStart(2, '0')}
            </span>
            <span
              className={`text-2xl sm:text-3xl font-extrabold text-[#D92332] ${
                now.getSeconds() % 2 === 0 || reducedMotion ? 'opacity-100' : 'opacity-40'
              } transition-opacity duration-200`}
            >
              :
            </span>
            <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {minutes}
            </span>
            <span className="text-base sm:text-lg font-bold text-[#D92332] ml-0.5">
              :{seconds}
            </span>
            <span className="text-[11px] font-bold text-[#A3A3A3] ml-1.5 uppercase">{amPm}</span>
          </div>

          <div className="sm:text-right">
            <div className="flex items-center sm:justify-end gap-1.5 text-xs font-semibold text-white">
              <Calendar className="h-3.5 w-3.5 text-[#D92332]" />
              <span>
                {weekday}, {dateFormatted}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Granular Permission-Controlled Interactive KPI Strip */}
      {kpiItems.length > 0 && (
        <div className="space-y-3">
          <div className="bg-white border border-[#E5E5E5] rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E5] animate-stagger overflow-hidden">
            {kpiItems.map((item) => {
              const isSelected = selectedKpi === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() =>
                    setSelectedKpi((prev) =>
                      prev === item.key
                        ? null
                        : (item.key as 'health' | 'feeders' | 'analyses' | 'faults' | 'latency')
                    )
                  }
                  aria-expanded={isSelected}
                  className={`relative text-left p-5 transition-all duration-150 focus:outline-none group ${
                    isSelected ? 'bg-[#111111] text-white' : 'hover:bg-[#F7F7F7]'
                  }`}
                >
                  <span
                    className={`absolute top-0 inset-x-0 h-0.5 transition-colors ${
                      isSelected ? 'bg-[#D92332]' : 'bg-transparent group-hover:bg-[#D92332]/60'
                    }`}
                  />
                  <div
                    className={`flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider mb-2 ${
                      isSelected ? 'text-[#A3A3A3]' : 'text-[#707070]'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className="flex items-center gap-1.5">
                      {item.icon}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${
                          isSelected ? 'rotate-180 text-[#D92332]' : 'opacity-40 group-hover:opacity-100'
                        }`}
                      />
                    </span>
                  </div>
                  <div className={isSelected ? '[&_span]:text-white' : ''}>{item.value}</div>
                  <div
                    className={`text-xs mt-1 tabular-nums ${
                      isSelected ? 'text-[#D4D4D4]' : 'text-[#707070]'
                    }`}
                  >
                    {item.sub}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Interactive KPI Drilldown Panel */}
          {selectedKpi && (
            <div className="bg-white border border-[#111111] rounded-xl p-5 text-xs space-y-4 animate-card-in">
              <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
                <div className="font-bold text-sm text-[#111111]">
                  {selectedKpi === 'health' && 'Engine & Platform Health Details'}
                  {selectedKpi === 'feeders' && 'Monitored Distribution Feeders'}
                  {selectedKpi === 'analyses' && 'Completed Fault Analyses Summary'}
                  {selectedKpi === 'faults' && 'Active Fault Events Breakdown'}
                  {selectedKpi === 'latency' && 'Execution Latency & Input Quality Metrics'}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedKpi(null)}
                  className="p-1 rounded hover:bg-[#F7F7F7] text-[#707070] hover:text-[#111111]"
                  aria-label="Close KPI details"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {selectedKpi === 'health' && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] block">FastAPI Engine</span>
                      <span className={`font-bold ${backendConnected ? 'text-[#111111]' : 'text-[#D92332]'}`}>
                        {backendConnected ? 'Online (/api/health OK)' : 'Offline / Unconfigured'}
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] block">Database Session</span>
                      <span className="font-bold text-[#111111]">
                        {supabaseAuthenticated ? 'Authenticated Supabase' : 'Demo Preview Mode'}
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] block">Data Source State</span>
                      <span className="font-mono font-bold text-[#111111]">{dataSourceLabel}</span>
                    </div>
                  </div>
                  {(permissions.view_settings || permissions.manage_users_permissions) && (
                    <button
                      type="button"
                      onClick={() => onNavigate('settings')}
                      className="bg-[#111111] hover:bg-[#191919] text-white font-semibold px-4 py-2 rounded-lg shrink-0"
                    >
                      Open Diagnostics
                    </button>
                  )}
                </div>
              )}

              {selectedKpi === 'feeders' && (
                <div className="space-y-3">
                  {feeders.length === 0 ? (
                    <div className="text-[#707070]">No feeders loaded yet.</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {feeders.map((f) => (
                        <div
                          key={f.feeder_id}
                          className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#111111] truncate">{f.feeder_name}</div>
                            <div className="font-mono text-[#707070] tabular-nums">
                              {f.feeder_id} · {f.total_length_km} km
                            </div>
                          </div>
                          {permissions.view_network && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectFeeder(f.feeder_id);
                                onNavigate('network');
                              }}
                              className="bg-[#D92332] hover:bg-[#B91C2B] text-white font-semibold px-3 py-1.5 rounded-md shrink-0"
                            >
                              Schematic
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {selectedKpi === 'analyses' && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 flex-1">
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] block">Total Stored</span>
                      <span className="font-mono font-bold text-[#111111] tabular-nums">{events.length}</span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] block">Latest Feeder</span>
                      <span className="font-mono font-bold text-[#111111]">
                        {events[0]?.feeder_id || '—'}
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] block">Latest Suspected Branch</span>
                      <span className="font-mono font-bold text-[#D92332]">
                        {events[0]?.suspected_branch || '—'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {permissions.view_analysis && (
                      <button
                        type="button"
                        onClick={() => onNavigate('analysis')}
                        className="bg-[#D92332] hover:bg-[#B91C2B] text-white font-semibold px-3.5 py-2 rounded-lg"
                      >
                        New Analysis
                      </button>
                    )}
                    {permissions.view_events && (
                      <button
                        type="button"
                        onClick={() => onNavigate('events')}
                        className="bg-[#111111] hover:bg-[#191919] text-white font-semibold px-3.5 py-2 rounded-lg"
                      >
                        View History
                      </button>
                    )}
                  </div>
                </div>
              )}

              {selectedKpi === 'faults' && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex flex-wrap gap-2 flex-1">
                    {distributionData.length === 0 ? (
                      <span className="text-[#707070]">No active faults recorded yet.</span>
                    ) : (
                      distributionData.map((d) => (
                        <div
                          key={d.name}
                          className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-3 py-2 font-mono"
                        >
                          <span className="font-bold text-[#111111]">{d.name}:</span>{' '}
                          <span className="font-bold text-[#D92332] tabular-nums">{d.count}</span>
                        </div>
                      ))
                    )}
                  </div>
                  {permissions.view_events && (
                    <button
                      type="button"
                      onClick={() => onNavigate('events')}
                      className="bg-[#D92332] hover:bg-[#B91C2B] text-white font-semibold px-4 py-2 rounded-lg shrink-0"
                    >
                      Inspect Fault Events
                    </button>
                  )}
                </div>
              )}

              {selectedKpi === 'latency' && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="grid grid-cols-3 gap-3 flex-1 font-mono tabular-nums">
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] font-sans block">Min Latency</span>
                      <span className="font-bold text-[#111111]">
                        {events.length > 0
                          ? `${Math.min(...events.map((e) => e.duration_ms || 0))} ms`
                          : '—'}
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] font-sans block">Max Latency</span>
                      <span className="font-bold text-[#111111]">
                        {events.length > 0
                          ? `${Math.max(...events.map((e) => e.duration_ms || 0))} ms`
                          : '—'}
                      </span>
                    </div>
                    <div className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg p-3">
                      <span className="text-[#707070] font-sans block">Valid Inputs</span>
                      <span className="font-bold text-[#D92332]">
                        {events.length > 0 ? `${validMeasurements}/${events.length} (${qualityPct}%)` : '—'}
                      </span>
                    </div>
                  </div>
                  {events.length === 0 && (
                    <button
                      type="button"
                      onClick={onLoadDemoFixtures}
                      className="bg-[#111111] hover:bg-[#191919] text-white font-semibold px-4 py-2 rounded-lg shrink-0"
                    >
                      Load Demo Metrics
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Loading Skeleton or Empty State Action */}
      {loading && (
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-3">
          <div className="h-4 w-48 bg-[#E5E5E5] rounded animate-pulse" />
          <div className="h-10 w-full bg-[#F7F7F7] rounded animate-pulse" />
          <div className="h-10 w-full bg-[#F7F7F7] rounded animate-pulse" />
        </div>
      )}

      {!loading && events.length === 0 && (
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 animate-card-in">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-[#111111]">
              <Database className="h-4 w-4 text-[#D92332]" />
              <span>No Fault Analyses Recorded Yet</span>
            </div>
            <p className="text-xs text-[#707070]">
              Execute a fault analysis on real measurements, or explicitly load the IEEE-13 / EEU demonstration fixture to inspect charts and topology.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onLoadDemoFixtures}
              className="bg-[#111111] hover:bg-[#191919] text-white text-xs font-semibold px-4 py-2 rounded-lg whitespace-nowrap transition-colors"
            >
              Load Demonstration Fixture
            </button>
            {permissions.view_analysis && (
              <button
                type="button"
                onClick={() => onNavigate('analysis')}
                className="bg-[#D92332] hover:bg-[#B91C2B] text-white text-xs font-semibold px-4 py-2 rounded-lg whitespace-nowrap transition-colors"
              >
                Run Analysis
              </button>
            )}
          </div>
        </div>
      )}

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 animate-stagger">
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3 gap-2">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">
                Fault-Type Distribution
              </h2>
              <p className="text-xs text-[#707070] mt-0.5">
                Classification breakdown across recorded evaluations
              </p>
            </div>
            <span className="text-[11px] font-mono text-[#707070] hidden sm:inline">{dataSourceLabel}</span>
          </div>

          <div className="h-64 w-full">
            {distributionData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={distributionData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                  <XAxis dataKey="name" stroke="#707070" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} stroke="#707070" tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#111111',
                      borderColor: '#111111',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Events" fill="#D92332" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#707070]">
                Awaiting analysis records.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">
                Analysis Activity & Impedance
              </h2>
              <p className="text-xs text-[#707070] mt-0.5">
                Processing duration (ms) and calculated fault loop impedance (Ohm)
              </p>
            </div>
          </div>

          <div className="h-64 w-full">
            {activityData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={activityData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                  <XAxis dataKey="label" stroke="#707070" tick={{ fontSize: 11 }} />
                  <YAxis stroke="#707070" tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#111111',
                      borderColor: '#111111',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line type="monotone" dataKey="durationMs" stroke="#111111" strokeWidth={2} name="Duration (ms)" />
                  <Line type="monotone" dataKey="apparentZ" stroke="#D92332" strokeWidth={2} name="Apparent Z (Ohm)" />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#707070]">
                Awaiting analysis records.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Feeders & Recent Faults */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-stagger">
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">Feeders</h2>
            {permissions.view_network && (
              <button
                type="button"
                onClick={() => onNavigate('network')}
                className="text-xs font-bold text-[#D92332] hover:text-[#B91C2B] flex items-center gap-1"
              >
                <span>Inspect</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {feeders.length === 0 ? (
            <div className="text-xs text-[#707070] py-6">
              No feeders loaded from database or backend yet.
            </div>
          ) : (
            <div className="divide-y divide-[#E5E5E5]">
              {feeders.map((f) => (
                <div key={f.feeder_id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#111111] truncate">{f.feeder_name}</div>
                    <div className="text-[11px] text-[#707070] mt-0.5 font-mono tabular-nums">
                      {f.feeder_id} · {f.total_length_km} km
                    </div>
                    <div className="text-[11px] text-[#707070] truncate">{f.model_source}</div>
                  </div>
                  {permissions.view_network && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectFeeder(f.feeder_id);
                        onNavigate('network');
                      }}
                      className="text-[11px] font-bold text-[#111111] hover:text-white hover:bg-[#111111] border border-[#111111] px-2.5 py-1 rounded transition-colors shrink-0"
                    >
                      Open
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 sm:p-6 space-y-4 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[#111111]">
              Recent Fault Events & Reports
            </h2>
            {permissions.view_events && (
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-bold text-[#D92332] hover:text-[#B91C2B]"
              >
                All Events
              </button>
            )}
          </div>

          {events.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5E5E5] text-[#707070]">
                    <th className="py-2 pr-3 font-semibold">ID</th>
                    <th className="py-2 px-3 font-semibold">Feeder</th>
                    <th className="py-2 px-3 font-semibold">Classification</th>
                    <th className="py-2 px-3 font-semibold">Branch</th>
                    <th className="py-2 px-3 font-semibold text-right">Distance</th>
                    <th className="py-2 pl-3 font-semibold">Origin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5]">
                  {events.slice(0, 5).map((ev) => (
                    <tr key={ev.analysis_id} className="hover:bg-[#F7F7F7] transition-colors">
                      <td className="py-2.5 pr-3 font-mono font-bold text-[#D92332] whitespace-nowrap">
                        {ev.analysis_id}
                      </td>
                      <td className="py-2.5 px-3 text-[#111111] whitespace-nowrap">{ev.feeder_id}</td>
                      <td className="py-2.5 px-3 font-semibold text-[#111111]">{ev.fault_type}</td>
                      <td className="py-2.5 px-3 font-mono text-[#111111]">{ev.suspected_branch}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {ev.estimated_distance_km !== null ? `${ev.estimated_distance_km} km` : '—'}
                      </td>
                      <td className="py-2.5 pl-3 text-[#707070] whitespace-nowrap">{ev.data_origin}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-[#707070]">
              No fault analyses stored yet.
            </div>
          )}

          <div className="pt-3 border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2 text-xs text-[#707070]">
            <span className="flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-[#D92332]" />
              <span>Reports archived: <strong className="text-[#111111]">{reports.length}</strong></span>
            </span>
            <span>Live EEU SCADA: Not Connected</span>
          </div>
        </div>
      </div>
    </div>
  );
};
