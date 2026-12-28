import type { DoorEventDto } from '@onetickets/shared';
import type { DoorPick } from './door-pick';

export { clearDoorPick, loadDoorPick, saveDoorPick, type DoorPick } from './door-pick';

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
      if (door) {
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
