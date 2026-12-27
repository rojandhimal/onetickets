'use client';

import { useEffect, useState } from 'react';
import {
  dismissDoorSyncNotices,
  readDoorSyncNotices,
  subscribeDoorSyncNotices,
  type DoorSyncNotice,
} from '@/lib/door-sync-notice';
import { doorTimeRemaining, wipeExpiredDoorData, type DoorTiming } from '@/lib/offline-pack';
import styles from './door.module.css';

const count = (n: number) => `${n} check-in${n === 1 ? '' : 's'}`;

/** Dismissible count of check-ins removed by event-end cleanup. Door screens only. */
export function DoorSyncNotices() {
  const [notices, setNotices] = useState<DoorSyncNotice[]>([]);

  useEffect(() => {
    const refresh = () => setNotices(readDoorSyncNotices());
    refresh();
    const unsubscribe = subscribeDoorSyncNotices(refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // A final upload interrupted by closing the browser becomes a missing check-in warning.
  const pendingDeadline = notices
    .filter((row) => row.pending > 0)
    .reduce<number | null>(
      (earliest, row) =>
        earliest === null ? row.pendingUntil : Math.min(earliest, row.pendingUntil),
      null,
    );
  useEffect(() => {
    if (pendingDeadline === null) return;
    const timer = window.setTimeout(
      () => setNotices(readDoorSyncNotices()),
      Math.max(0, pendingDeadline - Date.now()) + 50,
    );
    return () => window.clearTimeout(timer);
  }, [pendingDeadline]);

  const uploaded = notices.reduce((sum, row) => sum + row.uploaded, 0);
  const missing = notices.reduce((sum, row) => sum + row.missing, 0);
  const pending = notices.reduce((sum, row) => sum + row.pending, 0);
  const warning = missing > 0 || pending > 0;

  return (
    <div className={styles.noticeRegion} role="status" aria-live="polite">
      {notices.length > 0 ? (
        <div className={warning ? styles.warning : styles.success}>
          <strong>
            <span aria-hidden="true">{warning ? '⚠ ' : '✓ '}</span>
            {pending > 0
              ? 'Uploading check-ins'
              : missing > 0
                ? 'Check-ins missing'
                : 'Check-ins uploaded'}
          </strong>
          {pending > 0 ? (
            <p>
              {count(pending)} {pending === 1 ? 'was' : 'were'} deleted from this phone.{' '}
              {pending === 1 ? 'Trying to upload it now…' : 'Trying to upload them now…'}
            </p>
          ) : null}
          {uploaded > 0 ? (
            <p>
              {count(uploaded)} removed from this phone {uploaded === 1 ? 'was' : 'were'} uploaded
              successfully.
            </p>
          ) : null}
          {missing > 0 ? (
            <p>
              {count(missing)} hadn&apos;t synced and {missing === 1 ? 'was' : 'were'} deleted from
              this phone. Reconnecting won&apos;t upload {missing === 1 ? 'it' : 'them'}. Tell the
              organiser {missing === 1 ? 'this check-in is' : 'these check-ins are'} missing.
            </p>
          ) : null}
          {pending === 0 ? (
            <button
              type="button"
              className={styles.noticeDismiss}
              onClick={() => {
                dismissDoorSyncNotices(notices.map((row) => row.id));
                const heading = document.querySelector<HTMLElement>('h1');
                if (heading) {
                  heading.setAttribute('tabindex', '-1');
                  heading.focus();
                }
              }}
            >
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Confirms event-end deletion only after the storage transaction succeeds. */
export function DoorDeletionStatus() {
  const [state, setState] = useState<'checking' | 'done' | 'failed'>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState('checking');
    void wipeExpiredDoorData().then(
      () => {
        if (!cancelled) setState('done');
      },
      () => {
        if (!cancelled) setState('failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className={styles.noticeRegion} role="status" aria-live="polite">
      {state === 'checking' ? (
        <p className={styles.hint}>
          This event has ended. Removing its offline data from this phone…
        </p>
      ) : state === 'done' ? (
        <p className={styles.hint}>
          This event has ended. Its offline data has been removed from this phone.
        </p>
      ) : (
        <div className={styles.warning}>
          <strong>
            <span aria-hidden="true">⚠ </span>Offline data not removed
          </strong>
          <p>
            This event has ended, but this phone couldn&apos;t remove its offline data. Try again
            before giving this phone to anyone else.
          </p>
          <button
            type="button"
            className={styles.noticeDismiss}
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

const WARNING_BEFORE_END_MS = 15 * 60 * 1000;

/** Warns door staff during the last 15 minutes when offline check-ins still need syncing. */
export function DoorEndingWarning({
  timing,
  pending,
  timeZone,
}: {
  timing: DoorTiming | null;
  pending: number;
  timeZone?: string;
}) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!timing || pending === 0) return;
    const remaining = doorTimeRemaining(timing);
    const delay = remaining - WARNING_BEFORE_END_MS;
    const refresh = () => setTick((n) => n + 1);
    const timer =
      delay > 0 ? window.setTimeout(refresh, Math.min(delay, 2_147_000_000)) : undefined;
    const interval = window.setInterval(refresh, 30_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [timing, pending]);

  const remaining = timing ? doorTimeRemaining(timing) : 0;
  const show = pending > 0 && remaining > 0 && remaining <= WARNING_BEFORE_END_MS;
  let time = '';
  if (show && timing?.endsAt) {
    time = new Date(timing.endsAt)
      .toLocaleTimeString('en-AU', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        ...(timeZone ? { timeZone } : {}),
      })
      .toLowerCase();
  }

  return (
    <div className={styles.noticeRegion} role="status" aria-live="polite">
      {show ? (
        <div className={styles.warning}>
          <strong>
            <span aria-hidden="true">⚠ </span>Sync check-ins before the event ends
          </strong>
          <p>
            This event ends at {time}. Connect to Wi‑Fi to sync {pending}{' '}
            {pending === 1 ? 'scan' : 'scans'} before then. Unsynced scans will be deleted when the
            event ends.
          </p>
        </div>
      ) : null}
    </div>
  );
}
