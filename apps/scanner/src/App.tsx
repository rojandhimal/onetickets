import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CheckInCountDto, CheckInScanDto } from '@onetickets/shared';

const FEATURE_ON = import.meta.env.VITE_FEATURE_CHECK_IN === 'true';
const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001';

type Screen = 'ready' | 'result';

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
    if (kind === 'admit') {
      beep(880, now, 0.12, 'sine');
    } else if (kind === 'already_in') {
      beep(523.25, now, 0.1, 'triangle');
      beep(523.25, now + 0.16, 0.1, 'triangle');
    } else {
      beep(180, now, 0.28, 'sawtooth');
    }
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    // Sound is best-effort; vibration still runs.
  }
}

function vibrateFor(kind: CheckInScanDto['result']): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (kind === 'admit') {
    navigator.vibrate(80);
  } else if (kind === 'already_in') {
    navigator.vibrate([80, 80, 80]);
  } else {
    navigator.vibrate(400);
  }
}

function announceResult(result: CheckInScanDto): void {
  playTone(result.result);
  vibrateFor(result.result);
}

export function App() {
  if (!FEATURE_ON) {
    return (
      <main className="off">
        <div>
          <h1>OneTickets Scanner</h1>
          <p>Check-in is off. Set VITE_FEATURE_CHECK_IN=true when Sprint 3 work is enabled.</p>
        </div>
      </main>
    );
  }

  return <ScannerShell />;
}

function ScannerShell() {
  const [screen, setScreen] = useState<Screen>('ready');
  const [organisationId, setOrganisationId] = useState('');
  const [eventId, setEventId] = useState('');
  const [doorName, setDoorName] = useState('Main door');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckInScanDto | null>(null);
  const [count, setCount] = useState<CheckInCountDto | null>(null);
  const [countLoading, setCountLoading] = useState(false);
  const nextGuestRef = useRef<HTMLButtonElement>(null);

  const refreshCount = useCallback(async () => {
    if (!organisationId || !eventId) {
      setCount(null);
      setCountLoading(false);
      return;
    }
    setCountLoading(true);
    try {
      const response = await fetch(
        `${API_URL}/organisations/${organisationId}/events/${eventId}/check-ins`,
        { credentials: 'include', headers: { origin: window.location.origin } },
      );
      if (!response.ok) return;
      setCount((await response.json()) as CheckInCountDto);
    } catch {
      // Keep the last known count if the poll fails.
    } finally {
      setCountLoading(false);
    }
  }, [organisationId, eventId]);

  useEffect(() => {
    void refreshCount();
    const id = window.setInterval(() => void refreshCount(), 10_000);
    return () => window.clearInterval(id);
  }, [refreshCount]);

  useEffect(() => {
    if (screen === 'result' && result && result.result !== 'admit') {
      nextGuestRef.current?.focus();
    }
  }, [screen, result]);

  const countLabel =
    count !== null
      ? `${count.checkedIn} of ${count.issued} checked in`
      : countLoading
        ? 'Checking count…'
        : organisationId && eventId
          ? 'Count unavailable'
          : null;

  async function onScan(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch(
        `${API_URL}/organisations/${organisationId}/events/${eventId}/check-ins`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            origin: window.location.origin,
          },
          body: JSON.stringify({ token: token.trim(), doorName: doorName.trim() }),
        },
      );
      if (!response.ok) {
        setError(`Scan failed (${response.status}). Sign in as door staff and try again.`);
        return;
      }
      const body = (await response.json()) as CheckInScanDto;
      setResult(body);
      setScreen('result');
      announceResult(body);
      void refreshCount();
      if (body.result === 'admit') {
        window.setTimeout(() => {
          setScreen('ready');
          setToken('');
          setResult(null);
        }, 1500);
      }
    } catch {
      setError('Could not reach the API. Check you are online, then try again.');
    } finally {
      setBusy(false);
    }
  }

  if (screen === 'result' && result) {
    return (
      <div className="result" data-kind={result.result} role="alert">
        <span className="result-icon" aria-hidden="true">
          {resultIcon(result)}
        </span>
        <h2>{resultTitle(result)}</h2>
        {result.result === 'admit' ? (
          <>
            <p className="result-name">{result.holderName}</p>
            <p className="result-type">{result.ticketTypeName}</p>
          </>
        ) : null}
        {result.result === 'already_in' ? (
          <>
            <p className="result-name">{result.holderName}</p>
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
            autoFocus
            onClick={() => {
              setScreen('ready');
              setToken('');
              setResult(null);
            }}
          >
            Scan next guest
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>Door scanner</h1>
          {countLabel ? (
            <p className="hint count" style={{ margin: '4px 0 0' }} aria-live="polite">
              {countLabel}
            </p>
          ) : (
            <p className="hint count count-placeholder" aria-hidden="true">
              —
            </p>
          )}
        </div>
        <span className="badge" data-state="online">
          <span className="dot" aria-hidden="true" />
          Online
        </span>
      </header>
      <main className="main">
        <p className="hint">
          Point at the ticket&apos;s QR code. Until the camera lands, paste a ticket token to test
          online check-in (S3-2).
        </p>
        <form className="panel" onSubmit={onScan}>
          <label htmlFor="organisationId">Organisation id</label>
          <input
            id="organisationId"
            name="organisationId"
            value={organisationId}
            onChange={(e) => setOrganisationId(e.target.value)}
            required
            autoComplete="off"
          />
          <label htmlFor="eventId">Event id</label>
          <input
            id="eventId"
            name="eventId"
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            required
            autoComplete="off"
          />
          <label htmlFor="doorName">Door name</label>
          <input
            id="doorName"
            name="doorName"
            value={doorName}
            onChange={(e) => setDoorName(e.target.value)}
            required
            maxLength={64}
          />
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
            <p className="hint" role="alert">
              {error}
            </p>
          ) : null}
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Checking…' : 'Check in'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
