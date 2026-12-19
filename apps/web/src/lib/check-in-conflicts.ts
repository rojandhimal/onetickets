/**
 * Organiser conflict dismiss (S3-6). Prefers the shared acknowledge API; when that route
 * is not implemented yet (404/501), keeps a per-user device list so the marigold card can
 * still clear on this phone. Does not undo check-ins.
 */

const STORAGE_PREFIX = 'onetickets:check-in-conflicts:dismissed:';

export type AcknowledgeConflictResult = { ok: true; persisted: 'api' | 'local' } | { ok: false };

function storageKey(userId: string, organisationId: string, eventId: string): string {
  return `${STORAGE_PREFIX}${userId}:${organisationId}:${eventId}`;
}

function readLocal(userId: string, organisationId: string, eventId: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.sessionStorage.getItem(storageKey(userId, organisationId, eventId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
}

function writeLocal(
  userId: string,
  organisationId: string,
  eventId: string,
  ticketIds: Set<string>,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      storageKey(userId, organisationId, eventId),
      JSON.stringify([...ticketIds]),
    );
  } catch {
    // Quota / private mode — in-memory dismiss still works for this session.
  }
}

/** Ticket ids the organiser has marked as checked on this device for the event. */
export function loadDismissedConflicts(
  userId: string,
  organisationId: string,
  eventId: string,
): Set<string> {
  return readLocal(userId, organisationId, eventId);
}

export function rememberDismissedConflict(
  userId: string,
  organisationId: string,
  eventId: string,
  ticketId: string,
): void {
  const next = readLocal(userId, organisationId, eventId);
  next.add(ticketId);
  writeLocal(userId, organisationId, eventId, next);
}

/**
 * POST acknowledge when Backend has shipped the route; otherwise local dismiss only.
 * 404/501 = route missing → local success. Other failures surface to the UI.
 */
export async function acknowledgeCheckInConflict(input: {
  organisationId: string;
  eventId: string;
  ticketId: string;
  userId: string;
  fetchImpl?: typeof fetch;
}): Promise<AcknowledgeConflictResult> {
  const { organisationId, eventId, ticketId, userId } = input;
  const fetchFn = input.fetchImpl ?? fetch;
  const path = `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/conflicts/${encodeURIComponent(ticketId)}/acknowledge`;

  try {
    const response = await fetchFn(path, { method: 'POST', cache: 'no-store' });
    if (response.ok || response.status === 204) {
      rememberDismissedConflict(userId, organisationId, eventId, ticketId);
      return { ok: true, persisted: 'api' };
    }
    // Contract agreed; Backend not shipping the route yet — local dismiss for this device.
    if (response.status === 404 || response.status === 501) {
      rememberDismissedConflict(userId, organisationId, eventId, ticketId);
      return { ok: true, persisted: 'local' };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}
