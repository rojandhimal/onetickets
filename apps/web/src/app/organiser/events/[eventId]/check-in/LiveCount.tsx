'use client';

import type { CheckInConflictDto, CheckInCountDto } from '@onetickets/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { acknowledgeCheckInConflict, loadDismissedConflicts } from '@/lib/check-in-conflicts';
import styles from './check-in.module.css';

function formatLastAt(iso: string | null): string {
  if (!iso) return 'No check-ins yet';
  return `Last at ${new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

function formatDoors(doors: CheckInConflictDto['doors']): string {
  return doors
    .map(
      (d) =>
        `${d.doorName} at ${new Date(d.scannedAt).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        })}`,
    )
    .join(' · ');
}

export function LiveCount({
  organisationId,
  eventId,
  userId,
}: {
  organisationId: string;
  eventId: string;
  userId: string;
}) {
  const [count, setCount] = useState<CheckInCountDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [savingTicketIds, setSavingTicketIds] = useState<Set<string>>(() => new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const markCheckedRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  // Ref mirrors savingTicketIds so a second click before re-render cannot race past state.
  const savingTicketIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setDismissed(loadDismissedConflicts(userId, organisationId, eventId));
  }, [userId, organisationId, eventId]);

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

  const openConflicts =
    count?.conflicts.filter((conflict) => !dismissed.has(conflict.ticketId)) ?? [];

  function focusAfterDismiss(remaining: CheckInConflictDto[]) {
    queueMicrotask(() => {
      const nextId = remaining[0]?.ticketId;
      if (nextId) {
        markCheckedRefs.current.get(nextId)?.focus();
        return;
      }
      // Section unmounts when empty — land on Tonight so far / Check-in title.
      document.getElementById('live-count')?.focus();
      if (document.activeElement?.id !== 'live-count') {
        document.querySelector<HTMLElement>('h1')?.focus();
      }
    });
  }

  async function onMarkChecked(conflict: CheckInConflictDto) {
    if (savingTicketIdsRef.current.has(conflict.ticketId)) return;
    savingTicketIdsRef.current.add(conflict.ticketId);
    setSavingTicketIds(new Set(savingTicketIdsRef.current));
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[conflict.ticketId];
      return next;
    });

    const result = await acknowledgeCheckInConflict({
      organisationId,
      eventId,
      ticketId: conflict.ticketId,
      userId,
    });

    savingTicketIdsRef.current.delete(conflict.ticketId);
    setSavingTicketIds(new Set(savingTicketIdsRef.current));

    if (!result.ok) {
      setRowErrors((prev) => ({
        ...prev,
        [conflict.ticketId]: "Couldn't save. Try again.",
      }));
      return;
    }

    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(conflict.ticketId);
      // Recompute from latest dismissed so a concurrent sibling dismiss is not lost.
      const remaining = (count?.conflicts ?? []).filter((c) => !next.has(c.ticketId));
      focusAfterDismiss(remaining);
      return next;
    });
    setStatusMessage(
      conflict.ticketRef ? `Marked as checked · ${conflict.ticketRef}` : 'Marked as checked',
    );
  }

  const checkedIn = count?.checkedIn ?? 0;
  const issued = count?.issued ?? 0;
  const percent = issued > 0 ? Math.min(100, Math.round((checkedIn / issued) * 100)) : 0;

  return (
    <section className={styles.live} aria-labelledby="live-count">
      <h2 id="live-count" tabIndex={-1}>
        Tonight so far
      </h2>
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

      <p className={styles.srOnly} aria-live="polite">
        {statusMessage}
      </p>

      {openConflicts.length > 0 ? (
        <div className={styles.conflict} role="status">
          <h3 id="conflicts-heading">
            {openConflicts.length} ticket{openConflicts.length === 1 ? '' : 's'} let in twice
          </h3>
          <ul className={styles.conflictList}>
            {openConflicts.map((conflict) => {
              const busy = savingTicketIds.has(conflict.ticketId);
              const rowError = rowErrors[conflict.ticketId];
              return (
                <li key={conflict.ticketId} className={styles.conflictRow}>
                  <div className={styles.conflictCopy}>
                    <strong>{conflict.holderName}</strong> · {conflict.ticketRef}
                    <p className={styles.muted}>{formatDoors(conflict.doors)}</p>
                  </div>
                  <button
                    type="button"
                    className={styles.markChecked}
                    disabled={busy}
                    ref={(el) => {
                      if (el) markCheckedRefs.current.set(conflict.ticketId, el);
                      else markCheckedRefs.current.delete(conflict.ticketId);
                    }}
                    onClick={() => void onMarkChecked(conflict)}
                  >
                    {busy ? 'Saving…' : 'Mark as checked'}
                  </button>
                  {rowError ? (
                    <p className={styles.error} role="alert">
                      {rowError}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
