'use client';

import { DOOR_NAME_PRESETS, type DoorEventDto, type OfflinePackDto } from '@onetickets/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { signOut } from '@/lib/auth-client';
import { clearDoorPick, fetchDoorEvents, saveDoorPick, scanHref } from '@/lib/door';
import {
  clearOfflinePacks,
  DoorEventEndedError,
  doorTimeRemaining,
  fetchOfflinePack,
  listQueuedScans,
  subscribeDoorChanges,
  wipeExpiredDoorData,
} from '@/lib/offline-pack';
import { eventEyebrow } from '@/lib/zoned-time';
import { DoorDeletionStatus, DoorEndingWarning, DoorSyncNotices } from './DoorNotices';
import styles from './door.module.css';

type Step = 'pick' | 'ready';

type PackProgress = {
  guests: boolean;
  key: boolean;
  revoked: boolean;
  checkIns: boolean;
  error: string | null;
};

export function DoorClient({
  organisationId,
  organisationName,
}: {
  organisationId: string;
  organisationName: string;
}) {
  const router = useRouter();
  const [events, setEvents] = useState<DoorEventDto[] | null>(null);
  const [eventId, setEventId] = useState('');
  const [doorPreset, setDoorPreset] = useState<string>(DOOR_NAME_PRESETS[0]);
  const [otherDoor, setOtherDoor] = useState('');
  const [step, setStep] = useState<Step>('pick');
  const [signingOut, setSigningOut] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [pack, setPack] = useState<PackProgress | null>(null);
  const [downloadedPack, setDownloadedPack] = useState<OfflinePackDto | null>(null);
  const [endedEventId, setEndedEventId] = useState<string | null>(null);
  const [pendingSync, setPendingSync] = useState(0);
  const endedHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (step === 'ready' && endedEventId && endedEventId === eventId) {
      endedHeadingRef.current?.focus();
    }
  }, [step, endedEventId, eventId]);

  useEffect(() => {
    if (step !== 'ready' || !eventId) return;
    let cancelled = false;
    const refresh = () => {
      void listQueuedScans(eventId).then(
        (rows) => {
          if (!cancelled) setPendingSync(rows.length);
        },
        () => undefined,
      );
    };
    refresh();
    const unsubscribe = subscribeDoorChanges(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [step, eventId]);

  useEffect(() => {
    void fetchDoorEvents(organisationId).then((items) => setEvents(items ?? []));
  }, [organisationId]);

  const doorName = doorPreset === 'Other…' ? otherDoor.trim() : doorPreset;
  const selected = events?.find((e) => e.id === eventId) ?? null;
  const canContinue = Boolean(selected && doorName.length > 0 && doorName.length <= 64);

  function applyDownloadedPack(
    downloaded: Awaited<ReturnType<typeof fetchOfflinePack>>,
  ): PackProgress {
    if (!downloaded) {
      return {
        guests: false,
        key: false,
        revoked: false,
        checkIns: false,
        error: 'Download failed. Check Wi‑Fi and try again.',
      };
    }
    const hasKey = downloaded.keys.length > 0;
    return {
      guests: true,
      key: hasKey,
      revoked: true,
      checkIns: true,
      // S3-7: Start scanning waits for all four checklist items (handoff-s3).
      error: hasKey
        ? null
        : 'Signing key missing from this pack. Start scanning stays locked until a key downloads.',
    };
  }

  useEffect(() => {
    if (!downloadedPack) return;
    const end = () => {
      setEndedEventId(downloadedPack.eventId);
      setDownloadedPack(null);
      setPack(null);
    };
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = doorTimeRemaining(downloadedPack);
      if (remaining <= 0) end();
      else timer = window.setTimeout(check, Math.min(remaining, 60_000));
    };
    check();
    const unsubscribe = subscribeDoorChanges((change) => {
      const wipe = change.wipes.find((row) => row.eventId === downloadedPack.eventId);
      if (wipe?.reason === 'ended') end();
      else if (wipe || change.cleared) {
        setDownloadedPack(null);
        setPack(null);
      }
    });
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      document.removeEventListener('visibilitychange', check);
    };
  }, [downloadedPack]);

  function downloadPackFor(eventId: string) {
    setDownloading(true);
    void fetchOfflinePack(organisationId, eventId)
      .then((downloaded) => {
        setDownloadedPack(downloaded);
        setPack(applyDownloadedPack(downloaded));
      })
      .catch((error: unknown) => {
        setDownloadedPack(null);
        if (error instanceof DoorEventEndedError) {
          setEndedEventId(eventId);
          setPack(null);
        } else {
          setPack(applyDownloadedPack(null));
        }
      })
      .finally(() => setDownloading(false));
  }

  function onContinue() {
    if (!selected || !canContinue) return;
    const pick = {
      organisationId,
      organisationName,
      eventId: selected.id,
      eventName: selected.name,
      doorName,
      savedAt: new Date().toISOString(),
    };
    saveDoorPick(pick);
    setStep('ready');
    setPack(null);
    setDownloadedPack(null);
    setEndedEventId(null);
    downloadPackFor(selected.id);
  }

  async function onSignOut() {
    setSigningOut(true);
    clearDoorPick();
    await clearOfflinePacks();
    const ok = await signOut();
    if (ok) router.replace('/signin');
    else setSigningOut(false);
  }

  // Handoff S3-3 / S3-7: CTA only when all four pack items (including signing key) are done.
  const packReady = Boolean(
    pack && pack.guests && pack.key && pack.revoked && pack.checkIns && !downloading,
  );

  if (step === 'ready' && selected) {
    const ended = endedEventId === selected.id;
    const progress = pack
      ? [pack.guests, pack.key, pack.revoked, pack.checkIns].filter(Boolean).length
      : 0;
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <div>
            {ended ? (
              <h1 ref={endedHeadingRef} tabIndex={-1}>
                This event has ended
              </h1>
            ) : (
              <h1>Ready to scan</h1>
            )}
            <p className={styles.org}>{organisationName}</p>
          </div>
          <button
            type="button"
            className={styles.signOut}
            onClick={() => void onSignOut()}
            disabled={signingOut}
          >
            Sign out
          </button>
        </header>
        <main className={styles.main}>
          <div className={styles.readyCard}>
            <strong>{selected.name}</strong>
            <span className={styles.hint}>
              {eventEyebrow(selected.startsAt, selected.timeZone)}
              {selected.venueLabel ? ` · ${selected.venueLabel}` : ''}
            </span>
            <span className={styles.hint}>Door: {doorName}</span>
          </div>
          {ended ? <DoorDeletionStatus /> : null}
          <DoorSyncNotices />
          {ended ? (
            <button type="button" className={styles.primary} onClick={() => setStep('pick')}>
              Change event or door
            </button>
          ) : (
            <>
              <p className={styles.hint}>Do this on Wi‑Fi before doors.</p>
              <p className={styles.hint}>
                This phone deletes this event&apos;s offline data when the event ends. Connect to
                Wi‑Fi before then to sync any offline check-ins.
              </p>
              <DoorEndingWarning
                timing={downloadedPack}
                pending={pendingSync}
                timeZone={selected.timeZone}
              />
              <div
                className={styles.progress}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={4}
                aria-valuenow={progress}
                aria-label="Offline pack download"
              >
                <span style={{ width: `${(progress / 4) * 100}%` }} />
              </div>
              <ul className={styles.checklist}>
                <li data-done={pack?.guests ? 'true' : 'false'}>Tickets and guest names</li>
                <li data-done={pack?.key ? 'true' : 'false'}>Signing key</li>
                <li data-done={pack?.revoked ? 'true' : 'false'}>Refunded and cancelled tickets</li>
                <li data-done={pack?.checkIns ? 'true' : 'false'}>Check-ins from other doors</li>
              </ul>
              {pack?.error ? (
                <p className={styles.hint} role="status">
                  {pack.error}
                </p>
              ) : null}
              {downloading ? <p className={styles.hint}>Downloading…</p> : null}
              {endedEventId === selected.id ? null : packReady ? (
                <a
                  className={styles.primary}
                  href={scanHref({ organisationId, eventId: selected.id, doorName })}
                  onClick={(event) => {
                    if (downloadedPack && doorTimeRemaining(downloadedPack) <= 0) {
                      event.preventDefault();
                      setEndedEventId(selected.id);
                      setDownloadedPack(null);
                      setPack(null);
                      void wipeExpiredDoorData().catch(() => undefined);
                    }
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textDecoration: 'none',
                  }}
                >
                  Start scanning
                </a>
              ) : (
                <button
                  type="button"
                  className={styles.primary}
                  disabled={downloading}
                  onClick={() => {
                    if (!selected) return;
                    downloadPackFor(selected.id);
                  }}
                >
                  {downloading ? 'Downloading…' : 'Retry download'}
                </button>
              )}
              <button type="button" className={styles.signOut} onClick={() => setStep('pick')}>
                Change event or door
              </button>
            </>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>Door check-in</h1>
          <p className={styles.org}>{organisationName}</p>
        </div>
        <button
          type="button"
          className={styles.signOut}
          onClick={() => void onSignOut()}
          disabled={signingOut}
        >
          Sign out
        </button>
      </header>
      <main className={styles.main}>
        <DoorSyncNotices />
        <h2 className={styles.title}>Pick tonight&apos;s event</h2>
        <p className={styles.hint}>
          Only today&apos;s and upcoming published events for {organisationName}.
        </p>

        {events === null ? (
          <p className={styles.hint}>Loading events…</p>
        ) : events.length === 0 ? (
          <p className={styles.empty}>
            No upcoming published events yet. Ask an owner to publish one.
          </p>
        ) : (
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>Event</legend>
            {events.map((event) => (
              <label
                key={event.id}
                className={styles.radioCard}
                data-selected={eventId === event.id ? 'true' : 'false'}
              >
                <input
                  type="radio"
                  name="event"
                  value={event.id}
                  checked={eventId === event.id}
                  onChange={() => setEventId(event.id)}
                />
                <span>
                  <span className={styles.cardTitle}>{event.name}</span>
                  <span className={styles.cardMeta}>
                    {eventEyebrow(event.startsAt, event.timeZone)}
                    {event.venueLabel ? ` · ${event.venueLabel}` : ''}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}

        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Door name</legend>
          <div className={styles.chips}>
            {[...DOOR_NAME_PRESETS, 'Other…'].map((label) => (
              <button
                key={label}
                type="button"
                className={styles.chip}
                aria-pressed={doorPreset === label}
                onClick={() => setDoorPreset(label)}
              >
                {label}
              </button>
            ))}
          </div>
          {doorPreset === 'Other…' && (
            <div className={styles.field}>
              <label htmlFor="other-door">Door name</label>
              <input
                id="other-door"
                value={otherDoor}
                onChange={(e) => setOtherDoor(e.target.value)}
                maxLength={64}
                autoComplete="off"
              />
            </div>
          )}
        </fieldset>

        <button
          type="button"
          className={styles.primary}
          disabled={!canContinue}
          onClick={onContinue}
        >
          Continue
        </button>
      </main>
    </div>
  );
}
