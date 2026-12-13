'use client';

import type { CheckInCountDto, CheckInScanDto } from '@onetickets/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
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
  const nextGuestRef = useRef<HTMLButtonElement>(null);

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

  useEffect(() => {
    void refreshCount();
    const id = window.setInterval(() => void refreshCount(), 10_000);
    return () => window.clearInterval(id);
  }, [refreshCount]);

  useEffect(() => {
    if (result && result.result !== 'admit') nextGuestRef.current?.focus();
  }, [result]);

  async function onScan(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token: token.trim(), doorName }),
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
        <span className={scanStyles.badge}>
          <span className={scanStyles.dot} aria-hidden="true" />
          Online
        </span>
      </header>
      <main className={styles.main}>
        <p className={styles.hint}>
          {eventName} · {doorName}. Point at the ticket&apos;s QR code. Until the camera lands,
          paste a ticket token to test online check-in.
        </p>
        {nameSearch ? (
          <NameSearch
            organisationId={organisationId}
            eventId={eventId}
            doorName={doorName}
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
