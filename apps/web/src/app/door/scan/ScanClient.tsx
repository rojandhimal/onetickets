'use client';

import type { CheckInCountDto, CheckInScanDto, OfflinePackDto } from '@onetickets/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  enqueueScan,
  listQueuedScans,
  loadOfflinePack,
  removeQueuedScan,
  saveOfflinePack,
} from '@/lib/offline-pack';
import { verifyOfflineScan } from '@/lib/offline-verify';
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

export function ScanClient({
  organisationId,
  eventId,
  doorName,
  eventName,
}: {
  organisationId: string;
  eventId: string;
  doorName: string;
  eventName: string;
}) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckInScanDto | null>(null);
  const [count, setCount] = useState<CheckInCountDto | null>(null);
  const [nameSearch, setNameSearch] = useState(false);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [pack, setPack] = useState<OfflinePackDto | null>(null);
  const [pendingSync, setPendingSync] = useState(0);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);
  const nextGuestRef = useRef<HTMLButtonElement>(null);

  const refreshCount = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
        { cache: 'no-store' },
      );
      if (!response.ok) return;
      setCount((await response.json()) as CheckInCountDto);
    } catch {
      // keep last
    }
  }, [organisationId, eventId]);

  function applyResult(body: CheckInScanDto) {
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

  const flushQueue = useCallback(async () => {
    const queued = await listQueuedScans(eventId);
    setPendingSync(queued.length);
    if (queued.length === 0 || !navigator.onLine) return;
    let synced = 0;
    let conflict = 0;
    const conflictDoors = new Set<string>();
    for (const item of queued) {
      try {
        const response =
          item.kind === 'name_search'
            ? await fetch(
                `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/by-name`,
                {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    ticketId: item.ticketId,
                    doorName: item.doorName,
                    clientCheckInId: item.clientCheckInId,
                  }),
                },
              )
            : await fetch(
                `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
                {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    token: item.token,
                    doorName: item.doorName,
                    clientCheckInId: item.clientCheckInId,
                  }),
                },
              );
        if (!response.ok) continue;
        const body = (await response.json()) as CheckInScanDto;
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
    setPendingSync(remaining.length);
    if (synced > 0) {
      const parts = [`Synced ${synced} scan${synced === 1 ? '' : 's'}.`];
      if (conflict > 0) {
        const doorLabel =
          conflictDoors.size === 1 ? [...conflictDoors][0]! : 'another door';
        parts.push(
          `${conflict} ticket${conflict === 1 ? ' was' : 's were'} also admitted at ${doorLabel} while offline; flagged for the organiser.`,
        );
      }
      setSyncBanner(parts.join(' '));
      void refreshCount();
    }
  }, [organisationId, eventId, refreshCount]);

  useEffect(() => {
    void loadOfflinePack(eventId).then(setPack);
    void listQueuedScans(eventId).then((rows) => setPendingSync(rows.length));
  }, [eventId]);

  useEffect(() => {
    const on = () => {
      setOnline(true);
      void flushQueue();
    };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [flushQueue]);

  useEffect(() => {
    void refreshCount();
    const id = window.setInterval(() => void refreshCount(), 10_000);
    return () => window.clearInterval(id);
  }, [refreshCount]);

  useEffect(() => {
    if (online) void flushQueue();
  }, [online, flushQueue]);

  useEffect(() => {
    if (result && result.result !== 'admit') nextGuestRef.current?.focus();
  }, [result]);

  async function onScan(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const trimmed = token.trim();
    try {
      if (!navigator.onLine) {
        const localPack = pack ?? (await loadOfflinePack(eventId));
        if (!localPack) {
          setError('No offline pack on this phone. Connect to Wi‑Fi and download again.');
          return;
        }
        const body = await verifyOfflineScan(localPack, trimmed, doorName);
        if (body.result === 'admit') {
          const clientCheckInId = crypto.randomUUID();
          const nextPack: OfflinePackDto = {
            ...localPack,
            checkIns: [
              ...localPack.checkIns,
              { ticketId: body.ticketId, doorName, scannedAt: body.scannedAt },
            ],
          };
          await saveOfflinePack(nextPack);
          setPack(nextPack);
          await enqueueScan({
            id: clientCheckInId,
            organisationId,
            eventId,
            token: trimmed,
            doorName,
            clientCheckInId,
            queuedAt: new Date().toISOString(),
          });
          setPendingSync((n) => n + 1);
        }
        applyResult(body);
        return;
      }

      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token: trimmed, doorName }),
        },
      );
      if (!response.ok) {
        setError(`Scan failed (${response.status}). Check you are still signed in.`);
        return;
      }
      applyResult((await response.json()) as CheckInScanDto);
    } catch {
      setError('Could not reach the API. Check you are online, then try again.');
    } finally {
      setBusy(false);
    }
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
            organisationId={organisationId}
            eventId={eventId}
            doorName={doorName}
            online={online}
            pack={pack}
            onPackChange={setPack}
            onPendingSync={() => setPendingSync((n) => n + 1)}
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
