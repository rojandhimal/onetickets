'use client';

import type { CheckInCountDto, CheckInScanDto, OfflinePackDto } from '@onetickets/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  beginDoorRequest,
  doorClockOffset,
  doorGeneration,
  doorTimeRemaining,
  ensureDoorUser,
  handleDoorAccessFailure,
  isDoorDataExpired,
  listQueuedScans,
  loadOfflinePack,
  recordOfflineScan,
  removeQueuedScan,
  subscribeDoorChanges,
  updateDoorEventEnd,
  uploadQueuedScan,
  wipeExpiredDoorData,
  withDoorUploadLock,
  type DoorServerTiming,
  type DoorTiming,
} from '@/lib/offline-pack';
import { verifyOfflineScan } from '@/lib/offline-verify';
import { DoorClearedScreen, type DoorClearedReason } from '../DoorClearedScreen';
import { DoorDeletionStatus, DoorEndingWarning, DoorSyncNotices } from '../DoorNotices';
import styles from '../door.module.css';
import { NameSearch } from './NameSearch';
import scanStyles from './scan.module.css';

function resultTitle(result: CheckInScanDto): string {
  if (result.result === 'admit') return 'Admit 1';
  if (result.result === 'already_in') return 'Already in';
  return 'Not valid';
}

function resultIcon(result: CheckInScanDto): string {
  if (result.result === 'admit') return '✓';
  if (result.result === 'already_in') return '!';
  return '✕';
}

function invalidReasonDetail(
  reason: Extract<CheckInScanDto, { result: 'invalid' }>['reason'],
): string {
  switch (reason) {
    case 'wrong_event':
      return 'Wrong event. Do not admit.';
    case 'revoked':
      return 'Ticket was cancelled or refunded. Do not admit.';
    case 'feature_off':
      return 'Check-in is not enabled on this API.';
    default:
      return 'Not a OneTickets ticket for this event. Do not admit. Offer to look them up by name if they think this is wrong.';
  }
}

function playTone(kind: CheckInScanDto['result']): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const beep = (frequency: number, startAt: number, duration: number, type: OscillatorType) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      gain.gain.value = 0.0001;
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.2, startAt + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + duration + 0.02);
    };
    const now = ctx.currentTime;
    if (kind === 'admit') beep(880, now, 0.12, 'sine');
    else if (kind === 'already_in') {
      beep(523.25, now, 0.1, 'triangle');
      beep(523.25, now + 0.16, 0.1, 'triangle');
    } else beep(180, now, 0.28, 'sawtooth');
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    // best-effort
  }
}

function vibrateFor(kind: CheckInScanDto['result']): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (kind === 'admit') navigator.vibrate(80);
  else if (kind === 'already_in') navigator.vibrate([80, 80, 80]);
  else navigator.vibrate(400);
}

const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 15_000;

export function ScanClient({
  organisationId,
  eventId,
  doorName,
  eventName,
  userId,
}: {
  organisationId: string;
  eventId: string;
  doorName: string;
  eventName: string;
  userId: string;
}) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckInScanDto | null>(null);
  const [count, setCount] = useState<CheckInCountDto | null>(null);
  const [nameSearch, setNameSearch] = useState(false);
  // Matches the server's markup; the effect below reads the real state after hydration.
  const [online, setOnline] = useState(true);
  const [pack, setPack] = useState<OfflinePackDto | null>(null);
  const [pendingSync, setPendingSync] = useState(0);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);
  const nextGuestRef = useRef<HTMLButtonElement>(null);
  const endedRef = useRef(false);
  const endedHeadingRef = useRef<HTMLHeadingElement>(null);
  const timingRef = useRef<DoorTiming | null>(null);
  const [timing, setTiming] = useState<DoorTiming | null>(null);
  const [ended, setEnded] = useState(false);
  const [cleared, setCleared] = useState<DoorClearedReason | null>(null);
  const signedOutRef = useRef(false);
  const pendingTimingRef = useRef<DoorServerTiming | null>(null);
  const [pendingTiming, setPendingTiming] = useState(false);

  const rememberTiming = useCallback((next: DoorTiming) => {
    const merged = {
      ...next,
      ...(!next.timeZone && timingRef.current?.timeZone
        ? { timeZone: timingRef.current.timeZone }
        : {}),
    };
    timingRef.current = merged;
    setTiming(merged);
  }, []);

  const endEvent = useCallback(() => {
    endedRef.current = true;
    setEnded(true);
    setPack(null);
    setResult(null);
    setToken('');
    setError(null);
    setNameSearch(false);
    setCount(null);
    setPendingSync(0);
    setSyncBanner(null);
  }, []);

  const hasEnded = useCallback(() => {
    if (endedRef.current || signedOutRef.current) return true;
    if (timingRef.current && isDoorDataExpired(timingRef.current)) {
      endEvent();
      void wipeExpiredDoorData().catch(() => undefined);
      return true;
    }
    return false;
  }, [endEvent]);

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    const syncStored = async () => {
      const current = ++sequence;
      const started = doorGeneration();
      try {
        const [stored, queued] = await Promise.all([
          loadOfflinePack(eventId, userId),
          listQueuedScans(eventId),
        ]);
        if (cancelled || current !== sequence || started !== doorGeneration()) return;
        if (signedOutRef.current) return;
        if (!stored) {
          setPack(null);
          setPendingSync(0);
          return;
        }
        const timing: DoorTiming = {
          endsAt: stored.endsAt,
          clockOffsetMs: (stored as OfflinePackDto & DoorTiming).clockOffsetMs ?? 0,
          ...(stored.timeZone ? { timeZone: stored.timeZone } : {}),
        };
        if (endedRef.current) {
          // Another tab learned that the organiser extended the event.
          if (pendingTimingRef.current || isDoorDataExpired(timing)) return;
          const previous = timingRef.current;
          if (previous && previous.endsAt === timing.endsAt) return;
          endedRef.current = false;
          setEnded(false);
        }
        if (pendingTimingRef.current) return;
        rememberTiming(timing);
        setPack(stored);
        setPendingSync(queued.length);
      } catch {
        // The next change or timer checks again.
      }
    };
    const unsubscribe = subscribeDoorChanges((change) => {
      if (change.cleared) {
        sequence += 1;
        const sameUser = Boolean(userId && change.nextUser === userId);
        signedOutRef.current = !sameUser;
        setCleared(sameUser ? null : change.sessionEnded ? 'signed_out' : 'cleared');
        setPack(null);
        setResult(null);
        setToken('');
        setNameSearch(false);
        setPendingSync(0);
        setCount(null);
        setSyncBanner(null);
        return;
      }
      if (
        change.accessRemoved === organisationId ||
        change.wipes.some((wipe) => wipe.eventId === eventId && wipe.reason === 'access_removed')
      ) {
        sequence += 1;
        signedOutRef.current = true;
        setCleared('access_removed');
        setPack(null);
        setResult(null);
        setToken('');
        setNameSearch(false);
        setPendingSync(0);
        setCount(null);
        setSyncBanner(null);
        return;
      }
      for (const wipe of change.wipes) {
        if (wipe.eventId !== eventId) continue;
        if (wipe.reason === 'ended') endEvent();
        else {
          setPack(null);
          setPendingSync(0);
          setError('Download the offline pack again before scanning offline.');
        }
      }
      if (change.wipes.length === 0) void syncStored();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [organisationId, eventId, endEvent, rememberTiming, userId]);

  useEffect(() => {
    if (!timing || ended) return;
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      if (hasEnded()) return;
      timer = window.setTimeout(check, Math.min(doorTimeRemaining(timing), 60_000));
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
    };
  }, [timing, ended, hasEnded]);

  useEffect(() => {
    if (ended) endedHeadingRef.current?.focus();
  }, [ended]);

  const countSequence = useRef({ sent: 0, shown: 0 });
  const refreshCount = useCallback(async () => {
    const sequence = ++countSequence.current.sent;
    const showCount = (body: CheckInCountDto) => {
      if (endedRef.current || signedOutRef.current) return;
      if (sequence < countSequence.current.shown) return;
      countSequence.current.shown = sequence;
      setCount(body);
    };
    try {
      if (signedOutRef.current || (endedRef.current && !pendingTimingRef.current)) return;
      const started = doorGeneration();
      const request = await beginDoorRequest(false).catch(() => null);
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
        { cache: 'no-store' },
      );
      if (started !== doorGeneration() || signedOutRef.current) return;
      if (!response.ok) {
        await handleDoorAccessFailure(response, organisationId, request, eventId);
        return;
      }
      const body = (await response.json()) as CheckInCountDto;
      if (started !== doorGeneration() || signedOutRef.current) return;

      if (userId && body.userId && body.userId !== userId) {
        await ensureDoorUser(body.userId);
        signedOutRef.current = true;
        setCleared('cleared');
        setPack(null);
        setResult(null);
        setCount(null);
        return;
      }

      if (typeof body.endsAt === 'string') {
        const next: DoorTiming = {
          endsAt: body.endsAt,
          clockOffsetMs: doorClockOffset(body.serverTime),
          ...(body.timeZone ? { timeZone: body.timeZone } : {}),
        };
        let updated: Awaited<ReturnType<typeof updateDoorEventEnd>>;
        try {
          updated = await updateDoorEventEnd(
            organisationId,
            eventId,
            body.endsAt,
            next.clockOffsetMs ?? 0,
            request ?? undefined,
            { userId: body.userId, timeZone: body.timeZone },
          );
        } catch {
          // Keep the server's end in memory and retry saving it on the next poll or deletion check.
          const previousPending = pendingTimingRef.current;
          if (
            previousPending?.request &&
            request &&
            request.order < previousPending.request.order
          ) {
            return;
          }
          pendingTimingRef.current = { ...next, request };
          setPendingTiming(true);
          rememberTiming(next);
          setPack((current) => (current ? { ...current, ...next } : current));
          hasEnded();
          return;
        }
        if (updated === 'cleared') return;
        if (updated === 'stale') {
          // Another refresh already stored a newer end time. This count is still worth showing.
          if (started === doorGeneration()) showCount(body);
          return;
        }
        if (started !== doorGeneration() || signedOutRef.current) return;
        pendingTimingRef.current = null;
        setPendingTiming(false);
        const previous = timingRef.current;
        if (
          !previous ||
          previous.endsAt !== next.endsAt ||
          Math.abs((previous.clockOffsetMs ?? 0) - (next.clockOffsetMs ?? 0)) >= 5_000 ||
          (next.timeZone !== undefined && previous.timeZone !== next.timeZone) ||
          isDoorDataExpired(next)
        ) {
          rememberTiming(next);
          setPack((current) => (current ? { ...current, ...next } : current));
        }
        if (hasEnded()) return;
      }
      showCount(body);
    } catch {
      // keep last
    }
  }, [organisationId, eventId, rememberTiming, hasEnded, userId]);

  function applyResult(body: CheckInScanDto) {
    if (hasEnded()) return;
    setResult(body);
    setNameSearch(false);
    playTone(body.result);
    vibrateFor(body.result);
    void refreshCount();
    if (body.result === 'admit') {
      window.setTimeout(() => {
        setResult(null);
        setToken('');
      }, 1500);
    }
  }

  const uploadQueue = useCallback(async () => {
    const started = doorGeneration();
    const queued = await listQueuedScans(eventId);
    if (endedRef.current || signedOutRef.current || started !== doorGeneration()) return;
    setPendingSync(queued.length);
    if (queued.length === 0 || !navigator.onLine) return;
    let synced = 0;
    let conflict = 0;
    const conflictDoors = new Set<string>();
    for (const item of queued) {
      if (hasEnded() || started !== doorGeneration()) return;
      try {
        if (userId && item.userId !== userId) {
          await ensureDoorUser(userId);
          return;
        }
        // A stalled connection must not hold up the retry. Repeating an upload is safe: the API
        // records each clientCheckInId once.
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
        const body = await uploadQueuedScan(
          item,
          { organisationId, eventId },
          controller.signal,
        ).finally(() => window.clearTimeout(timeout));
        if (!body) continue;
        await removeQueuedScan(item.id);
        synced += 1;
        if (
          body.result === 'already_in' &&
          body.previousDoorName &&
          body.previousDoorName !== item.doorName
        ) {
          conflict += 1;
          conflictDoors.add(body.previousDoorName);
        }
      } catch {
        break;
      }
    }
    const remaining = await listQueuedScans(eventId);
    if (endedRef.current || signedOutRef.current || started !== doorGeneration()) return;
    setPendingSync(remaining.length);
    if (synced > 0) {
      const parts = [`Synced ${synced} scan${synced === 1 ? '' : 's'}.`];
      if (conflict > 0) {
        const doorLabel = conflictDoors.size === 1 ? [...conflictDoors][0]! : 'another door';
        parts.push(
          `${conflict} ticket${conflict === 1 ? ' was' : 's were'} also admitted at ${doorLabel} while offline; flagged for the organiser.`,
        );
      }
      setSyncBanner(parts.join(' '));
      void refreshCount();
    }
  }, [organisationId, eventId, refreshCount, hasEnded, userId]);

  const upload = useRef({
    active: false,
    again: false,
    stopped: false,
    delay: RETRY_MIN_MS,
    timer: 0,
  });
  /** Uploads the queue, one run at a time, and tries again later while check-ins remain. */
  const flushQueue = useCallback(async () => {
    const state = upload.current;
    if (state.active) {
      // Reconnected during a run: start another straight after it instead of overlapping.
      state.again = true;
      return;
    }
    if (state.stopped) return;
    state.active = true;
    state.again = false;
    window.clearTimeout(state.timer);
    let waiting = true;
    try {
      await withDoorUploadLock(uploadQueue);
      waiting = (await listQueuedScans(eventId)).length > 0;
    } catch {
      // Storage was busy; try again after the delay.
    } finally {
      state.active = false;
    }
    if (!waiting) state.delay = RETRY_MIN_MS;
    if (!waiting || state.stopped || endedRef.current || signedOutRef.current) return;
    // Reconnecting starts a new run, so there is nothing to schedule while offline.
    if (!navigator.onLine) return;
    if (state.again) {
      void flushQueue();
      return;
    }
    state.timer = window.setTimeout(() => void flushQueue(), state.delay);
    state.delay = Math.min(state.delay * 2, RETRY_MAX_MS);
  }, [eventId, uploadQueue]);

  useEffect(() => {
    let cancelled = false;
    const started = doorGeneration();
    const initial = async () => {
      if (userId) await ensureDoorUser(userId);
      const loaded = await loadOfflinePack(eventId, userId);
      if (cancelled || endedRef.current || signedOutRef.current) return;
      // Clearing another user's data at startup is expected; don't show anything from before it.
      if (started !== doorGeneration()) {
        setPack(null);
        return;
      }
      if (loaded && isDoorDataExpired(loaded)) {
        endEvent();
        void wipeExpiredDoorData().catch(() => undefined);
        return;
      }
      if (loaded && (!timingRef.current || !timingRef.current.timeZone)) {
        const stored = loaded as OfflinePackDto & DoorTiming;
        rememberTiming(
          timingRef.current
            ? { ...timingRef.current, ...(loaded.timeZone ? { timeZone: loaded.timeZone } : {}) }
            : {
                endsAt: loaded.endsAt,
                clockOffsetMs: stored.clockOffsetMs ?? 0,
                ...(loaded.timeZone ? { timeZone: loaded.timeZone } : {}),
              },
        );
      }
      setPack(loaded);
      const rows = await listQueuedScans(eventId);
      if (
        !cancelled &&
        !endedRef.current &&
        !signedOutRef.current &&
        started === doorGeneration()
      ) {
        setPendingSync(rows.length);
      }
    };
    void initial().catch(() => {
      if (!cancelled) setPack(null);
    });
    return () => {
      cancelled = true;
    };
  }, [eventId, endEvent, rememberTiming, userId]);

  useEffect(() => {
    // Going online uploads the queue once, through the effect that follows `online`.
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    void refreshCount();
    const id = window.setInterval(() => void refreshCount(), 10_000);
    return () => window.clearInterval(id);
  }, [refreshCount]);

  useEffect(() => {
    const state = upload.current;
    state.stopped = false;
    if (online) {
      state.delay = RETRY_MIN_MS;
      void flushQueue();
    }
    return () => {
      state.stopped = true;
      window.clearTimeout(state.timer);
    };
  }, [online, flushQueue]);

  useEffect(() => {
    if (result && result.result !== 'admit') nextGuestRef.current?.focus();
  }, [result]);

  async function onScan(event: FormEvent) {
    event.preventDefault();
    if (hasEnded()) return;
    setError(null);
    setBusy(true);
    const trimmed = token.trim();
    const started = doorGeneration();
    const stopped = () => hasEnded() || started !== doorGeneration();
    try {
      if (!navigator.onLine) {
        const localPack = pack ?? (await loadOfflinePack(eventId, userId));
        if (stopped()) return;
        if (!localPack) {
          setError('No offline pack on this phone. Connect to Wi‑Fi and download again.');
          return;
        }
        if (isDoorDataExpired(localPack)) {
          endEvent();
          void wipeExpiredDoorData().catch(() => undefined);
          return;
        }
        const body = await verifyOfflineScan(localPack, trimmed, doorName);
        if (stopped()) return;
        if (body.result === 'admit') {
          const clientCheckInId = crypto.randomUUID();
          const nextPack: OfflinePackDto = {
            ...localPack,
            checkIns: [
              ...localPack.checkIns,
              { ticketId: body.ticketId, doorName, scannedAt: body.scannedAt },
            ],
          };
          const saved = await recordOfflineScan(nextPack, {
            id: clientCheckInId,
            organisationId,
            eventId,
            token: trimmed,
            doorName,
            clientCheckInId,
            queuedAt: new Date().toISOString(),
          });
          if (stopped()) return;
          const stored = await loadOfflinePack(eventId, userId);
          const queued = await listQueuedScans(eventId);
          if (stopped()) return;
          if (!saved) {
            setPack(stored);
            const duplicate = stored ? await verifyOfflineScan(stored, trimmed, doorName) : null;
            if (stopped()) return;
            if (
              duplicate?.result === 'already_in' ||
              (duplicate?.result === 'invalid' && duplicate.reason === 'revoked')
            ) {
              applyResult(duplicate);
              return;
            }
            if (!stored) setPack(null);
            setError(
              stored
                ? 'This ticket could not be checked in. Download the offline pack again.'
                : 'No offline pack on this phone. Connect to Wi‑Fi and download again.',
            );
            return;
          }
          setPack(stored);
          setPendingSync(queued.length);
        }
        applyResult(body);
        return;
      }

      const scanRequest = await beginDoorRequest(false).catch(() => null);
      if (stopped()) return;
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            token: trimmed,
            doorName,
            ownerUserId: userId,
          }),
        },
      );
      if (stopped()) return;
      if (!response.ok) {
        await handleDoorAccessFailure(response, organisationId, scanRequest, eventId).catch(
          () => undefined,
        );
        if (stopped()) return;
        setError(`Scan failed (${response.status}). Check you are still signed in.`);
        return;
      }
      const body = (await response.json()) as CheckInScanDto;
      if (stopped()) return;
      applyResult(body);
    } catch {
      if (!stopped()) {
        setError('Could not reach the API. Check you are online, then try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (cleared) return <DoorClearedScreen reason={cleared} userId={userId} online={online} />;

  if (ended) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <div>
            <h1 ref={endedHeadingRef} tabIndex={-1}>
              This event has ended
            </h1>
          </div>
        </header>
        <main className={styles.main}>
          <DoorDeletionStatus
            eventId={eventId}
            organisationId={organisationId}
            timing={pendingTimingRef.current ?? timing}
            pendingTiming={pendingTiming}
            onExtended={() => {
              const started = doorGeneration();
              void Promise.all([loadOfflinePack(eventId, userId), listQueuedScans(eventId)])
                .then(([stored, queued]) => {
                  if (
                    !stored ||
                    started !== doorGeneration() ||
                    signedOutRef.current ||
                    isDoorDataExpired(stored)
                  ) {
                    return;
                  }
                  pendingTimingRef.current = null;
                  setPendingTiming(false);
                  endedRef.current = false;
                  setEnded(false);
                  rememberTiming({
                    endsAt: stored.endsAt,
                    clockOffsetMs: (stored as OfflinePackDto & DoorTiming).clockOffsetMs ?? 0,
                    ...(stored.timeZone ? { timeZone: stored.timeZone } : {}),
                  });
                  setPack(stored);
                  setPendingSync(queued.length);
                  // Confirm the end time with the server instead of waiting for the next poll.
                  void refreshCount();
                })
                .catch(() => undefined);
            }}
          />
          <DoorSyncNotices userId={userId} />
          <a
            href="/door"
            className={styles.primary}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              textDecoration: 'none',
            }}
          >
            Change event or door
          </a>
          {!online ? (
            <p className={styles.hint}>Connect to Wi‑Fi or mobile data to choose another event.</p>
          ) : null}
        </main>
      </div>
    );
  }

  if (result) {
    return (
      <div className={`${scanStyles.result} ${scanStyles[result.result]}`} role="alert">
        <span className={scanStyles.resultIcon} aria-hidden="true">
          {resultIcon(result)}
        </span>
        <h2>{resultTitle(result)}</h2>
        {result.result === 'admit' ? (
          <>
            <p className={scanStyles.resultName}>{result.holderName}</p>
            <p>{result.ticketTypeName}</p>
          </>
        ) : null}
        {result.result === 'already_in' ? (
          <>
            <p className={scanStyles.resultName}>{result.holderName}</p>
            <p>
              Scanned at{' '}
              {new Date(result.previousScannedAt).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}{' '}
              at {result.previousDoorName}. Check ID before letting them in.
            </p>
          </>
        ) : null}
        {result.result === 'invalid' ? <p>{invalidReasonDetail(result.reason)}</p> : null}
        {result.result !== 'admit' ? (
          <button
            ref={nextGuestRef}
            type="button"
            className={styles.primary}
            autoFocus
            onClick={() => {
              setResult(null);
              setToken('');
            }}
          >
            Scan next guest
          </button>
        ) : null}
      </div>
    );
  }

  const countLabel =
    count !== null ? `${count.checkedIn} of ${count.issued} checked in` : 'Checking count…';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>Door scanner</h1>
          <p className={styles.org} aria-live="polite">
            {countLabel}
          </p>
        </div>
        <span
          className={scanStyles.badge}
          data-offline={online ? 'false' : 'true'}
          title={pendingSync > 0 ? `${pendingSync} to sync` : undefined}
        >
          <span className={scanStyles.dot} aria-hidden="true" />
          {online ? 'Online' : 'Offline'}
          {pendingSync > 0 ? ` · ${pendingSync} to sync` : ''}
        </span>
      </header>
      <main className={styles.main}>
        <DoorSyncNotices userId={userId} />
        <DoorEndingWarning timing={timing} pending={pendingSync} />
        {syncBanner ? (
          <p className={scanStyles.syncBanner} role="status">
            {syncBanner}
            <button type="button" className={styles.signOut} onClick={() => setSyncBanner(null)}>
              Dismiss
            </button>
          </p>
        ) : null}
        <p className={styles.hint}>
          {eventName} · {doorName}. Point at the ticket&apos;s QR code. Until the camera lands,
          paste a ticket token to test check-in.
        </p>
        {nameSearch ? (
          <NameSearch
            userId={userId}
            organisationId={organisationId}
            eventId={eventId}
            doorName={doorName}
            online={online}
            pack={pack}
            onPackChange={(next) => {
              if (!hasEnded()) setPack(next);
            }}
            onPendingSync={() => {
              if (endedRef.current || signedOutRef.current) return;
              const started = doorGeneration();
              void listQueuedScans(eventId)
                .then((rows) => {
                  if (!endedRef.current && !signedOutRef.current && started === doorGeneration()) {
                    setPendingSync(rows.length);
                  }
                })
                .catch(() => undefined);
            }}
            onResult={applyResult}
            onClose={() => setNameSearch(false)}
          />
        ) : (
          <form className={scanStyles.panel} onSubmit={(e) => void onScan(e)}>
            <label htmlFor="token">Ticket token</label>
            <textarea
              id="token"
              name="token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
              spellCheck={false}
              placeholder="Paste the QR token from a ticket"
            />
            {error ? (
              <p className={styles.hint} role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className={styles.primary} disabled={busy}>
              {busy ? 'Checking…' : 'Check in'}
            </button>
            <button type="button" className={styles.signOut} onClick={() => setNameSearch(true)}>
              Find guest by name
            </button>
          </form>
        )}
        <a href="/door" className={styles.signOut}>
          Change event or door
        </a>
      </main>
    </div>
  );
}
