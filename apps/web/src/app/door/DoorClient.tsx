'use client';

import { DOOR_NAME_PRESETS, type DoorEventDto } from '@onetickets/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { signOut } from '@/lib/auth-client';
import { clearDoorPick, fetchDoorEvents, saveDoorPick, scanHref } from '@/lib/door';
import { clearOfflinePacks, fetchOfflinePack } from '@/lib/offline-pack';
import { eventEyebrow } from '@/lib/zoned-time';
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

  useEffect(() => {
    void fetchDoorEvents(organisationId).then((items) => setEvents(items ?? []));
  }, [organisationId]);

  const doorName = doorPreset === 'Other…' ? otherDoor.trim() : doorPreset;
  const selected = events?.find((e) => e.id === eventId) ?? null;
  const canContinue = Boolean(selected && doorName.length > 0 && doorName.length <= 64);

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
    setDownloading(true);
    void fetchOfflinePack(organisationId, selected.id)
      .then((downloaded) => {
        if (!downloaded) {
          setPack({
            guests: false,
            key: false,
            revoked: false,
            checkIns: false,
            error: 'Download failed. Check Wi‑Fi and try again.',
          });
          return;
        }
        setPack({
          guests: true,
          key: downloaded.keys.length > 0,
          revoked: true,
          checkIns: true,
          error:
            downloaded.keys.length === 0
              ? 'Online only until a signing key is available — offline QR verify needs the key.'
              : null,
        });
      })
      .finally(() => setDownloading(false));
  }

  async function onSignOut() {
    setSigningOut(true);
    clearDoorPick();
    await clearOfflinePacks();
    const ok = await signOut();
    if (ok) router.replace('/signin');
    else setSigningOut(false);
  }

  const packReady = Boolean(pack && pack.guests && pack.revoked && pack.checkIns && !downloading);

  if (step === 'ready' && selected) {
    const progress = pack
      ? [pack.guests, pack.key, pack.revoked, pack.checkIns].filter(Boolean).length
      : 0;
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <div>
            <h1>Ready to scan</h1>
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
          <p className={styles.hint}>Do this on Wi‑Fi before doors.</p>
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
          {packReady ? (
            <a
              className={styles.primary}
              href={scanHref({ organisationId, eventId: selected.id, doorName })}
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
                setDownloading(true);
                void fetchOfflinePack(organisationId, selected.id)
                  .then((downloaded) => {
                    if (!downloaded) {
                      setPack({
                        guests: false,
                        key: false,
                        revoked: false,
                        checkIns: false,
                        error: 'Download failed. Check Wi‑Fi and try again.',
                      });
                      return;
                    }
                    setPack({
                      guests: true,
                      key: downloaded.keys.length > 0,
                      revoked: true,
                      checkIns: true,
                      error:
                        downloaded.keys.length === 0
                          ? 'No signing key on this API yet — online scan still works.'
                          : null,
                    });
                  })
                  .finally(() => setDownloading(false));
              }}
            >
              {downloading ? 'Downloading…' : 'Retry download'}
            </button>
          )}
          <button type="button" className={styles.signOut} onClick={() => setStep('pick')}>
            Change event or door
          </button>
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
