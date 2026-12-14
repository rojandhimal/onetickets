'use client';

import { DOOR_NAME_PRESETS, type DoorEventDto } from '@onetickets/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { signOut } from '@/lib/auth-client';
import { clearDoorPick, fetchDoorEvents, saveDoorPick, scanHref } from '@/lib/door';
import { eventEyebrow } from '@/lib/zoned-time';
import styles from './door.module.css';

type Step = 'pick' | 'ready';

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
  }

  async function onSignOut() {
    setSigningOut(true);
    clearDoorPick();
    const ok = await signOut();
    if (ok) router.replace('/signin');
    else setSigningOut(false);
  }

  if (step === 'ready' && selected) {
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
          <p className={styles.hint}>
            Do this on Wi-Fi before doors. Offline download lands in S3-3.
          </p>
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
