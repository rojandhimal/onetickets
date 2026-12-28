import type { DoorEventDto } from '@onetickets/shared';

const STORAGE_KEY = 'ot_door_pick_v1';

export type DoorPick = {
  organisationId: string;
  organisationName: string;
  eventId: string;
  eventName: string;
  doorName: string;
  savedAt: string;
};

/** Persist the door pick on this device (S3-1). Cleared on sign-out by overwriting. */
export function saveDoorPick(pick: DoorPick): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pick));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pick));
  } catch {
    // Private mode / quota — pick still works for this navigation via query.
  }
}

export function loadDoorPick(): DoorPick | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DoorPick;
    if (
      typeof parsed.organisationId !== 'string' ||
      typeof parsed.eventId !== 'string' ||
      typeof parsed.doorName !== 'string' ||
      !parsed.doorName.trim()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearDoorPick(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function fetchDoorEvents(organisationId: string): Promise<DoorEventDto[] | null> {
  try {
    const door =
      typeof indexedDB === 'undefined' ? null : await import('./offline-pack').catch(() => null);
    const request = door ? await door.beginDoorRequest(false).catch(() => null) : null;
    const res = await fetch(
      `/api/organisations/${encodeURIComponent(organisationId)}/door/events`,
      { cache: 'no-store' },
    );
    if (!res.ok) {
      if (door && request) {
        await door.handleDoorAccessFailure(res, organisationId, request).catch(() => undefined);
      }
      return null;
    }
    const body = (await res.json()) as { items: DoorEventDto[] };
    return body.items;
  } catch {
    return null;
  }
}

export function scanHref(pick: Pick<DoorPick, 'organisationId' | 'eventId' | 'doorName'>): string {
  const params = new URLSearchParams({
    organisationId: pick.organisationId,
    eventId: pick.eventId,
    door: pick.doorName,
  });
  return `/door/scan?${params.toString()}`;
}
