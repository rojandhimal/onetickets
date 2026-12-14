'use client';

import type { CheckInGuestDto, CheckInScanDto } from '@onetickets/shared';
import { useEffect, useState } from 'react';
import styles from '../door.module.css';
import scanStyles from './scan.module.css';

export function NameSearch({
  organisationId,
  eventId,
  doorName,
  onResult,
  onClose,
}: {
  organisationId: string;
  eventId: string;
  doorName: string;
  onResult: (result: CheckInScanDto) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<CheckInGuestDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setItems([]);
      return;
    }
    const handle = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(
            `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/guests?q=${encodeURIComponent(query.trim())}`,
            { cache: 'no-store' },
          );
          if (!response.ok) {
            setError('Search failed. Try again.');
            return;
          }
          const body = (await response.json()) as { items: CheckInGuestDto[] };
          setItems(body.items);
          setError(null);
        } catch {
          setError('Could not reach the API.');
        }
      })();
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query, organisationId, eventId]);

  async function checkIn(guest: CheckInGuestDto) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/by-name`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ticketId: guest.ticketId, doorName }),
        },
      );
      if (!response.ok) {
        setError(`Check-in failed (${response.status}).`);
        return;
      }
      onResult((await response.json()) as CheckInScanDto);
    } catch {
      setError('Could not reach the API.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={scanStyles.panel}>
      <div className={scanStyles.searchHeader}>
        <h2 className={scanStyles.searchTitle}>Find guest by name</h2>
        <button type="button" className={styles.signOut} onClick={onClose}>
          Close
        </button>
      </div>
      <label htmlFor="guest-search">Name or stub code</label>
      <input
        id="guest-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        placeholder="At least 2 characters"
      />
      {error ? (
        <p className={styles.hint} role="alert">
          {error}
        </p>
      ) : null}
      <ul className={scanStyles.guestList}>
        {items.map((guest) => (
          <li key={guest.ticketId} className={scanStyles.guestRow}>
            <div>
              <strong>{guest.holderName}</strong>
              <p className={styles.hint}>
                {guest.ticketTypeName} · {guest.maskedEmail}
              </p>
            </div>
            {guest.checkedInAt ? (
              <span className={scanStyles.inBadge}>
                In ·{' '}
                {new Date(guest.checkedInAt).toLocaleTimeString([], {
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </span>
            ) : (
              <button
                type="button"
                className={styles.primary}
                disabled={busy}
                onClick={() => void checkIn(guest)}
              >
                Check in
              </button>
            )}
          </li>
        ))}
      </ul>
      {query.trim().length >= 2 && items.length === 0 && !error ? (
        <p className={styles.hint}>No matching guests.</p>
      ) : null}
    </div>
  );
}
