'use client';

import { useEffect } from 'react';

const MAX_TIMER_MS = 60_000;

/** Wipes ended events' door data on every page, including after the phone wakes up (SEC-27). */
export function DoorDataCleanup() {
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let unsubscribe: (() => void) | undefined;
    let run = 0;

    const start = async () => {
      if (typeof indexedDB === 'undefined') return;
      const { subscribeDoorChanges, wipeExpiredDoorData } = await import('@/lib/offline-pack');
      if (disposed) return;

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
      const onVisible = () => {
        if (document.visibilityState === 'visible') void check();
      };
      const onCheck = () => void check();

      unsubscribe = subscribeDoorChanges(onCheck);
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('pageshow', onCheck);
      window.addEventListener('focus', onCheck);
      window.addEventListener('online', onCheck);
      const remove = unsubscribe;
      unsubscribe = () => {
        remove();
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('pageshow', onCheck);
        window.removeEventListener('focus', onCheck);
        window.removeEventListener('online', onCheck);
      };
      void check();
    };

    void start().catch(() => undefined);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, []);

  return null;
}
