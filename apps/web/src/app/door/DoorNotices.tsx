'use client';

import { useEffect, useRef, useState } from 'react';
import {
  dismissDoorSyncNotices,
  readDoorSyncNotices,
  subscribeDoorSyncNotices,
  type DoorNoticeCause,
  type DoorSyncNotice,
} from '@/lib/door-sync-notice';
import {
  checkEndedDoorData,
  doorTimeRemaining,
  ensureDoorUser,
  subscribeDoorChanges,
  wipeExpiredDoorData,
  type DoorServerTiming,
  type DoorTiming,
} from '@/lib/offline-pack';
import { DEFAULT_TIME_ZONE } from '@/lib/zoned-time';
import styles from './door.module.css';

const count = (n: number) => `${n} check-in${n === 1 ? '' : 's'}`;

const CAUSES: DoorNoticeCause[] = ['event_ended', 'session_ended', 'access_removed'];

/** What happened to check-ins that were deleted before they synced, and what staff can do. */
function MissingCheckIns({ n, cause }: { n: number; cause: DoorNoticeCause | 'signed_out' }) {
  const them = n === 1 ? 'it' : 'them';
  return (
    <p>
      {count(n)} hadn&apos;t synced and {n === 1 ? 'was' : 'were'} deleted from this phone
      {cause === 'session_ended'
        ? ' because your session ended'
        : cause === 'access_removed'
          ? ' because you lost access to the organisation'
          : ''}
      .{' '}
      {cause === 'session_ended' || cause === 'signed_out'
        ? `Signing in again won't bring ${them} back.`
        : `Reconnecting won't upload ${them}.`}{' '}
      Tell the organiser {n === 1 ? 'this check-in is' : 'these check-ins are'} missing.
    </p>
  );
}

/**
 * Count of check-ins deleted before they synced. Signed-in screens pass the user's id: notices
 * appear only once this phone's door data is confirmed to be theirs, because another user's sign-in
 * removes them first. Signed-out screens can't know who is looking, so they show the missing count
 * alone and can't dismiss it; the original user still sees it after signing in.
 */
export function DoorSyncNotices({
  userId,
  signedOut = false,
}: {
  userId?: string;
  signedOut?: boolean;
}) {
  const [stored, setNotices] = useState<DoorSyncNotice[]>([]);
  const [confirmedUser, setConfirmedUser] = useState<string | null>(null);

  useEffect(() => {
    if (signedOut || !userId) return;
    let cancelled = false;
    let timer: number | undefined;
    const confirm = () => {
      ensureDoorUser(userId).then(
        () => {
          if (cancelled) return;
          setNotices(readDoorSyncNotices());
          setConfirmedUser(userId);
        },
        () => {
          // Show nothing until this phone's data is known to belong to this user.
          if (!cancelled) timer = window.setTimeout(confirm, 5_000);
        },
      );
    };
    confirm();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userId, signedOut]);

  const notices = signedOut
    ? stored.filter((row) => row.missing > 0)
    : userId && confirmedUser === userId
      ? stored
      : [];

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
  const pendingDeadline = stored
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

  const uploaded = signedOut ? 0 : notices.reduce((sum, row) => sum + row.uploaded, 0);
  const missing = notices.reduce((sum, row) => sum + row.missing, 0);
  const pending = signedOut ? 0 : notices.reduce((sum, row) => sum + row.pending, 0);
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
              {count(uploaded)} {uploaded === 1 ? 'was' : 'were'} uploaded successfully.
            </p>
          ) : null}
          {signedOut ? (
            <MissingCheckIns n={missing} cause="signed_out" />
          ) : (
            CAUSES.map((cause) => {
              const n = notices
                .filter((row) => (row.cause ?? 'event_ended') === cause)
                .reduce((sum, row) => sum + row.missing, 0);
              return n > 0 ? <MissingCheckIns key={cause} n={n} cause={cause} /> : null;
            })
          )}
          {pending === 0 && !signedOut ? (
            <button
              type="button"
              className={styles.noticeDismiss}
              onClick={() => {
                dismissDoorSyncNotices(notices.map((row) => row.id));
                // Remove the stored staff user id now if no door data or notices remain.
                void wipeExpiredDoorData().catch(() => undefined);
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

/** Confirms event-end deletion only after this event's pack and queue are gone. */
export function DoorDeletionStatus({
  eventId,
  organisationId,
  timing,
  pendingTiming = false,
  onExtended,
}: {
  eventId: string;
  organisationId?: string;
  timing?: DoorServerTiming | null;
  pendingTiming?: boolean;
  onExtended?: () => void;
}) {
  const [state, setState] = useState<'checking' | 'done' | 'failed' | 'extended'>('checking');
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ timing, pendingTiming, onExtended });
  latest.current = { timing, pendingTiming, onExtended };

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    const check = (background = false) => {
      const current = ++sequence;
      if (!background) setState('checking');
      const { timing: known, pendingTiming: pending } = latest.current;
      void checkEndedDoorData(eventId, organisationId, known, pending).then(
        (result) => {
          if (cancelled || current !== sequence) return;
          if (result === 'extended') {
            setState('extended');
            latest.current.onExtended?.();
          } else {
            setState('done');
          }
        },
        () => {
          if (!cancelled && current === sequence) setState('failed');
        },
      );
    };
    check();
    const unsubscribe = subscribeDoorChanges(() => check(true));
    const onVisible = () => {
      if (document.visibilityState === 'visible') check(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [attempt, eventId, organisationId]);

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
      ) : state === 'extended' ? (
        <p className={styles.hint}>
          This event&apos;s end time has changed. Its offline data is still on this phone and will
          be deleted at the new end time.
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
            onClick={() => {
              const heading = document.querySelector<HTMLElement>('h1');
              if (heading) {
                heading.setAttribute('tabindex', '-1');
                heading.focus();
              }
              setAttempt((n) => n + 1);
            }}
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
        ...{ timeZone: timeZone || timing.timeZone || DEFAULT_TIME_ZONE },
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
