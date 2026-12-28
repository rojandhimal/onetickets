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

/** Forgets the event and door choice, or only one organisation's choice when it is given. */
export function clearDoorPick(organisationId?: string): void {
  try {
    for (const storage of [sessionStorage, localStorage]) {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw === null) continue;
      if (organisationId && !raw.includes(JSON.stringify(organisationId))) continue;
      storage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}
