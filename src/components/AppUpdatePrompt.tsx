import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { GridSightSymbol } from './GridSightLogo';

const CURRENT_BUILD_VERSION =
  typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : '';

const POLL_INTERVAL_MS = 60000;
const RELOADED_VERSION_KEY = 'gridsight_reloaded_version';

export const AppUpdatePrompt: React.FC = () => {
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const checkForUpdate = useCallback(async () => {
    if (!CURRENT_BUILD_VERSION || typeof window === 'undefined') return;
    try {
      const res = await fetch(`/version.json?_t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) return;

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;

      const data = (await res.json()) as { version?: unknown };
      const remoteVersion =
        typeof data?.version === 'string' ? data.version.trim() : '';

      if (!remoteVersion) return;

      if (remoteVersion === CURRENT_BUILD_VERSION) {
        try {
          sessionStorage.removeItem(RELOADED_VERSION_KEY);
        } catch {
          // Ignore storage errors
        }
        setAvailableVersion(null);
        return;
      }

      try {
        if (sessionStorage.getItem(RELOADED_VERSION_KEY) === remoteVersion) {
          return;
        }
      } catch {
        // Ignore storage errors
      }

      setAvailableVersion(remoteVersion);
    } catch {
      // Ignore transient offline or network checks
    }
  }, []);

  useEffect(() => {
    if (!CURRENT_BUILD_VERSION) return;

    const initialTimer = window.setTimeout(() => {
      void checkForUpdate();
    }, 3000);

    const intervalId = window.setInterval(() => {
      void checkForUpdate();
    }, POLL_INTERVAL_MS);

    const onFocusOrOnline = () => {
      void checkForUpdate();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    };

    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkForUpdate]);

  const handleRefresh = async () => {
    if (!availableVersion) return;
    setRefreshing(true);
    try {
      sessionStorage.setItem(RELOADED_VERSION_KEY, availableVersion);
    } catch {
      // Ignore storage errors
    }
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // Proceed with reload if cache APIs are unavailable
    }
    window.location.reload();
  };

  if (!availableVersion || availableVersion === dismissedVersion) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 right-4 md:bottom-5 md:right-5 z-50 bg-[#111111] text-white border border-[#2A2A2A] rounded-xl shadow-[0_14px_30px_-8px_rgba(0,0,0,0.38)] px-3 py-2 flex items-center gap-2.5 animate-update-in max-w-[calc(100%-2rem)]"
    >
      <GridSightSymbol size={22} theme="dark" activePulse={false} />
      <span className="text-xs font-semibold whitespace-nowrap">
        New version available
      </span>

      <button
        type="button"
        onClick={handleRefresh}
        disabled={refreshing}
        className="bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-60 text-white text-xs font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-all active:scale-[0.98] shrink-0"
      >
        <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
        <span>{refreshing ? 'Updating...' : 'Refresh'}</span>
      </button>

      <button
        type="button"
        onClick={() => setDismissedVersion(availableVersion)}
        aria-label="Dismiss update notification"
        className="p-1 rounded-md text-[#A3A3A3] hover:text-white hover:bg-[#1F1F1F] transition-colors shrink-0"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
