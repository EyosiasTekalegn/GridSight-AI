import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  EngineComponentStatus,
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
  deleteFaultAnalysisFromSupabase,
  fetchAllUsersWithPermissions,
  fetchSupabaseAuditLogs,
  fetchSupabaseDataSources,
  fetchSupabaseFaultAnalyses,
  fetchSupabaseFeeders,
  fetchSupabaseReports,
  fetchUserPermissions,
  fetchUserProfile,
  insertSupabaseAuditLog,
  saveFaultAnalysisToSupabase,
  updateFaultAnalysisInSupabase,
  updateUserPermissionsInSupabase,
  updateUserReducedMotion,
} from './lib/supabaseData';
import { apiConfig, gridApi } from './lib/api';
import {
  DEMO_DATA_SOURCES,
  DEMO_EVENTS,
  DEMO_FEEDERS,
  DEMO_REPORTS,
  DEMO_TOPOLOGIES,
} from './data/demonstrationFixtures';
import { GridSightLogo } from './components/GridSightLogo';
import { AuthScreen } from './components/AuthScreen';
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

const DEFAULT_ENGINE_STATUSES: EngineComponentStatus[] = [
  {
    component: 'Signal Preprocessing & Symmetrical Components',
    status: 'Requires Backend',
    detail: 'Executed via Python FastAPI backend (SciPy/NumPy).',
  },
  {
    component: 'FLITC Trained CNN Weights',
    status: 'Unavailable',
    detail: 'No trained .h5/.pt CNN weights included in repository.',
  },
  {
    component: 'OpenDSS Circuit Simulator (opendssdirect.py)',
    status: 'Requires Backend',
    detail: 'Connect FastAPI backend to initialize OpenDSS IEEE 13-Node circuit.',
  },
];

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

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(!supabaseConfig.configured);
  const [demoPreviewMode, setDemoPreviewMode] = useState<boolean>(false);
  const [profileName, setProfileName] = useState<string>('');

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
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
  const [usingDemoFixture, setUsingDemoFixture] = useState<boolean>(false);
  const [feeders, setFeeders] = useState<FeederSummary[]>([]);
  const [selectedFeederId, setSelectedFeederId] = useState<string>('IEEE-13');
  const [topology, setTopology] = useState<FeederTopology>(DEMO_TOPOLOGIES['IEEE-13']);
  const [events, setEvents] = useState<FaultAnalysisResult[]>([]);
  const [dataSources, setDataSources] = useState<DataSourceRecord[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [engineStatuses, setEngineStatuses] = useState<EngineComponentStatus[]>(DEFAULT_ENGINE_STATUSES);
  const [latestAnalysis, setLatestAnalysis] = useState<FaultAnalysisResult | null>(null);
  const [notifications, setNotifications] = useState<{ id: string; message: string; time: string }[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
  }, [reducedMotion]);

  const userEmail = session?.user?.email || null;
  const userName =
    profileName ||
    (session?.user?.user_metadata?.full_name as string | undefined) ||
    (userEmail ? userEmail.split('@')[0] : 'Demonstration User');

  const recordActivity = useCallback(
    async (module: string, action: string, details: string, targetId?: string) => {
      const actorId = session?.user?.id || null;
      const actorEmail = session?.user?.email || 'demo-preview@eeu.local';
      const actorName =
        profileName ||
        (session?.user?.user_metadata?.full_name as string | undefined) ||
        (session?.user?.email ? session.user.email.split('@')[0] : 'Demonstration User');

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

      if (apiConfig.configured && backendConnected) {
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

  useEffect(() => {
    if (!supabase) {
      setAuthChecked(true);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthChecked(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (event === 'SIGNED_IN' && nextSession?.user) {
        setAuditLogs((prev) => [
          {
            id: `AUD-SIGNIN-${Date.now()}`,
            actor_id: nextSession.user.id,
            actor_email: nextSession.user.email || 'user',
            actor_name:
              (nextSession.user.user_metadata?.full_name as string | undefined) ||
              (nextSession.user.email ? nextSession.user.email.split('@')[0] : 'Engineer'),
            module: 'Auth',
            action: 'USER_SIGNED_IN',
            target_id: nextSession.user.id,
            details: 'Authenticated via Supabase session',
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session && !demoPreviewMode) return;

    let cancelled = false;
    setLoadingWorkspace(true);

    const loadAll = async () => {
      const nextNotes: { id: string; message: string; time: string }[] = [];
      let currentPerms: UserPermissions = demoPreviewMode
        ? { ...FULL_PERMISSIONS }
        : { ...DEFAULT_USER_PERMISSIONS };

      if (session?.user?.id) {
        const [prof, userPerms, dbFeeders, dbEvents, dbSources, dbReports, dbLogs] =
          await Promise.all([
            fetchUserProfile(session.user.id),
            fetchUserPermissions(session.user.id),
            fetchSupabaseFeeders(),
            fetchSupabaseFaultAnalyses(),
            fetchSupabaseDataSources(),
            fetchSupabaseReports(),
            fetchSupabaseAuditLogs(),
          ]);
        if (cancelled) return;

        if (prof?.full_name) setProfileName(prof.full_name);
        if (typeof prof?.reduced_motion === 'boolean') setReducedMotion(prof.reduced_motion);

        if (prof?.role === 'admin' && !userPerms) {
          currentPerms = { ...FULL_PERMISSIONS };
        } else if (userPerms) {
          currentPerms = prof?.role === 'admin'
            ? { ...userPerms, manage_users_permissions: true }
            : userPerms;
        }
        setPermissions(currentPerms);

        if (dbFeeders) setFeeders(dbFeeders);
        if (dbEvents) setEvents(dbEvents);
        if (dbSources) setDataSources(dbSources);
        if (dbReports) setReports(dbReports);
        if (dbLogs) setAuditLogs(dbLogs);

        if (currentPerms.manage_users_permissions) {
          const allUsers = await fetchAllUsersWithPermissions();
          if (!cancelled && allUsers) setManagedUsers(allUsers);
        }

        nextNotes.push({
          id: 'supa-sync',
          message: 'Synchronized workspace records from Supabase PostgreSQL.',
          time: new Date().toLocaleTimeString(),
        });
      } else if (demoPreviewMode) {
        setPermissions({ ...FULL_PERMISSIONS });
        setManagedUsers([
          {
            id: 'demo-session',
            full_name: 'Demonstration Admin',
            email: 'demo-preview@eeu.local',
            permissions: { ...FULL_PERMISSIONS },
          },
        ]);
      }

      if (apiConfig.configured) {
        try {
          const [_health, engineRes, feedersRes, eventsRes, dsRes, repRes, logsRes] =
            await Promise.all([
              gridApi.checkHealth(),
              gridApi.getEngineStatus(),
              gridApi.listFeeders(),
              gridApi.listEvents(),
              gridApi.listDataSources(),
              gridApi.listReports(),
              gridApi.listAuditLogs().catch(() => ({ source: 'none', logs: [] })),
            ]);
          if (cancelled) return;
          setBackendConnected(true);
          setEngineStatuses(engineRes.components);
          if (feedersRes.feeders.length > 0) setFeeders(feedersRes.feeders);
          if (!session && eventsRes.events.length > 0) setEvents(eventsRes.events);
          if (!session && dsRes.data_sources.length > 0) setDataSources(dsRes.data_sources);
          if (!session && repRes.reports.length > 0) setReports(repRes.reports);
          if (!session && logsRes.logs.length > 0) setAuditLogs(logsRes.logs);

          if (currentPerms.manage_users_permissions) {
            try {
              const usersRes = await gridApi.listUsers();
              if (!cancelled && usersRes.users.length > 0) setManagedUsers(usersRes.users);
            } catch {
              // Supabase admin env var may not be set on backend
            }
          }

          nextNotes.push({
            id: 'api-ok',
            message: `Connected to FastAPI backend (${apiConfig.baseUrl}).`,
            time: new Date().toLocaleTimeString(),
          });
        } catch (err) {
          if (cancelled) return;
          setBackendConnected(false);
          nextNotes.push({
            id: 'api-err',
            message: `FastAPI unreachable (${err instanceof Error ? err.message : 'connection error'}).`,
            time: new Date().toLocaleTimeString(),
          });
        }
      } else {
        setBackendConnected(false);
        nextNotes.push({
          id: 'cfg-api',
          message: 'VITE_API_BASE_URL not configured.',
          time: 'System',
        });
      }

      if (!session && demoPreviewMode && !apiConfig.configured) {
        setFeeders(DEMO_FEEDERS);
      }

      if (!cancelled) {
        setNotifications(nextNotes);
        setLoadingWorkspace(false);
      }
    };

    loadAll();
    return () => {
      cancelled = true;
    };
  }, [session, demoPreviewMode]);

  useEffect(() => {
    if (!backendConnected) {
      setTopology(DEMO_TOPOLOGIES[selectedFeederId] || DEMO_TOPOLOGIES['IEEE-13']);
      return;
    }
    gridApi
      .getTopology(selectedFeederId)
      .then((topo) => setTopology(topo))
      .catch(() => {
        setTopology(DEMO_TOPOLOGIES[selectedFeederId] || DEMO_TOPOLOGIES['IEEE-13']);
      });
  }, [selectedFeederId, backendConnected]);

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

  useEffect(() => {
    if (visibleNavItems.length > 0 && !visibleNavItems.some((item) => item.id === activeTab)) {
      setActiveTab(visibleNavItems[0].id);
    }
  }, [visibleNavItems, activeTab]);

  const handleLoadDemoFixtures = () => {
    setUsingDemoFixture(true);
    if (feeders.length === 0) setFeeders(DEMO_FEEDERS);
    setEvents(DEMO_EVENTS);
    setDataSources(DEMO_DATA_SOURCES);
    setReports(DEMO_REPORTS);
    recordActivity(
      'Dashboard',
      'DEMO_FIXTURE_LOADED',
      'Loaded labeled IEEE-13 and EEU reference fixtures for workspace inspection'
    );
    setNotifications((prev) => [
      {
        id: `demo-${Date.now()}`,
        message: 'Loaded labeled IEEE-13 & EEU demonstration fixtures.',
        time: new Date().toLocaleTimeString(),
      },
      ...prev,
    ]);
  };

  const handleAnalysisComplete = async (result: FaultAnalysisResult, mode: 'manual' | 'upload') => {
    setLatestAnalysis(result);
    setUsingDemoFixture(false);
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

    if (session?.user?.id) {
      await saveFaultAnalysisToSupabase(session.user.id, result);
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
        // Ignore if event only existed in local session fixture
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
        // Ignore if event only existed in local session fixture
      }
    }
    await recordActivity(
      'Fault Events',
      'EVENT_DELETED',
      `Deleted fault analysis record ${analysisId}`,
      analysisId
    );
  };

  const handleCreateUser = async (payload: {
    full_name: string;
    email: string;
    password: string;
  }) => {
    if (apiConfig.configured && backendConnected) {
      const res = await gridApi.createUser(payload);
      setManagedUsers((prev) => [...prev, res.user]);
      await recordActivity(
        'Settings',
        'USER_CREATED',
        `Provisioned Supabase user ${payload.full_name} (${payload.email})`,
        res.user.id
      );
      return;
    }

    if (demoPreviewMode) {
      const localUser: ManagedUser = {
        id: `demo-user-${Date.now()}`,
        full_name: payload.full_name,
        email: payload.email,
        created_at: new Date().toISOString(),
        permissions: { ...DEFAULT_USER_PERMISSIONS },
      };
      setManagedUsers((prev) => [...prev, localUser]);
      await recordActivity(
        'Settings',
        'USER_CREATED_SESSION',
        `Added session-preview user ${payload.full_name} (${payload.email})`,
        localUser.id
      );
      return;
    }

    throw new Error(
      'FastAPI backend with SUPABASE_SECRET_KEY is required to create authenticated Supabase users.'
    );
  };

  const handleSaveUserPermissions = async (userId: string, nextPerms: UserPermissions) => {
    setManagedUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, permissions: { ...nextPerms } } : u))
    );

    if (userId === session?.user?.id || userId === 'demo-session') {
      setPermissions({ ...nextPerms });
    }

    if (apiConfig.configured && backendConnected && !userId.startsWith('demo-')) {
      await gridApi.updateUserPermissions(userId, nextPerms);
    } else if (session?.user?.id && !userId.startsWith('demo-')) {
      const ok = await updateUserPermissionsInSupabase(userId, nextPerms, session.user.id);
      if (!ok) {
        throw new Error('Supabase RLS denied permission update for this account.');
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
      session ? 'Signed out of Supabase session' : 'Exited demonstration preview'
    );
    if (supabase && session) {
      await supabase.auth.signOut();
    }
    setDemoPreviewMode(false);
    setUsingDemoFixture(false);
    setEvents([]);
    setReports([]);
    setDataSources([]);
    setManagedUsers([]);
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
      <AuthScreen
        onEnterDemoPreview={() => {
          setDemoPreviewMode(true);
          setAuditLogs((prev) => [
            {
              id: `AUD-DEMO-${Date.now()}`,
              actor_id: null,
              actor_email: 'demo-preview@eeu.local',
              actor_name: 'Demonstration Admin',
              module: 'Auth',
              action: 'DEMO_PREVIEW_OPENED',
              target_id: null,
              details: 'Entered unauthenticated demonstration workspace',
              created_at: new Date().toISOString(),
            },
            ...prev,
          ]);
        }}
      />
    );
  }

  const isSidebarExpanded = sidebarPinned || sidebarHovered;
  const currentNav = visibleNavItems.find((n) => n.id === activeTab) || visibleNavItems[0] || NAV_ITEMS[0];
  const mobilePrimaryItems = visibleNavItems.slice(0, 4);
  const mobileHasSecondaryActive = visibleNavItems.slice(4).some((item) => item.id === activeTab);

  return (
    <div className="min-h-[100dvh] bg-[#F7F7F7] text-[#111111] flex flex-col md:flex-row">
      {/* Desktop Sidebar: Smooth Auto-Collapse/Expand on Hover + Click-to-Stay-Expanded */}
      <aside
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
        className={`hidden md:flex flex-col justify-between bg-[#111111] text-white border-r border-[#1F1F1F] transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] shrink-0 overflow-hidden sticky top-0 h-screen ${
          isSidebarExpanded ? 'w-64' : 'w-20'
        }`}
      >
        <div>
          <div className="h-16 px-4 flex items-center justify-between border-b border-[#1F1F1F]">
            <button
              type="button"
              onClick={() => setSidebarPinned((p) => !p)}
              className="flex items-center min-w-0 text-left focus:outline-none"
              title={sidebarPinned ? 'Click to enable auto-collapse' : 'Click to keep sidebar expanded'}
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
              onClick={() => setSidebarPinned((p) => !p)}
              aria-label={sidebarPinned ? 'Unpin sidebar (auto-collapse)' : 'Keep sidebar expanded'}
              title={sidebarPinned ? 'Auto-collapse on hover' : 'Keep sidebar expanded'}
              className={`p-1.5 rounded-md text-[#A3A3A3] hover:text-white hover:bg-[#191919] transition-all duration-200 ${
                isSidebarExpanded ? 'opacity-100 scale-100' : 'opacity-0 scale-75 pointer-events-none w-0 p-0 overflow-hidden'
              }`}
            >
              {sidebarPinned ? (
                <Pin className="h-3.5 w-3.5 text-[#D92332]" />
              ) : (
                <PinOff className="h-3.5 w-3.5" />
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
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-all duration-200 whitespace-nowrap ${
                    isActive
                      ? 'bg-[#D92332] text-white'
                      : 'text-[#D4D4D4] hover:bg-[#191919] hover:text-white'
                  }`}
                  title={!isSidebarExpanded ? item.label : undefined}
                  aria-label={item.label}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span
                    className={`truncate transition-all duration-200 ${
                      isSidebarExpanded ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-2 w-0 overflow-hidden'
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
            className={`bg-[#191919] border border-[#262626] rounded-lg transition-all duration-200 overflow-hidden ${
              isSidebarExpanded ? 'p-3 opacity-100 max-h-24' : 'p-0 opacity-0 max-h-0 border-0'
            }`}
          >
            <div className="text-xs font-bold text-white truncate">{userName}</div>
            <div className="text-[11px] text-[#A3A3A3] truncate">
              {userEmail || 'Unauthenticated Demo'}
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            title={!isSidebarExpanded ? (session ? 'Sign Out' : 'Exit Demo') : undefined}
            className="w-full flex items-center gap-3 px-3.5 py-2 text-xs font-semibold text-[#D4D4D4] hover:bg-[#191919] hover:text-[#D92332] rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span
              className={`truncate transition-all duration-200 ${
                isSidebarExpanded ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-2 w-0 overflow-hidden'
              }`}
            >
              {session ? 'Sign Out' : 'Exit Demo'}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile App Bottom-Up Menu Sheet */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex flex-col justify-end">
          <div
            className="flex-1 bg-black/55 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="bg-[#111111] text-white rounded-t-2xl border-t border-[#2A2A2A] p-5 pb-8 space-y-5 animate-card-in max-h-[82dvh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#1F1F1F] pb-3.5">
              <GridSightLogo variant="sidebar" theme="dark" activePulse={!reducedMotion} />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg bg-[#191919] text-white hover:bg-[#262626]"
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
                    className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-xs font-semibold border transition-colors ${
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
                  {userEmail || 'Unauthenticated Demo'}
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
                <span>{session ? 'Sign Out' : 'Exit Demo'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 sm:h-16 bg-white border-b border-[#E5E5E5] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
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
            <div className="flex items-center gap-2 text-[11px] sm:text-xs border border-[#E5E5E5] bg-[#F7F7F7] px-2.5 sm:px-3 py-1.5 rounded-md">
              <span className={`h-2 w-2 rounded-full ${backendConnected ? 'bg-[#111111]' : 'bg-[#D92332]'}`} />
              <span className="font-semibold text-[#111111] whitespace-nowrap">
                {loadingWorkspace
                  ? 'Syncing...'
                  : backendConnected
                  ? 'FastAPI OK'
                  : 'Offline'}
              </span>
            </div>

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
          {activeTab === 'dashboard' && permissions.view_dashboard && (
            <DashboardView
              userName={userName}
              feeders={feeders}
              events={events}
              reports={reports}
              backendConnected={backendConnected}
              supabaseAuthenticated={Boolean(session)}
              isDemoData={usingDemoFixture}
              loading={loadingWorkspace}
              reducedMotion={reducedMotion}
              permissions={permissions}
              onNavigate={setActiveTab}
              onSelectFeeder={setSelectedFeederId}
              onLoadDemoFixtures={handleLoadDemoFixtures}
            />
          )}

          {activeTab === 'network' && permissions.view_network && (
            <NetworkModelView
              feeders={feeders.length > 0 ? feeders : DEMO_FEEDERS}
              selectedFeederId={selectedFeederId}
              onSelectFeeder={setSelectedFeederId}
              topology={topology}
              latestAnalysis={latestAnalysis}
              onTracePath={
                backendConnected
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
              feeders={feeders.length > 0 ? feeders : DEMO_FEEDERS}
              selectedFeederId={selectedFeederId}
              onSelectFeeder={setSelectedFeederId}
              backendConnected={backendConnected}
              engineStatuses={engineStatuses}
              latestAnalysis={latestAnalysis}
              permissions={permissions}
              onAnalysisComplete={handleAnalysisComplete}
              onAuditLog={recordActivity}
            />
          )}

          {activeTab === 'events' && permissions.view_events && (
            <FaultEventsView
              events={events}
              permissions={permissions}
              onOpenAnalysis={(ev) => {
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
              feeders={feeders.length > 0 ? feeders : DEMO_FEEDERS}
              canUpload={permissions.upload_data_sources && permissions.view_analysis}
              onGoToUpload={() => setActiveTab('analysis')}
            />
          )}

          {activeTab === 'reports' && permissions.view_reports && (
            <ReportsView
              reports={reports}
              events={events}
              permissions={permissions}
              onAuditLog={recordActivity}
            />
          )}

          {activeTab === 'audit' && permissions.view_audit_log && (
            <AuditLogView
              logs={auditLogs}
              loading={loadingWorkspace}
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
              engineStatuses={engineStatuses}
              permissions={permissions}
              managedUsers={managedUsers}
              onCreateUser={handleCreateUser}
              onSaveUserPermissions={handleSaveUserPermissions}
              onSignOut={handleSignOut}
            />
          )}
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
    </div>
  );
}
