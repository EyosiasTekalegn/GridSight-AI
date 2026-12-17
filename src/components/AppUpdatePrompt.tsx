import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Sparkles, X } from 'lucide-react';

const CURRENT_BUILD_VERSION =
  typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : '';

const POLL_INTERVAL_MS = 45000;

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

      if (remoteVersion !== CURRENT_BUILD_VERSION) {
        setAvailableVersion(remoteVersion);
      } else {
        setAvailableVersion(null);
      }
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
    setRefreshing(true);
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
      // Proceed with reload even if cache clearing is unsupported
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
      className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-50 w-[calc(100%-2rem)] max-w-sm bg-white border border-[#111111] rounded-xl shadow-[0_20px_44px_-12px_rgba(17,17,17,0.28)] overflow-hidden animate-update-in"
    >
      <div className="h-1 bg-[#D92332] w-full" />
      <div className="p-4 flex items-start gap-3">
        <div className="h-9 w-9 rounded-lg bg-[#FDF2F2] border border-[#F5C2C7] text-[#D92332] flex items-center justify-center shrink-0">
          <Sparkles className="h-4 w-4" />
        </div>

        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-[#111111]">
                New Version Available
              </div>
              <p className="text-[11px] text-[#707070] mt-0.5 leading-relaxed">
                A new GridSight AI update is ready. Refresh to load the latest version.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDismissedVersion(availableVersion)}
              aria-label="Dismiss update notification"
              className="p-1 rounded-md text-[#707070] hover:text-[#111111] hover:bg-[#F7F7F7] transition-colors shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-60 text-white text-xs font-bold px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition-all active:scale-[0.98]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Updating...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDismissedVersion(availableVersion)}
              className="bg-[#F7F7F7] hover:bg-[#E5E5E5] text-[#111111] text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
            >
              Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
