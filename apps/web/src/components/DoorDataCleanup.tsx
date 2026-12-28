'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

const MAX_TIMER_MS = 60_000;

/** Wipes ended events' door data on every page, including after the phone wakes up (SEC-27). */
export function DoorDataCleanup() {
  const pathname = usePathname();
  const refreshRef = useRef<(() => void) | null>(null);
  const previousPath = useRef(pathname);

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    // Signing in navigates within the same layout.
    refreshRef.current?.();
  }, [pathname]);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let retryTimer: number | undefined;
    let unsubscribe: (() => void) | undefined;
    let run = 0;
    let loading = false;
    let loaded = false;
    let refreshing = false;
    let refreshAgain = false;

    if (typeof indexedDB === 'undefined') return;

    const start = async () => {
      if (disposed || loading || loaded) return;
      loading = true;
      window.clearTimeout(retryTimer);
      let door: typeof import('@/lib/offline-pack');
      try {
        door = await import('@/lib/offline-pack');
      } catch {
        loading = false;
        if (!disposed) {
          retryTimer = window.setTimeout(() => void start(), MAX_TIMER_MS);
        }
        return;
      }
      loading = false;
      if (disposed) return;
      loaded = true;
      removeRetryListeners();

      const { subscribeDoorChanges, wipeExpiredDoorData, refreshStoredDoorData } = door;
      const check = async () => {
        const current = ++run;
        window.clearTimeout(timer);
        let delay: number | null;
        try {
          delay = await wipeExpiredDoorData();
        } catch {
          // Storage may be unavailable; try again on the next check.
          delay = MAX_TIMER_MS;
        }
        if (disposed || current !== run) return;
        if (delay !== null) {
          timer = window.setTimeout(() => void check(), Math.min(Math.max(delay, 0), MAX_TIMER_MS));
        }
      };
      const refresh = async () => {
        if (disposed) return;
        if (refreshing) {
          refreshAgain = true;
          return;
        }
        refreshing = true;
        try {
          do {
            refreshAgain = false;
            await refreshStoredDoorData().catch(() => undefined);
          } while (refreshAgain && !disposed);
        } finally {
          refreshing = false;
        }
      };
      const onVisible = () => {
        if (document.visibilityState === 'visible') {
          void check();
          void refresh();
        }
      };
      const onCheck = () => void check();
      const onReconnect = () => {
        void check();
        void refresh();
      };

      const refreshTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible' && !refreshing) void refresh();
      }, MAX_TIMER_MS);
      const remove = subscribeDoorChanges(onCheck);
      refreshRef.current = onReconnect;
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('pageshow', onReconnect);
      window.addEventListener('focus', onReconnect);
      window.addEventListener('online', onReconnect);
      unsubscribe = () => {
        remove();
        window.clearInterval(refreshTimer);
        refreshRef.current = null;
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('pageshow', onReconnect);
        window.removeEventListener('focus', onReconnect);
        window.removeEventListener('online', onReconnect);
      };
      void check();
      void refresh();
    };

    const retry = () => {
      if (!loaded) void start();
    };
    const retryVisible = () => {
      if (document.visibilityState === 'visible') retry();
    };
    const removeRetryListeners = () => {
      document.removeEventListener('visibilitychange', retryVisible);
      window.removeEventListener('pageshow', retry);
      window.removeEventListener('focus', retry);
      window.removeEventListener('online', retry);
    };
    document.addEventListener('visibilitychange', retryVisible);
    window.addEventListener('pageshow', retry);
    window.addEventListener('focus', retry);
    window.addEventListener('online', retry);
    refreshRef.current = retry;

    void start();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      removeRetryListeners();
      unsubscribe?.();
      refreshRef.current = null;
    };
  }, []);

  return null;
}
