import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  ClipboardList,
  Cpu,
  Database,
  FileText,
  LogOut,
  MapPin,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Settings,
  X,
} from 'lucide-react';
import { Session } from '@supabase/supabase-js';
import {
  AuditLogEntry,
  DataSourceRecord,
  DEFAULT_USER_PERMISSIONS,
  FaultAnalysisResult,
  FeederSummary,
  FeederTopology,
  FULL_PERMISSIONS,
  ManagedUser,
  NavTab,
  PermissionKey,
  ReportRecord,
  UserPermissions,
} from './types/grid';
import { supabase, supabaseConfig } from './lib/supabase';
import {
  BUILT_IN_FEEDER_CODES,
  deleteCustomNetworkModelFromSupabase,
  deleteFaultAnalysisFromSupabase,
  fetchAllUsersWithPermissions,
  fetchSupabaseAuditLogsWithStatus,
  fetchSupabaseCustomTopologies,
  fetchSupabaseDataSourcesWithStatus,
  fetchSupabaseFaultAnalysesWithStatus,
  fetchSupabaseFeeders,
  fetchSupabaseReportsWithStatus,
  fetchUserPermissions,
  fetchUserProfile,
  insertSupabaseAuditLog,
  saveCustomNetworkModelToSupabase,
  saveDataSourceToSupabase,
  saveFaultAnalysisToSupabase,
  updateFaultAnalysisInSupabase,
  updateUserPermissionsInSupabase,
  updateUserReducedMotion,
} from './lib/supabaseData';
import { apiConfig, gridApi, subscribeBackendStatus } from './lib/api';
import { REFERENCE_FEEDERS, REFERENCE_TOPOLOGIES } from './data/referenceFeeders';
import { createPreviewSeedData } from './lib/previewSandbox';
import { GridSightLogo } from './components/GridSightLogo';
import { AuthScreen } from './components/AuthScreen';
import { AppUpdatePrompt } from './components/AppUpdatePrompt';

import { DashboardView } from './components/DashboardView';
import { NetworkModelView } from './components/NetworkModelView';
import { FaultAnalysisView } from './components/FaultAnalysisView';
import { AuditLogView } from './components/AuditLogView';
import {
  DataSourcesView,
  FaultEventsView,
  ReportsView,
  SettingsView,
} from './components/OperationsViews';

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
  permissionKey: PermissionKey;
}[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: BarChart3, permissionKey: 'view_dashboard' },
  { id: 'network', label: 'Network Model', shortLabel: 'Network', icon: MapPin, permissionKey: 'view_network' },
  { id: 'analysis', label: 'Fault Analysis', shortLabel: 'Analysis', icon: Cpu, permissionKey: 'view_analysis' },
  { id: 'events', label: 'Fault Events', shortLabel: 'Events', icon: Activity, permissionKey: 'view_events' },
  { id: 'sources', label: 'Data Sources', shortLabel: 'Sources', icon: Database, permissionKey: 'view_sources' },
  { id: 'reports', label: 'Reports', shortLabel: 'Reports', icon: FileText, permissionKey: 'view_reports' },
  { id: 'audit', label: 'Audit Log', shortLabel: 'Audit', icon: ClipboardList, permissionKey: 'view_audit_log' },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings, permissionKey: 'view_settings' },
];

function eventRichnessScore(ev: FaultAnalysisResult): number {
  let score = 0;
  if (Array.isArray(ev.candidates) && ev.candidates.length > 0) score += 2;
  if (Array.isArray(ev.electrical_evidence?.v_rms) && ev.electrical_evidence.v_rms.length > 0) score += 2;
  if (ev.estimated_distance_km !== null && ev.estimated_distance_km !== undefined) score += 1;
  return score;
}

function mergeFaultEventsList(
  prev: FaultAnalysisResult[],
  incoming: FaultAnalysisResult[]
): FaultAnalysisResult[] {
  const byId = new Map<string, FaultAnalysisResult>();
  prev.forEach((ev) => {
    if (ev.analysis_id) byId.set(ev.analysis_id, ev);
  });
  incoming.forEach((ev) => {
    if (!ev.analysis_id) return;
    const existing = byId.get(ev.analysis_id);
    if (!existing || eventRichnessScore(ev) >= eventRichnessScore(existing)) {
      byId.set(ev.analysis_id, ev);
    }
  });
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );
}

function mergeReportsList(prev: ReportRecord[], incoming: ReportRecord[]): ReportRecord[] {
  const byId = new Map<string, ReportRecord>();
  prev.forEach((r) => {
    if (r.report_id) byId.set(r.report_id, r);
  });
  incoming.forEach((r) => {
    if (r.report_id) byId.set(r.report_id, r);
  });
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );
}

function mergeDataSourcesList(
  prev: DataSourceRecord[],
  incoming: DataSourceRecord[]
): DataSourceRecord[] {
  const byKey = new Map<string, DataSourceRecord>();
  const keyOf = (d: DataSourceRecord) => `${d.file_name}|${d.feeder_id}|${d.rows_count}`;
  prev.forEach((d) => byKey.set(keyOf(d), d));
  incoming.forEach((d) => byKey.set(keyOf(d), d));
  return Array.from(byKey.values()).sort(
    (a, b) => new Date(b.uploaded_at || 0).getTime() - new Date(a.uploaded_at || 0).getTime()
  );
}

function mergeAuditLogsList(prev: AuditLogEntry[], incoming: AuditLogEntry[]): AuditLogEntry[] {
  const byId = new Map<string, AuditLogEntry>();
  prev.forEach((l) => {
    if (l.id) byId.set(l.id, l);
  });
  incoming.forEach((l) => {
    if (l.id) byId.set(l.id, l);
  });
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );
}

function ensureReportsForEvents(
  reportsList: ReportRecord[],
  eventsList: FaultAnalysisResult[]
): ReportRecord[] {
  if (eventsList.length === 0) return reportsList;
  const existingAnalysisIds = new Set(reportsList.map((r) => r.analysis_id).filter(Boolean));
  const missing: ReportRecord[] = [];
  eventsList.forEach((ev) => {
    if (!ev.analysis_id || existingAnalysisIds.has(ev.analysis_id)) return;
    const suffix = ev.analysis_id.startsWith('FLT-') ? ev.analysis_id.slice(4) : ev.analysis_id;
    missing.push({
      report_id: `RPT-${suffix}`,
      analysis_id: ev.analysis_id,
      title: `${ev.feeder_id || 'IEEE-13'} — ${ev.fault_type || 'Fault Analysis'}`,
      feeder_id: ev.feeder_id || 'IEEE-13',
      suspected_branch: ev.suspected_branch || '—',
      estimated_distance_km: ev.estimated_distance_km ?? null,
      persisted_to_supabase: true,
      created_at: ev.created_at || new Date().toISOString(),
    });
  });
  if (missing.length === 0) return reportsList;
  return mergeReportsList(reportsList, missing);
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(!supabaseConfig.configured);
  const [demoPreviewMode, setDemoPreviewMode] = useState<boolean>(false);
  const [profileName, setProfileName] = useState<string>('');

  const ACTIVE_TAB_STORAGE_KEY = 'gridsight_active_tab';
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    try {
      const saved = sessionStorage.getItem(ACTIVE_TAB_STORAGE_KEY) as NavTab | null;
      if (saved && NAV_ITEMS.some((item) => item.id === saved)) {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return 'dashboard';
  });
  const wasSignedInRef = useRef<boolean>(false);
  const [sidebarHovered, setSidebarHovered] = useState<boolean>(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });

  const [permissions, setPermissions] = useState<UserPermissions>({ ...DEFAULT_USER_PERMISSIONS });
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);

  const [backendConnected, setBackendConnected] = useState<boolean>(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState<boolean>(false);
  const [refreshingWorkspace, setRefreshingWorkspace] = useState<boolean>(false);
  const [feeders, setFeeders] = useState<FeederSummary[]>(REFERENCE_FEEDERS);
  const [selectedFeederId, setSelectedFeederId] = useState<string>('IEEE-13');
  const [topology, setTopology] = useState<FeederTopology>(REFERENCE_TOPOLOGIES['IEEE-13']);
  const [customTopologies, setCustomTopologies] = useState<Record<string, FeederTopology>>({});
  const topologyCacheRef = useRef<Record<string, FeederTopology>>({});
  const [events, setEvents] = useState<FaultAnalysisResult[]>([]);
  const [eventsLoadError, setEventsLoadError] = useState<string | null>(null);
  const [sourcesLoadError, setSourcesLoadError] = useState<string | null>(null);
  const [reportsLoadError, setReportsLoadError] = useState<string | null>(null);
  const [auditLoadError, setAuditLoadError] = useState<string | null>(null);
  const [dataSources, setDataSources] = useState<DataSourceRecord[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [latestAnalysis, setLatestAnalysis] = useState<FaultAnalysisResult | null>(null);
  const [notifications, setNotifications] = useState<{ id: string; message: string; time: string }[]>([]);

  const INACTIVITY_TIMEOUT_MS = 2 * 60 * 60 * 1000;
  const LAST_ACTIVITY_STORAGE_KEY = 'gridsight_last_activity_at';
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
    } catch {
      // Ignore storage errors
    }
  }, [activeTab]);

  const userEmail = session?.user?.email || null;
  const userName =
    profileName ||
    (session?.user?.user_metadata?.full_name as string | undefined) ||
    (userEmail ? userEmail.split('@')[0] : 'Preview Engineer');

  const recordActivity = useCallback(
    async (module: string, action: string, details: string, targetId?: string) => {
      const actorId = session?.user?.id || null;
      const actorEmail = session?.user?.email || 'preview@eeu.local';
      const actorName =
        profileName ||
        (session?.user?.user_metadata?.full_name as string | undefined) ||
        (session?.user?.email ? session.user.email.split('@')[0] : 'Preview Engineer');

      const optimistic: AuditLogEntry = {
        id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actor_id: actorId,
        actor_email: actorEmail,
        actor_name: actorName,
        module,
        action,
        target_id: targetId || null,
        details,
        created_at: new Date().toISOString(),
      };
      setAuditLogs((prev) => [optimistic, ...prev]);

      if (session?.user?.id) {
        const persisted = await insertSupabaseAuditLog({
          actor_id: actorId,
          actor_email: actorEmail,
          actor_name: actorName,
          module,
          action,
          target_id: targetId || null,
          details,
        });
        if (persisted) {
          setAuditLogs((prev) => [persisted, ...prev.filter((l) => l.id !== optimistic.id)]);
        }
      }

      if (apiConfig.configured && backendConnected && session?.user?.id) {
        gridApi
          .createAuditLog({
            actor_id: actorId,
            actor_email: actorEmail,
            actor_name: actorName,
            module,
            action,
            target_id: targetId || null,
            details,
          })
          .catch(() => {
            // Keep optimistic entry if API log write fails
          });
      }
    },
    [session, profileName, backendConnected]
  );

  const performSilentLogout = useCallback(async () => {
    try {
      localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
    wasSignedInRef.current = false;
    try {
      sessionStorage.removeItem(ACTIVE_TAB_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setSession(null);
    setDemoPreviewMode(false);
    setActiveTab('dashboard');
    setEvents([]);
    setReports([]);
    setDataSources([]);
    setAuditLogs([]);
    setManagedUsers([]);
    setNotifications([]);
    setLatestAnalysis(null);
    setEventsLoadError(null);
    setSourcesLoadError(null);
    setReportsLoadError(null);
    setAuditLoadError(null);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthChecked(true);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        try {
          const saved = Number(localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY) || 0);
          if (saved > 0 && Date.now() - saved >= INACTIVITY_TIMEOUT_MS) {
            void performSilentLogout();
            setAuthChecked(true);
            return;
          }
          localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now()));
        } catch {
          // Ignore storage errors
        }
        lastActivityRef.current = Date.now();
        wasSignedInRef.current = true;
      }
      setSession(data.session);
      setAuthChecked(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      const isNowSignedIn = Boolean(nextSession?.user);

      if (event === 'SIGNED_OUT' || !isNowSignedIn) {
        wasSignedInRef.current = false;
        return;
      }

      if (event === 'SIGNED_IN' && nextSession?.user && !wasSignedInRef.current) {
        wasSignedInRef.current = true;
        setDemoPreviewMode(false);
        setEvents((prev) => prev.filter((e) => !String(e.analysis_id || '').startsWith('FLT-PRV-')));
        setReports((prev) => prev.filter((r) => !String(r.report_id || '').startsWith('RPT-PRV-')));
        setDataSources((prev) => prev.filter((d) => !String(d.id || '').startsWith('DS-PRV-')));
        setAuditLogs((prev) => prev.filter((l) => !String(l.id || '').startsWith('AUD-PRV-')));
        setLatestAnalysis((prev) =>
          prev && String(prev.analysis_id || '').startsWith('FLT-PRV-') ? null : prev
        );
        const nowTs = Date.now();
        lastActivityRef.current = nowTs;
        try {
          localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(nowTs));
        } catch {
          // Ignore storage errors
        }
        setActiveTab('dashboard');
        setAuditLogs((prev) => [
          {
            id: `AUD-SIGNIN-${nowTs}`,
            actor_id: nextSession.user.id,
            actor_email: nextSession.user.email || 'user',
            actor_name:
              (nextSession.user.user_metadata?.full_name as string | undefined) ||
              (nextSession.user.email ? nextSession.user.email.split('@')[0] : 'Engineer'),
            module: 'Auth',
            action: 'USER_SIGNED_IN',
            target_id: nextSession.user.id,
            details: 'User signed in to workspace',
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, [INACTIVITY_TIMEOUT_MS, performSilentLogout]);

  // Silent automatic sign-out after 2 hours of inactivity
  useEffect(() => {
    if (!session && !demoPreviewMode) return;

    const nowTs = Date.now();
    lastActivityRef.current = nowTs;
    try {
      localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(nowTs));
    } catch {
      // Ignore storage errors
    }

    let lastWrite = nowTs;
    const markActivity = () => {
      const current = Date.now();
      lastActivityRef.current = current;
      if (current - lastWrite > 15000) {
        lastWrite = current;
        try {
          localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(current));
        } catch {
          // Ignore storage errors
        }
      }
    };

    const checkInactivity = () => {
      let lastTs = lastActivityRef.current;
      try {
        const stored = Number(localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY) || 0);
        if (stored > lastTs) lastTs = stored;
      } catch {
        // Ignore storage errors
      }
      if (Date.now() - lastTs >= INACTIVITY_TIMEOUT_MS) {
        void performSilentLogout();
      }
    };

    const eventsList: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ];
    eventsList.forEach((evt) => window.addEventListener(evt, markActivity, { passive: true }));
    window.addEventListener('focus', checkInactivity);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkInactivity();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const intervalId = window.setInterval(checkInactivity, 30000);

    return () => {
      eventsList.forEach((evt) => window.removeEventListener(evt, markActivity));
      window.removeEventListener('focus', checkInactivity);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [session, demoPreviewMode, INACTIVITY_TIMEOUT_MS, performSilentLogout]);

  const authUserId = session?.user?.id || null;
  const backendSyncedForUserRef = useRef<string | null>(null);
  const lastHealthCheckAtRef = useRef<number>(0);
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  useEffect(() => {
    const unsubscribe = subscribeBackendStatus((connected) => {
      setBackendConnected(connected);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    setReports((prev) => ensureReportsForEvents(prev, events));
  }, [events]);

  const pullBackendCollections = useCallback(
    async (userId: string | null, isCancelled?: () => boolean) => {
      if (!userId) {
        setFeeders((prev) => (prev.length > 0 ? prev : REFERENCE_FEEDERS));
        return null;
      }
      const [feedersRes, eventsRes, reportsRes, usersRes, dsRes, auditRes] = await Promise.all([
        gridApi.listFeeders().catch(() => null),
        gridApi.listEvents().catch(() => null),
        gridApi.listReports().catch(() => null),
        gridApi.listUsers().catch(() => null),
        gridApi.listDataSources().catch(() => null),
        gridApi.listAuditLogs().catch(() => null),
      ]);
      if (isCancelled?.()) return null;
      if (feedersRes && feedersRes.feeders.length > 0) {
        setFeeders((prev) => {
          const seen = new Set(feedersRes.feeders.map((f) => f.feeder_id));
          const customFromSupa = prev.filter(
            (f) => !BUILT_IN_FEEDER_CODES.has(f.feeder_id) && !seen.has(f.feeder_id)
          );
          return [...feedersRes.feeders, ...customFromSupa];
        });
      }
      if (eventsRes && eventsRes.events.length > 0) {
        setEvents((prev) => mergeFaultEventsList(prev, eventsRes.events));
        setEventsLoadError(null);
      }
      if (reportsRes && reportsRes.reports.length > 0) {
        setReports((prev) => mergeReportsList(prev, reportsRes.reports));
        setReportsLoadError(null);
      }
      if (usersRes && usersRes.users.length > 0) setManagedUsers(usersRes.users);
      if (dsRes && dsRes.data_sources.length > 0) {
        setDataSources((prev) => mergeDataSourcesList(prev, dsRes.data_sources));
        setSourcesLoadError(null);
      }
      if (auditRes && auditRes.logs.length > 0) {
        setAuditLogs((prev) => mergeAuditLogsList(prev, auditRes.logs));
        setAuditLoadError(null);
      }
      return {
        eventsCount: eventsRes?.events?.length ?? 0,
        reportsCount: reportsRes?.reports?.length ?? 0,
        sourcesCount: dsRes?.data_sources?.length ?? 0,
        logsCount: auditRes?.logs?.length ?? 0,
      };
    },
    []
  );

  useEffect(() => {
    if (!authUserId && !demoPreviewMode) {
      backendSyncedForUserRef.current = null;
      return;
    }

    let cancelled = false;
    setLoadingWorkspace(true);

    const supabaseSync = async () => {
      if (!authUserId) {
        setPermissions({ ...FULL_PERMISSIONS });
        setManagedUsers([
          {
            id: 'demo-session',
            full_name: 'Preview Administrator',
            email: 'preview@eeu.local',
            permissions: { ...FULL_PERMISSIONS },
          },
        ]);
        return { perms: { ...FULL_PERMISSIONS }, note: null as string | null };
      }

      const [prof, userPerms, dbFeeders, dbCustomTopos, dbEventsRes, dbSourcesRes, dbReportsRes, dbLogsRes] =
        await Promise.all([
          fetchUserProfile(authUserId),
          fetchUserPermissions(authUserId),
          fetchSupabaseFeeders(),
          fetchSupabaseCustomTopologies(),
          fetchSupabaseFaultAnalysesWithStatus(),
          fetchSupabaseDataSourcesWithStatus(),
          fetchSupabaseReportsWithStatus(),
          fetchSupabaseAuditLogsWithStatus(),
        ]);
      if (cancelled) return { perms: { ...DEFAULT_USER_PERMISSIONS }, note: null };

      if (prof?.full_name) setProfileName(prof.full_name);
      if (typeof prof?.reduced_motion === 'boolean') setReducedMotion(prof.reduced_motion);

      let resolvedPerms: UserPermissions = { ...DEFAULT_USER_PERMISSIONS };
      if (prof?.role === 'admin' && !userPerms) {
        resolvedPerms = { ...FULL_PERMISSIONS };
      } else if (userPerms) {
        resolvedPerms =
          prof?.role === 'admin'
            ? { ...userPerms, manage_users_permissions: true }
            : { ...userPerms, manage_users_permissions: false };
      } else {
        resolvedPerms.manage_users_permissions = false;
      }
      setPermissions(resolvedPerms);

      if (Object.keys(dbCustomTopos).length > 0) {
        Object.entries(dbCustomTopos).forEach(([fid, topo]) => {
          topologyCacheRef.current[fid] = topo;
        });
        setCustomTopologies((prev) => ({ ...prev, ...dbCustomTopos }));
      }
      if (dbFeeders && dbFeeders.length > 0) {
        setFeeders((prev) => {
          const seen = new Set(dbFeeders.map((f) => f.feeder_id));
          return [...dbFeeders, ...prev.filter((f) => !seen.has(f.feeder_id))];
        });
      }
      if (dbEventsRes.error) {
        setEventsLoadError(`Could not read saved fault events: ${dbEventsRes.error}`);
      } else {
        setEventsLoadError(null);
      }
      if (dbEventsRes.events && dbEventsRes.events.length > 0) {
        setEvents((prev) => mergeFaultEventsList(prev, dbEventsRes.events!));
      }

      if (dbSourcesRes.error) {
        setSourcesLoadError(`Could not read saved data sources: ${dbSourcesRes.error}`);
      } else {
        setSourcesLoadError(null);
      }
      if (dbSourcesRes.dataSources && dbSourcesRes.dataSources.length > 0) {
        setDataSources((prev) => mergeDataSourcesList(prev, dbSourcesRes.dataSources!));
      }

      if (dbReportsRes.error) {
        setReportsLoadError(`Could not read saved diagnostic reports: ${dbReportsRes.error}`);
      } else {
        setReportsLoadError(null);
      }
      if (dbReportsRes.reports && dbReportsRes.reports.length > 0) {
        setReports((prev) => mergeReportsList(prev, dbReportsRes.reports!));
      }

      if (dbLogsRes.error) {
        setAuditLoadError(`Could not read audit activity logs: ${dbLogsRes.error}`);
      } else {
        setAuditLoadError(null);
      }
      if (dbLogsRes.logs && dbLogsRes.logs.length > 0) {
        setAuditLogs((prev) => mergeAuditLogsList(prev, dbLogsRes.logs!));
      }

      if (resolvedPerms.manage_users_permissions) {
        fetchAllUsersWithPermissions().then((allUsers) => {
          if (!cancelled && allUsers) setManagedUsers(allUsers);
        });
      }

      lastWorkspaceRefreshAtRef.current = Date.now();
      return { perms: resolvedPerms, note: 'Synchronized workspace records.' };
    };

    const backendSync = async () => {
      if (!authUserId) {
        setBackendConnected(false);
        return {
          connected: false,
          note: 'Preview test workspace active (isolated local sandbox).',
        };
      }
      if (!apiConfig.configured) {
        setBackendConnected(false);
        return { connected: false, note: null as string | null };
      }

      const controller = new AbortController();
      try {
        lastHealthCheckAtRef.current = Date.now();
        await gridApi.checkHealth({ signal: controller.signal });
        if (cancelled) return { connected: false, note: null };
        setBackendConnected(true);
        backendSyncedForUserRef.current = authUserId;

        await pullBackendCollections(authUserId, () => cancelled);
        if (cancelled) return { connected: true, note: null };

        return {
          connected: true,
          note: 'Connected to GridSight AI analytics service.',
        };
      } catch {
        if (!cancelled) {
          backendSyncedForUserRef.current = null;
          setBackendConnected(false);
        }
        return { connected: false, note: 'Analytics calculation service is waking up; auto-reconnecting in background.' };
      }
    };

    const supaPromise = supabaseSync().then((supaRes) => {
      if (cancelled) return supaRes;
      if (!authUserId && demoPreviewMode) {
        setFeeders((prev) => (prev.length > 0 ? prev : REFERENCE_FEEDERS));
      }
      setLoadingWorkspace(false);
      if (supaRes.note) {
        setNotifications((prev) => [
          { id: 'supa-sync', message: supaRes.note!, time: new Date().toLocaleTimeString() },
          ...prev.filter((n) => n.id !== 'supa-sync'),
        ]);
      }
      return supaRes;
    });

    const apiPromise = backendSync().then((apiRes) => {
      if (cancelled) return apiRes;
      if (apiRes.note) {
        setNotifications((prev) => [
          ...prev.filter((n) => n.id !== 'api-sync'),
          { id: 'api-sync', message: apiRes.note!, time: new Date().toLocaleTimeString() },
        ]);
      }
      return apiRes;
    });

    void Promise.all([supaPromise, apiPromise]);

    return () => {
      cancelled = true;
    };
  }, [authUserId, demoPreviewMode, pullBackendCollections]);

  // Background keep-alive & automatic reconnect loop so cold starts / idle sleeps recover seamlessly
  useEffect(() => {
    if (!apiConfig.configured || !authUserId) return;

    let cancelled = false;
    let checking = false;

    const pingHealth = async (force = false) => {
      if (cancelled || checking) return;
      if (!force && document.visibilityState !== 'visible') return;
      checking = true;
      try {
        lastHealthCheckAtRef.current = Date.now();
        await gridApi.checkHealth();
        if (cancelled) return;
        setBackendConnected(true);

        const scopeKey = authUserId || 'preview';
        if (backendSyncedForUserRef.current !== scopeKey) {
          backendSyncedForUserRef.current = scopeKey;
          await pullBackendCollections(authUserId, () => cancelled);
        }
      } catch {
        if (!cancelled) {
          backendSyncedForUserRef.current = null;
          setBackendConnected(false);
        }
      } finally {
        checking = false;
      }
    };

    // Fast retry while disconnected (8s); gentle keep-alive heartbeat while connected (4 min)
    const intervalMs = backendConnected ? 4 * 60 * 1000 : 8000;
    const intervalId = window.setInterval(() => {
      void pingHealth(false);
    }, intervalMs);

    const handleOnline = () => {
      void pingHealth(true);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const elapsed = Date.now() - lastHealthCheckAtRef.current;
        if (!backendConnected || elapsed > 60000) {
          void pingHealth(false);
        }
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authUserId, demoPreviewMode, backendConnected, pullBackendCollections]);

  useEffect(() => {
    const customMatch = customTopologies[selectedFeederId];
    if (customMatch) {
      topologyCacheRef.current[selectedFeederId] = customMatch;
      setTopology(customMatch);
      return;
    }
    const cached = topologyCacheRef.current[selectedFeederId];
    if (cached) {
      setTopology(cached);
      return;
    }
    if (!backendConnected || !session?.user?.id) {
      setTopology(REFERENCE_TOPOLOGIES[selectedFeederId] || REFERENCE_TOPOLOGIES['IEEE-13']);
      return;
    }
    gridApi
      .getTopology(selectedFeederId)
      .then((topo) => {
        topologyCacheRef.current[selectedFeederId] = topo;
        setTopology(topo);
      })
      .catch(() => {
        setTopology(REFERENCE_TOPOLOGIES[selectedFeederId] || REFERENCE_TOPOLOGIES['IEEE-13']);
      });
  }, [selectedFeederId, backendConnected, customTopologies, session?.user?.id]);

  const visibleNavItems = useMemo(
    () =>
      NAV_ITEMS.filter((item) => {
        if (item.id === 'settings') {
          return permissions.view_settings || permissions.manage_users_permissions;
        }
        return Boolean(permissions[item.permissionKey]);
      }),
    [permissions]
  );

  const refreshWorkspaceData = useCallback(
    async (force = true) => {
      if (!authUserId && !backendConnected) return;
      if (!force && Date.now() - lastWorkspaceRefreshAtRef.current < 4000) return;

      lastWorkspaceRefreshAtRef.current = Date.now();
      setRefreshingWorkspace(true);
      try {
        const [supaFeeders, supaTopos, supaEvents, supaSources, supaReports, supaLogs, apiCounts] =
          await Promise.all([
            authUserId ? fetchSupabaseFeeders() : Promise.resolve<FeederSummary[] | null>(null),
            authUserId ? fetchSupabaseCustomTopologies() : Promise.resolve<Record<string, FeederTopology>>({}),
            authUserId
              ? fetchSupabaseFaultAnalysesWithStatus()
              : Promise.resolve<{ events: FaultAnalysisResult[] | null; error?: string }>({ events: null }),
            authUserId
              ? fetchSupabaseDataSourcesWithStatus()
              : Promise.resolve<{ dataSources: DataSourceRecord[] | null; error?: string }>({ dataSources: null }),
            authUserId
              ? fetchSupabaseReportsWithStatus()
              : Promise.resolve<{ reports: ReportRecord[] | null; error?: string }>({ reports: null }),
            authUserId
              ? fetchSupabaseAuditLogsWithStatus()
              : Promise.resolve<{ logs: AuditLogEntry[] | null; error?: string }>({ logs: null }),
            apiConfig.configured && authUserId ? pullBackendCollections(authUserId) : Promise.resolve(null),
          ]);

        if (Object.keys(supaTopos).length > 0) {
          Object.entries(supaTopos).forEach(([fid, topo]) => {
            topologyCacheRef.current[fid] = topo;
          });
          setCustomTopologies((prev) => ({ ...prev, ...supaTopos }));
        }
        if (supaFeeders && supaFeeders.length > 0) {
          setFeeders((prev) => {
            const seen = new Set(supaFeeders.map((f) => f.feeder_id));
            return [...supaFeeders, ...prev.filter((f) => !seen.has(f.feeder_id))];
          });
        }

        if (supaEvents.events && supaEvents.events.length > 0) {
          setEvents((prev) => mergeFaultEventsList(prev, supaEvents.events!));
        }
        if (supaEvents.error && (!apiCounts || apiCounts.eventsCount === 0)) {
          setEventsLoadError(`Could not load fault events: ${supaEvents.error}`);
        } else {
          setEventsLoadError(null);
        }

        if (supaSources.dataSources && supaSources.dataSources.length > 0) {
          setDataSources((prev) => mergeDataSourcesList(prev, supaSources.dataSources!));
        }
        if (supaSources.error && (!apiCounts || apiCounts.sourcesCount === 0)) {
          setSourcesLoadError(`Could not load data sources: ${supaSources.error}`);
        } else {
          setSourcesLoadError(null);
        }

        if (supaReports.reports && supaReports.reports.length > 0) {
          setReports((prev) => mergeReportsList(prev, supaReports.reports!));
        }
        if (supaReports.error && (!apiCounts || apiCounts.reportsCount === 0)) {
          setReportsLoadError(`Could not load diagnostic reports: ${supaReports.error}`);
        } else {
          setReportsLoadError(null);
        }

        if (supaLogs.logs && supaLogs.logs.length > 0) {
          setAuditLogs((prev) => mergeAuditLogsList(prev, supaLogs.logs!));
        }
        if (supaLogs.error && (!apiCounts || apiCounts.logsCount === 0)) {
          setAuditLoadError(`Could not load audit activity logs: ${supaLogs.error}`);
        } else {
          setAuditLoadError(null);
        }

        if (permissions.manage_users_permissions && authUserId) {
          fetchAllUsersWithPermissions().then((allUsers) => {
            if (allUsers && allUsers.length > 0) setManagedUsers(allUsers);
          });
        }
      } finally {
        setRefreshingWorkspace(false);
      }
    },
    [authUserId, backendConnected, permissions.manage_users_permissions, pullBackendCollections]
  );

  useEffect(() => {
    if (!authUserId && !backendConnected) return;
    if (
      activeTab === 'dashboard' ||
      activeTab === 'network' ||
      activeTab === 'events' ||
      activeTab === 'sources' ||
      activeTab === 'reports' ||
      activeTab === 'audit' ||
      activeTab === 'settings'
    ) {
      void refreshWorkspaceData(false);
    }
  }, [activeTab, authUserId, backendConnected, refreshWorkspaceData]);

  useEffect(() => {
    if (visibleNavItems.length > 0 && !visibleNavItems.some((item) => item.id === activeTab)) {
      setActiveTab(visibleNavItems[0].id);
    }
  }, [visibleNavItems, activeTab]);

  const handleAnalysisComplete = async (
    result: FaultAnalysisResult,
    mode: 'manual' | 'upload',
    uploadedMeta?: { fileName: string; fileType: string; rowsCount: number }
  ) => {
    setLatestAnalysis(result);
    setEvents((prev) => [result, ...prev.filter((e) => e.analysis_id !== result.analysis_id)]);
    setReports((prev) => [
      {
        report_id: `RPT-${result.analysis_id.slice(4)}`,
        analysis_id: result.analysis_id,
        title: `${result.feeder_id} — ${result.fault_type}`,
        feeder_id: result.feeder_id,
        suspected_branch: result.suspected_branch,
        estimated_distance_km: result.estimated_distance_km,
        persisted_to_supabase: Boolean(session?.user?.id),
        created_at: result.created_at,
      },
      ...prev,
    ]);

    if (mode === 'upload' && uploadedMeta) {
      const localDs: DataSourceRecord = {
        id: `DS-${Date.now().toString(36).toUpperCase()}`,
        file_name: uploadedMeta.fileName,
        file_type: uploadedMeta.fileType,
        feeder_id: result.feeder_id,
        rows_count: uploadedMeta.rowsCount,
        validation_status: 'Validated',
        source_kind: 'Uploaded Measurement Dataset',
        uploaded_at: result.created_at,
      };
      setDataSources((prev) => [localDs, ...prev]);

      if (session?.user?.id) {
        const persistedDs = await saveDataSourceToSupabase(session.user.id, {
          file_name: uploadedMeta.fileName,
          file_type: uploadedMeta.fileType,
          feeder_id: result.feeder_id,
          rows_count: uploadedMeta.rowsCount,
          validation_status: 'Validated',
          source_kind: 'Uploaded Measurement Dataset',
        });
        if (persistedDs) {
          setDataSources((prev) => [persistedDs, ...prev.filter((d) => d.id !== localDs.id)]);
        }
      }
    }

    if (session?.user?.id) {
      const savedRes = await saveFaultAnalysisToSupabase(session.user.id, result);
      if (!savedRes.ok && savedRes.error) {
        setEventsLoadError(`Event ${result.analysis_id} is shown for this session, but database persistence returned: ${savedRes.error}`);
      }
    }

    await recordActivity(
      mode === 'upload' ? 'Data Sources' : 'Fault Analysis',
      mode === 'upload' ? 'MEASUREMENT_UPLOAD_ANALYZED' : 'FAULT_ANALYSIS_EXECUTED',
      `${result.fault_type} on ${result.feeder_id} branch ${result.suspected_branch} (Est. ${result.estimated_distance_km ?? 'N/A'} km)`,
      result.analysis_id
    );

    setNotifications((prev) => [
      {
        id: result.analysis_id,
        message: `Analysis ${result.analysis_id} completed: ${result.fault_type} on ${result.suspected_branch}.`,
        time: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  };

  const handleUpdateEvent = async (
    analysisId: string,
    updates: { fault_type: string; suspected_branch: string; estimated_distance_km: number | null }
  ) => {
    setEvents((prev) =>
      prev.map((ev) => (ev.analysis_id === analysisId ? { ...ev, ...updates } : ev))
    );
    setReports((prev) =>
      prev.map((rep) =>
        rep.analysis_id === analysisId
          ? {
              ...rep,
              title: `${rep.feeder_id} — ${updates.fault_type}`,
              suspected_branch: updates.suspected_branch,
              estimated_distance_km: updates.estimated_distance_km,
            }
          : rep
      )
    );
    if (latestAnalysis?.analysis_id === analysisId) {
      setLatestAnalysis((prev) => (prev ? { ...prev, ...updates } : prev));
    }

    if (session?.user?.id) {
      await updateFaultAnalysisInSupabase(analysisId, updates);
    }
    if (backendConnected) {
      try {
        await gridApi.updateEvent(analysisId, {
          fault_type: updates.fault_type,
          suspected_branch: updates.suspected_branch,
          estimated_distance_km: updates.estimated_distance_km ?? undefined,
        });
      } catch {
        // Ignore if event only existed in local session
      }
    }
    await recordActivity(
      'Fault Events',
      'EVENT_UPDATED',
      `Updated ${analysisId}: ${updates.fault_type} · Branch ${updates.suspected_branch}`,
      analysisId
    );
  };

  const handleDeleteEvent = async (analysisId: string) => {
    setEvents((prev) => prev.filter((ev) => ev.analysis_id !== analysisId));
    setReports((prev) => prev.filter((r) => r.analysis_id !== analysisId));
    if (latestAnalysis?.analysis_id === analysisId) {
      setLatestAnalysis(null);
    }

    if (session?.user?.id) {
      await deleteFaultAnalysisFromSupabase(analysisId);
    }
    if (backendConnected) {
      try {
        await gridApi.deleteEvent(analysisId);
      } catch {
        // Ignore if event only existed in local session
      }
    }
    await recordActivity(
      'Fault Events',
      'EVENT_DELETED',
      `Deleted fault analysis record ${analysisId}`,
      analysisId
    );
  };

  const handleSaveCustomTopology = async (nextTopo: FeederTopology) => {
    if (session?.user?.id) {
      const saved = await saveCustomNetworkModelToSupabase(session.user.id, nextTopo);
      if (!saved.ok) {
        throw new Error(saved.error || 'Could not save network model to database.');
      }
    }

    let finalTopo = nextTopo;
    if (apiConfig.configured && session?.user?.id) {
      try {
        const res = await gridApi.saveCustomFeeder(nextTopo);
        if (res?.topology) finalTopo = res.topology;
        setBackendConnected(true);
      } catch {
        // Keep local/Supabase saved topology even if backend is offline
      }
    }

    topologyCacheRef.current[finalTopo.feeder_id] = finalTopo;
    setCustomTopologies((prev) => ({ ...prev, [finalTopo.feeder_id]: finalTopo }));

    const subNode =
      finalTopo.nodes.find((n) => n.node_type === 'substation') || finalTopo.nodes[0];
    const summary: FeederSummary = {
      feeder_id: finalTopo.feeder_id,
      feeder_name: finalTopo.feeder_name,
      model_source: finalTopo.model_source,
      is_demonstration_fixture: false,
      source_node: subNode?.label || subNode?.id || 'Substation',
      node_count: finalTopo.summary.node_count,
      branch_count: finalTopo.summary.edge_count,
      total_length_km: finalTopo.summary.total_length_km,
    };

    setFeeders((prev) => [
      ...prev.filter((f) => f.feeder_id !== finalTopo.feeder_id),
      summary,
    ]);
    setSelectedFeederId(finalTopo.feeder_id);
    setTopology(finalTopo);

    await recordActivity(
      'Network Model',
      'CUSTOM_MODEL_ADDED',
      `Added custom network model ${finalTopo.feeder_name} (${finalTopo.summary.node_count} buses, ${finalTopo.summary.edge_count} branches)`,
      finalTopo.feeder_id
    );
    setNotifications((prev) => [
      {
        id: `net-${Date.now()}`,
        message: `Added custom network model: ${finalTopo.feeder_name}`,
        time: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  };

  const handleDeleteCustomTopology = async (feederId: string) => {
    if (BUILT_IN_FEEDER_CODES.has(feederId)) return;

    if (session?.user?.id) {
      await deleteCustomNetworkModelFromSupabase(feederId);
    }
    if (apiConfig.configured && session?.user?.id) {
      try {
        await gridApi.deleteCustomFeeder(feederId);
      } catch {
        // Continue local & Supabase cleanup even if backend is waking up
      }
    }

    delete topologyCacheRef.current[feederId];
    setCustomTopologies((prev) => {
      const next = { ...prev };
      delete next[feederId];
      return next;
    });

    // Cascade delete across Feeders, Events, Reports, Data Sources & active result
    setFeeders((prev) => prev.filter((f) => f.feeder_id !== feederId));
    setEvents((prev) => prev.filter((ev) => ev.feeder_id !== feederId));
    setReports((prev) => prev.filter((r) => r.feeder_id !== feederId));
    setDataSources((prev) => prev.filter((ds) => ds.feeder_id !== feederId));
    setLatestAnalysis((prev) => (prev?.feeder_id === feederId ? null : prev));

    if (selectedFeederId === feederId) {
      setSelectedFeederId('IEEE-13');
      setTopology(topologyCacheRef.current['IEEE-13'] || REFERENCE_TOPOLOGIES['IEEE-13']);
    }

    await recordActivity(
      'Network Model',
      'CUSTOM_MODEL_DELETED',
      `Deleted custom network model ${feederId} and all linked fault events, reports, and data sources`,
      feederId
    );
    setNotifications((prev) => [
      {
        id: `del-net-${Date.now()}`,
        message: `Deleted custom network model ${feederId} and linked records.`,
        time: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  };

  const handleCreateUser = async (payload: {
    full_name: string;
    email: string;
    password: string;
  }) => {
    if (!demoPreviewMode && session?.user?.id && apiConfig.configured && backendConnected) {
      const res = await gridApi.createUser(payload);
      setManagedUsers((prev) => [...prev, res.user]);
      await recordActivity(
        'Settings',
        'USER_CREATED',
        `Provisioned user account ${payload.full_name} (${payload.email})`,
        res.user.id
      );
      return;
    }

    if (demoPreviewMode) {
      const localUser: ManagedUser = {
        id: `preview-user-${Date.now()}`,
        full_name: payload.full_name,
        email: payload.email,
        created_at: new Date().toISOString(),
        permissions: { ...DEFAULT_USER_PERMISSIONS },
      };
      setManagedUsers((prev) => [...prev, localUser]);
      await recordActivity(
        'Settings',
        'USER_CREATED_PREVIEW',
        `Added preview user ${payload.full_name} (${payload.email})`,
        localUser.id
      );
      return;
    }

    throw new Error('Administrative server connection is required to create new user accounts.');
  };

  const handleSaveUserPermissions = async (userId: string, nextPerms: UserPermissions) => {
    setManagedUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, permissions: { ...nextPerms } } : u))
    );

    if (userId === session?.user?.id || userId === 'demo-session') {
      setPermissions({ ...nextPerms });
    }

    if (apiConfig.configured && backendConnected && !userId.startsWith('demo-') && !userId.startsWith('preview-')) {
      try {
        await gridApi.updateUserPermissions(userId, nextPerms);
      } catch (err) {
        if (session?.user?.id) {
          const ok = await updateUserPermissionsInSupabase(userId, nextPerms, session.user.id);
          if (!ok) {
            throw err instanceof Error
              ? err
              : new Error('Only signed-in administrators can update user permissions.');
          }
        } else {
          throw err;
        }
      }
    } else if (session?.user?.id && !userId.startsWith('demo-') && !userId.startsWith('preview-')) {
      const ok = await updateUserPermissionsInSupabase(userId, nextPerms, session.user.id);
      if (!ok) {
        throw new Error('Only signed-in administrators can update user permissions.');
      }
    }

    const target = managedUsers.find((u) => u.id === userId);
    await recordActivity(
      'Settings',
      'PERMISSIONS_UPDATED',
      `Updated granular permissions for ${target?.full_name || userId}`,
      userId
    );
  };

  const handleToggleReducedMotion = async (val: boolean) => {
    setReducedMotion(val);
    if (session?.user?.id) {
      await updateUserReducedMotion(session.user.id, val);
    }
    await recordActivity(
      'Settings',
      'PREFERENCE_UPDATED',
      `Set Reduced Motion mode to ${val ? 'ON' : 'OFF'}`
    );
  };

  const handleSignOut = async () => {
    await recordActivity(
      'Auth',
      'USER_SIGNED_OUT',
      session ? 'Signed out of session' : 'Exited preview workspace'
    );
    try {
      localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);
      sessionStorage.removeItem(ACTIVE_TAB_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    wasSignedInRef.current = false;
    if (supabase && session) {
      await supabase.auth.signOut();
    }
    setDemoPreviewMode(false);
    setActiveTab('dashboard');
    setEvents([]);
    setReports([]);
    setDataSources([]);
    setAuditLogs([]);
    setManagedUsers([]);
    setLatestAnalysis(null);
    setEventsLoadError(null);
    setSourcesLoadError(null);
    setReportsLoadError(null);
    setAuditLoadError(null);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center text-xs font-mono text-[#707070]">
        Initializing GridSight AI session...
      </div>
    );
  }

  if (!session && !demoPreviewMode) {
    return (
      <>
        <AuthScreen
          onEnterDemoPreview={() => {
            const nowTs = Date.now();
            lastActivityRef.current = nowTs;
            try {
              localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(nowTs));
            } catch {
              // Ignore storage errors
            }
            const seed = createPreviewSeedData();
            setEvents(seed.events);
            setDataSources(seed.dataSources);
            setReports(seed.reports);
            setAuditLogs(seed.auditLogs);
            setLatestAnalysis(seed.events[0] || null);
            setEventsLoadError(null);
            setSourcesLoadError(null);
            setReportsLoadError(null);
            setAuditLoadError(null);
            setActiveTab('dashboard');
            setDemoPreviewMode(true);
          }}
        />
        <AppUpdatePrompt />
      </>
    );
  }

  const isSidebarExpanded = sidebarPinned || sidebarHovered;
  const currentNav = visibleNavItems.find((n) => n.id === activeTab) || visibleNavItems[0] || NAV_ITEMS[0];
  const mobilePrimaryItems = visibleNavItems.slice(0, 4);
  const mobileHasSecondaryActive = visibleNavItems.slice(4).some((item) => item.id === activeTab);

  const toggleDesktopSidebar = () => {
    setSidebarPinned((prev) => {
      const next = !prev;
      if (!next) setSidebarHovered(false);
      return next;
    });
  };

  return (
    <div className="min-h-[100dvh] bg-[#F7F7F7] text-[#111111] flex flex-col md:flex-row">
      {/* Desktop Sidebar: Smooth Dynamic Open & Close Animation */}
      <aside
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
        className={`hidden md:flex flex-col justify-between bg-[#111111] text-white border-r border-[#1F1F1F] transition-[width,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width] shrink-0 overflow-hidden sticky top-0 h-screen z-40 ${
          isSidebarExpanded
            ? `w-64 ${!sidebarPinned ? 'shadow-[12px_0_32px_-12px_rgba(0,0,0,0.45)]' : ''}`
            : 'w-[76px]'
        }`}
      >
        <div>
          <div className="h-16 px-4 flex items-center justify-between border-b border-[#1F1F1F]">
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              className="flex items-center min-w-0 text-left focus:outline-none"
              title={sidebarPinned ? 'Collapse sidebar' : 'Keep sidebar expanded'}
            >
              <GridSightLogo
                variant="sidebar"
                theme="dark"
                collapsed={!isSidebarExpanded}
                activePulse={!reducedMotion}
              />
            </button>

            <button
              type="button"
              onClick={toggleDesktopSidebar}
              aria-label={sidebarPinned ? 'Collapse sidebar' : 'Keep sidebar expanded'}
              title={sidebarPinned ? 'Collapse sidebar' : 'Keep sidebar expanded'}
              className={`rounded-md text-[#A3A3A3] hover:text-white hover:bg-[#191919] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] shrink-0 ${
                isSidebarExpanded
                  ? 'opacity-100 scale-100 p-1.5 ml-1'
                  : 'opacity-0 scale-75 pointer-events-none w-0 p-0 overflow-hidden'
              }`}
            >
              {sidebarPinned ? (
                <Pin className="h-3.5 w-3.5 text-[#D92332] transition-transform duration-200 rotate-0" />
              ) : (
                <PinOff className="h-3.5 w-3.5 transition-transform duration-200 -rotate-12" />
              )}
            </button>
          </div>

          <nav className="p-3 space-y-1">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setSidebarPinned(true);
                  }}
                  className={`group relative w-full flex items-center px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] whitespace-nowrap ${
                    isActive
                      ? 'bg-[#D92332] text-white shadow-[0_6px_16px_-6px_rgba(217,35,50,0.65)]'
                      : 'text-[#D4D4D4] hover:bg-[#191919] hover:text-white'
                  }`}
                  title={!isSidebarExpanded ? item.label : undefined}
                  aria-label={item.label}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-white transition-all duration-200 ${
                      isActive ? 'opacity-90 scale-y-100' : 'opacity-0 scale-y-0'
                    }`}
                  />
                  <Icon className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:scale-110" />
                  <span
                    className={`truncate transition-[max-width,opacity,transform,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isSidebarExpanded
                        ? 'ml-3 max-w-[160px] opacity-100 translate-x-0'
                        : 'ml-0 max-w-0 opacity-0 -translate-x-2 overflow-hidden'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-3 border-t border-[#1F1F1F] space-y-2">
          <div
            className={`grid transition-[grid-template-rows,opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isSidebarExpanded
                ? 'grid-rows-[1fr] opacity-100 translate-y-0'
                : 'grid-rows-[0fr] opacity-0 translate-y-2'
            }`}
          >
            <div className="overflow-hidden">
              <div className="bg-[#191919] border border-[#262626] rounded-lg p-3">
                <div className="text-xs font-bold text-white truncate">{userName}</div>
                <div className="text-[11px] text-[#A3A3A3] truncate">
                  {userEmail || 'Preview Workspace'}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            title={!isSidebarExpanded ? (session ? 'Sign Out' : 'Exit Preview') : undefined}
            className="group w-full flex items-center px-3.5 py-2 text-xs font-semibold text-[#D4D4D4] hover:bg-[#191919] hover:text-[#D92332] rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:-translate-x-0.5" />
            <span
              className={`truncate transition-[max-width,opacity,transform,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isSidebarExpanded
                  ? 'ml-3 max-w-[140px] opacity-100 translate-x-0'
                  : 'ml-0 max-w-0 opacity-0 -translate-x-2 overflow-hidden'
              }`}
            >
              {session ? 'Sign Out' : 'Exit Preview'}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile App Bottom-Up Menu Sheet (Smooth Open & Close Animation) */}
      <div
        aria-hidden={!mobileMenuOpen}
        className={`fixed inset-0 z-50 md:hidden flex flex-col justify-end transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          className="flex-1 bg-black/55 backdrop-blur-[1px]"
          onClick={() => setMobileMenuOpen(false)}
        />
        <div
          className={`bg-[#111111] text-white rounded-t-2xl border-t border-[#2A2A2A] p-5 pb-8 space-y-5 max-h-[82dvh] overflow-y-auto transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            mobileMenuOpen ? 'translate-y-0' : 'translate-y-full'
          }`}
        >
          <div className="flex items-center justify-between border-b border-[#1F1F1F] pb-3.5">
            <GridSightLogo variant="sidebar" theme="dark" activePulse={!reducedMotion} />
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="p-2 rounded-lg bg-[#191919] text-white hover:bg-[#262626] transition-colors"
              aria-label="Close mobile menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-xs font-semibold border transition-all duration-150 ${
                    isActive
                      ? 'bg-[#D92332] border-[#D92332] text-white'
                      : 'bg-[#191919] border-[#262626] text-[#E5E5E5] hover:border-[#404040]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-[#1F1F1F] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">{userName}</div>
              <div className="text-[11px] text-[#A3A3A3] truncate">
                {userEmail || 'Preview Workspace'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                handleSignOut();
              }}
              className="flex items-center gap-1.5 bg-[#191919] border border-[#D92332]/60 text-[#D92332] px-3.5 py-2 rounded-lg text-xs font-bold shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{session ? 'Sign Out' : 'Exit Preview'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 sm:h-16 bg-white border-b border-[#E5E5E5] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              aria-label={isSidebarExpanded ? 'Collapse navigation sidebar' : 'Expand navigation sidebar'}
              title={isSidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
              className="hidden md:inline-flex p-2 rounded-md border border-[#E5E5E5] hover:border-[#111111] text-[#111111] transition-colors shrink-0"
            >
              {isSidebarExpanded ? (
                <PanelLeftClose className="h-4 w-4 transition-transform duration-200" />
              ) : (
                <PanelLeftOpen className="h-4 w-4 transition-transform duration-200" />
              )}
            </button>

            <div className="md:hidden shrink-0">
              <GridSightLogo variant="icon" theme="light" activePulse={!reducedMotion} />
            </div>

            <div className="min-w-0">
              <div className="text-xs text-[#707070] flex items-center gap-2 truncate">
                <span className="font-bold text-[#111111]">GridSight AI</span>
                <span aria-hidden="true">/</span>
                <span className="font-bold text-[#D92332] truncate">{currentNav.label}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 relative">
            <button
              type="button"
              onClick={() => setNotificationsOpen((o) => !o)}
              className="p-2 rounded-md border border-[#E5E5E5] hover:border-[#111111] text-[#111111] relative"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {notifications.length > 0 && (
                <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#D92332]" />
              )}
            </button>

            {notificationsOpen && (
              <div className="absolute right-0 top-12 w-72 sm:w-80 bg-white border border-[#111111] rounded-xl shadow-lg p-4 space-y-3 z-50 animate-enter">
                <div className="flex items-center justify-between text-xs font-bold text-[#111111] border-b border-[#E5E5E5] pb-2">
                  <span>System Activity</span>
                  <button type="button" onClick={() => setNotificationsOpen(false)} className="text-[#707070]">
                    Close
                  </button>
                </div>
                <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
                  {notifications.length === 0 ? (
                    <div className="text-[#707070]">No notifications.</div>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className="bg-[#F7F7F7] border border-[#E5E5E5] p-2.5 rounded-lg space-y-1">
                        <div className="text-[#111111]">{n.message}</div>
                        <div className="text-[10px] font-mono text-[#707070]">{n.time}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 pb-24 md:pb-6 max-w-7xl w-full mx-auto">
          <div key={activeTab} className="animate-enter">
              {activeTab === 'dashboard' && permissions.view_dashboard && (
                <DashboardView
                  userName={userName}
                  feeders={feeders}
                  events={events}
                  reports={reports}
                  backendConnected={backendConnected}
                  supabaseAuthenticated={Boolean(session)}
                  loading={loadingWorkspace}
                  reducedMotion={reducedMotion}
                  permissions={permissions}
                  onNavigate={setActiveTab}
                  onSelectFeeder={setSelectedFeederId}
                />
              )}

              {activeTab === 'network' && permissions.view_network && (
                <NetworkModelView
                  feeders={feeders.length > 0 ? feeders : REFERENCE_FEEDERS}
                  selectedFeederId={selectedFeederId}
                  onSelectFeeder={setSelectedFeederId}
                  topology={topology}
                  latestAnalysis={latestAnalysis}
                  backendConnected={backendConnected}
                  isDemoPreview={Boolean(!session && demoPreviewMode)}
                  onSaveCustomTopology={handleSaveCustomTopology}
                  onDeleteCustomTopology={handleDeleteCustomTopology}
                  onTracePath={
                    backendConnected && session?.user?.id
                      ? async (nodeId) => {
                          const res = await gridApi.tracePath(selectedFeederId, nodeId);
                          return res.path;
                        }
                      : undefined
                  }
                />
              )}

              {activeTab === 'analysis' && permissions.view_analysis && (
                <FaultAnalysisView
                  feeders={feeders.length > 0 ? feeders : REFERENCE_FEEDERS}
                  selectedFeederId={selectedFeederId}
                  onSelectFeeder={setSelectedFeederId}
                  topology={topology}
                  topologyMap={customTopologies}
                  backendConnected={backendConnected}
                  isDemoPreview={Boolean(!session && demoPreviewMode)}
                  onBackendStatusChange={setBackendConnected}
                  onOpenNetworkModel={() => setActiveTab('network')}
                  latestAnalysis={latestAnalysis}
                  permissions={permissions}
                  onAnalysisComplete={handleAnalysisComplete}
                  onAuditLog={recordActivity}
                />
              )}

              {activeTab === 'events' && permissions.view_events && (
                <FaultEventsView
                  events={events}
                  feeders={feeders.length > 0 ? feeders : REFERENCE_FEEDERS}
                  loading={loadingWorkspace || refreshingWorkspace}
                  loadError={eventsLoadError}
                  onRefresh={() => refreshWorkspaceData(true)}
                  permissions={permissions}
                  onOpenAnalysis={(ev) => {
                    setSelectedFeederId(ev.feeder_id);
                    setLatestAnalysis(ev);
                    setActiveTab('analysis');
                  }}
                  onUpdateEvent={handleUpdateEvent}
                  onDeleteEvent={handleDeleteEvent}
                  onAuditLog={recordActivity}
                />
              )}

              {activeTab === 'sources' && permissions.view_sources && (
                <DataSourcesView
                  dataSources={dataSources}
                  feeders={feeders.length > 0 ? feeders : REFERENCE_FEEDERS}
                  loading={loadingWorkspace || refreshingWorkspace}
                  loadError={sourcesLoadError}
                  onRefresh={() => refreshWorkspaceData(true)}
                  canUpload={permissions.upload_data_sources && permissions.view_analysis}
                  onGoToUpload={() => setActiveTab('analysis')}
                />
              )}

              {activeTab === 'reports' && permissions.view_reports && (
                <ReportsView
                  reports={reports}
                  events={events}
                  feeders={feeders.length > 0 ? feeders : REFERENCE_FEEDERS}
                  loading={loadingWorkspace || refreshingWorkspace}
                  loadError={reportsLoadError}
                  onRefresh={() => refreshWorkspaceData(true)}
                  permissions={permissions}
                  onAuditLog={recordActivity}
                />
              )}

              {activeTab === 'audit' && permissions.view_audit_log && (
                <AuditLogView
                  logs={auditLogs}
                  loading={loadingWorkspace || refreshingWorkspace}
                  loadError={auditLoadError}
                  onRefresh={() => refreshWorkspaceData(true)}
                  canExportCsv={permissions.export_reports_csv}
                  onExportCsvAudit={(filtered) =>
                    recordActivity(
                      'Audit Log',
                      'AUDIT_CSV_EXPORTED',
                      `Exported ${filtered.length} audit log records to CSV`
                    )
                  }
                />
              )}

              {activeTab === 'settings' && (permissions.view_settings || permissions.manage_users_permissions) && (
                <SettingsView
                  currentUserId={session?.user?.id || 'demo-session'}
                  userEmail={userEmail}
                  userName={userName}
                  isDemoSession={!session}
                  reducedMotion={reducedMotion}
                  onToggleReducedMotion={handleToggleReducedMotion}
                  backendConnected={backendConnected}
                  permissions={permissions}
                  managedUsers={managedUsers}
                  onCreateUser={handleCreateUser}
                  onSaveUserPermissions={handleSaveUserPermissions}
                  onSignOut={handleSignOut}
                />
              )}
          </div>
        </main>
      </div>

      {/* Mobile Native-App Bottom Navigation Bar (Icons + Names + Menu Sheet) */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#111111] border-t border-[#262626] text-white grid grid-cols-5 shadow-[0_-6px_24px_rgba(0,0,0,0.22)]"
      >
        {mobilePrimaryItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 text-[10px] font-semibold transition-colors ${
                isActive ? 'text-white' : 'text-[#A3A3A3] hover:text-white'
              }`}
            >
              {isActive && (
                <span className="absolute top-0 inset-x-3 h-0.5 bg-[#D92332] rounded-b" />
              )}
              <Icon className={`h-4 w-4 ${isActive ? 'text-[#D92332]' : ''}`} />
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen((o) => !o)}
          className={`relative flex flex-col items-center justify-center gap-1 py-2.5 px-1 text-[10px] font-semibold transition-colors ${
            mobileMenuOpen || mobileHasSecondaryActive ? 'text-white' : 'text-[#A3A3A3] hover:text-white'
          }`}
        >
          {(mobileMenuOpen || mobileHasSecondaryActive) && (
            <span className="absolute top-0 inset-x-3 h-0.5 bg-[#D92332] rounded-b" />
          )}
          <Menu className={`h-4 w-4 ${mobileMenuOpen || mobileHasSecondaryActive ? 'text-[#D92332]' : ''}`} />
          <span>Menu</span>
        </button>
      </nav>

      <AppUpdatePrompt />
    </div>
  );
}
