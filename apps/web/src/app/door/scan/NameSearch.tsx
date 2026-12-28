'use client';

import type { CheckInGuestDto, CheckInScanDto, OfflinePackDto } from '@onetickets/shared';
import { useEffect, useState } from 'react';
import {
  beginDoorRequest,
  checkInGuestOffline,
  doorGeneration,
  handleDoorAccessFailure,
  isDoorDataExpired,
  loadOfflinePack,
  recordOfflineScan,
  searchGuestsInPack,
  wipeExpiredDoorData,
} from '@/lib/offline-pack';
import styles from '../door.module.css';
import scanStyles from './scan.module.css';

export function NameSearch({
  userId,
  organisationId,
  eventId,
  doorName,
  online,
  pack,
  onPackChange,
  onPendingSync,
  onResult,
  onClose,
}: {
  userId: string;
  organisationId: string;
  eventId: string;
  doorName: string;
  online: boolean;
  pack: OfflinePackDto | null;
  onPackChange: (pack: OfflinePackDto) => void;
  onPendingSync: () => void;
  onResult: (result: CheckInScanDto) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<CheckInGuestDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setItems([]);
      return;
    }

    if (!online) {
      if (!pack || isDoorDataExpired(pack)) {
        setItems([]);
        setError('No offline pack on this phone. Connect to Wi‑Fi and download again.');
        if (pack) void wipeExpiredDoorData().catch(() => undefined);
        return;
      }
      setItems(searchGuestsInPack(pack, q));
      setError(null);
      return;
    }

    const started = doorGeneration();
    const handle = window.setTimeout(() => {
      void (async () => {
        try {
          const request = await beginDoorRequest(false).catch(() => null);
          if (started !== doorGeneration()) return;
          const response = await fetch(
            `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/guests?q=${encodeURIComponent(q)}`,
            { cache: 'no-store' },
          );
          if (started !== doorGeneration()) return;
          if (!response.ok) {
            await handleDoorAccessFailure(response, organisationId, request, eventId).catch(
              () => undefined,
            );
            if (started !== doorGeneration()) return;
            setError('Search failed. Try again.');
            return;
          }
          const body = (await response.json()) as { items: CheckInGuestDto[] };
          if (started !== doorGeneration()) return;
          setItems(body.items);
          setError(null);
        } catch {
          if (started !== doorGeneration()) return;
          if (pack && !isDoorDataExpired(pack)) {
            setItems(searchGuestsInPack(pack, q));
            setError(null);
            return;
          }
          setError('Could not reach the API.');
        }
      })();
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query, organisationId, eventId, online, pack]);

  async function checkIn(guest: CheckInGuestDto) {
    setBusy(true);
    setError(null);
    const started = doorGeneration();
    try {
      if (!online) {
        const localPack = pack;
        if (!localPack || isDoorDataExpired(localPack)) {
          if (localPack) await wipeExpiredDoorData();
          setItems([]);
          setError('No offline pack on this phone. Connect to Wi‑Fi and download again.');
          return;
        }
        const body = checkInGuestOffline(localPack, guest.ticketId, doorName);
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
            kind: 'name_search',
            organisationId,
            eventId,
            ticketId: guest.ticketId,
            doorName,
            clientCheckInId,
            queuedAt: new Date().toISOString(),
          });
          if (started !== doorGeneration()) return;
          const stored = await loadOfflinePack(eventId, userId);
          if (started !== doorGeneration()) return;
          if (!saved) {
            const duplicate = stored ? checkInGuestOffline(stored, guest.ticketId, doorName) : null;
            if (
              stored &&
              duplicate &&
              (duplicate.result === 'already_in' ||
                (duplicate.result === 'invalid' && duplicate.reason === 'revoked'))
            ) {
              onPackChange(stored);
              onResult(duplicate);
              return;
            }
            setItems([]);
            setError(
              stored
                ? 'This ticket could not be checked in. Download the offline pack again.'
                : 'No offline pack on this phone. Connect to Wi‑Fi and download again.',
            );
            return;
          }
          if (stored) onPackChange(stored);
          onPendingSync();
        }
        if (started === doorGeneration()) onResult(body);
        return;
      }

      const request = await beginDoorRequest(false).catch(() => null);
      if (started !== doorGeneration()) return;
      const response = await fetch(
        `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/by-name`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ticketId: guest.ticketId,
            doorName,
            ownerUserId: userId,
          }),
        },
      );
      if (started !== doorGeneration()) return;
      if (!response.ok) {
        await handleDoorAccessFailure(response, organisationId, request, eventId).catch(
          () => undefined,
        );
        if (started !== doorGeneration()) return;
        setError(`Check-in failed (${response.status}).`);
        return;
      }
      const body = (await response.json()) as CheckInScanDto;
      if (started === doorGeneration()) onResult(body);
    } catch {
      if (started === doorGeneration()) setError('Could not reach the API.');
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
      {!online ? <p className={styles.hint}>Searching the list downloaded on this phone.</p> : null}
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
