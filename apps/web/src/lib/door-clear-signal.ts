import { clearDoorSyncNotices } from './door-sync-notice';

export const DOOR_CHANNEL = 'onetickets-door';
export const DOOR_CLEAR_KEY = 'ot_door_clear_v1';

export function doorId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

let abortLoadedUploads: (() => void) | null = null;

export function onDoorSignOut(handler: () => void): void {
  abortLoadedUploads = handler;
}

/** Stops uploads in this tab immediately when any screen starts signing out. */
export function abortDoorUploads(): void {
  abortLoadedUploads?.();
}

/** Synchronous cross-tab signal, also used when the door module cannot be loaded. */
export function markDoorCleared(id: string): void {
  try {
    window.localStorage.setItem(DOOR_CLEAR_KEY, id);
  } catch {
    // IndexedDB and the broadcast channel still carry the clearing generation.
  }
}

export function readDoorClearMarker(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(DOOR_CLEAR_KEY);
  } catch {
    return null;
  }
}

/** Fallback for sign-out when the door module is unavailable, for example offline. */
export async function clearDoorDataFallback(): Promise<void> {
  if (typeof window === 'undefined') return;
  const id = doorId();
  markDoorCleared(id);
  clearDoorSyncNotices();
  try {
    const channel = new BroadcastChannel(DOOR_CHANNEL);
    channel.postMessage({ wipes: [], cleared: true, clearing: id });
    channel.close();
  } catch {
    // The storage event reaches other tabs.
  }
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('onetickets-door');
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}
