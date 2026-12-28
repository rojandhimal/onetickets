'use client';

import { useEffect, useState } from 'react';
import { DoorSyncNotices } from '../door/DoorNotices';
import { readDoorSyncNotices, subscribeDoorSyncNotices } from '@/lib/door-sync-notice';
import styles from './signed-out-door-notice.module.css';

/**
 * Explains an ended door session on the sign-in page, where expired sessions are sent. The page
 * can't know who is looking, so it shows a count only: no name, event or organisation.
 */
export function SignedOutDoorNotice() {
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    const refresh = () => {
      if (readDoorSyncNotices().some((row) => row.cause === 'session_ended')) setEnded(true);
    };
    refresh();
    const unsubscribeNotices = subscribeDoorSyncNotices(refresh);
    // Data may be deleted while this page is open, even when no check-ins were lost.
    if (typeof indexedDB !== 'undefined') {
      void import('@/lib/offline-pack').then(
        ({ subscribeDoorChanges }) => {
          if (disposed) return;
          unsubscribe = subscribeDoorChanges((change) => {
            if (change.sessionEnded) setEnded(true);
          });
        },
        () => undefined,
      );
    }
    return () => {
      disposed = true;
      unsubscribeNotices();
      unsubscribe?.();
    };
  }, []);

  return (
    <div className={ended ? styles.notice : undefined}>
      <div role="status" aria-live="polite">
        {ended ? (
          <>
            <h2>You&apos;ve been signed out</h2>
            <p>Your session ended, so this phone&apos;s offline door data was deleted.</p>
          </>
        ) : null}
      </div>
      {ended ? <DoorSyncNotices signedOut /> : null}
    </div>
  );
}
