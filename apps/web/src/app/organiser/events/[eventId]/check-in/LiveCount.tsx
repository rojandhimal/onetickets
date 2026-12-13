'use client';

import type { CheckInCountDto } from '@onetickets/shared';
import { useCallback, useEffect, useState } from 'react';
import styles from './check-in.module.css';

function formatLastAt(iso: string | null): string {
  if (!iso) return 'No check-ins yet';
  return `Last at ${new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

export function LiveCount({
  organisationId,
  eventId,
}: {
  organisationId: string;
  eventId: string;
}) {
  const [count, setCount] = useState<CheckInCountDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
        { cache: 'no-store' },
      );
      if (!response.ok) {
        setError('Could not load the live count.');
        return;
      }
      setCount((await response.json()) as CheckInCountDto);
      setError(null);
    } catch {
      setError('Could not reach the API for the live count.');
    }
  }, [organisationId, eventId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const checkedIn = count?.checkedIn ?? 0;
  const issued = count?.issued ?? 0;
  const percent = issued > 0 ? Math.min(100, Math.round((checkedIn / issued) * 100)) : 0;

  return (
    <section className={styles.live} aria-labelledby="live-count">
      <h2 id="live-count">Tonight so far</h2>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      <p className={styles.bigCount} aria-live="polite">
        {count ? (
          <>
            <strong>
              {checkedIn} of {issued}
            </strong>{' '}
            checked in
          </>
        ) : (
          'Loading count…'
        )}
      </p>
      <div
        className={styles.progress}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={issued || 1}
        aria-valuenow={checkedIn}
        aria-label="Guests checked in"
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <p className={styles.lastAt}>{count ? formatLastAt(count.lastAt) : '\u00a0'}</p>

      <h3 className={styles.doorsHeading}>Doors</h3>
      {count && count.doors.length === 0 ? (
        <p className={styles.muted}>No doors have scanned yet.</p>
      ) : (
        <ul className={styles.doors}>
          {(count?.doors ?? []).map((door) => (
            <li key={door.doorName}>
              <div className={styles.doorRow}>
                <span
                  className={styles.presence}
                  data-presence={door.presence}
                  title={door.presence === 'active' ? 'Active in the last two minutes' : 'Idle'}
                >
                  <span className={styles.presenceDot} aria-hidden="true" />
                  <span className={styles.srOnly}>
                    {door.presence === 'active' ? 'Active' : 'Idle'}
                  </span>
                </span>
                <div>
                  <strong>{door.doorName}</strong>
                  <p className={styles.muted}>
                    {door.admitted} admitted
                    {door.staffEmails.length > 0 ? ` · ${door.staffEmails.join(', ')}` : ''}
                    {door.pendingSync > 0 ? ` · ${door.pendingSync} to sync` : ''}
                  </p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {count && count.conflicts.length > 0 ? (
        <div className={styles.conflict} role="status">
          <h3>
            {count.conflicts.length} ticket{count.conflicts.length === 1 ? '' : 's'} let in twice
          </h3>
          <ul>
            {count.conflicts.map((conflict) => (
              <li key={conflict.ticketId}>
                <strong>{conflict.holderName}</strong> · {conflict.ticketRef}
                <p className={styles.muted}>
                  {conflict.doors
                    .map(
                      (d) =>
                        `${d.doorName} at ${new Date(d.scannedAt).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}`,
                    )
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
