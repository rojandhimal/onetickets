// Counts only: no attendee, ticket or event identifiers. Kept until door staff dismiss it,
// sign out, or seven days pass. Rendered only on door screens.
const KEY = 'ot_door_sync_notice_v1';
const EVENT = 'ot-door-sync-notice';
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const FINAL_UPLOAD_NOTICE_MS = 15_000;

export type DoorSyncNotice = {
  id: string;
  uploaded: number;
  missing: number;
  pending: number;
  pendingUntil: number;
  expiresAt: number;
};

let memory: DoorSyncNotice[] = [];
let useMemory = false;

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function readRaw(): DoorSyncNotice[] {
  if (typeof window === 'undefined') return [];
  if (useMemory) return memory;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is DoorSyncNotice =>
        row !== null &&
        typeof row === 'object' &&
        typeof row.id === 'string' &&
        validCount(row.uploaded) &&
        validCount(row.missing) &&
        validCount(row.pending) &&
        typeof row.pendingUntil === 'number' &&
        typeof row.expiresAt === 'number',
    );
  } catch {
    return memory;
  }
}

function write(notices: DoorSyncNotice[]): void {
  memory = notices;
  try {
    if (notices.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(notices));
    useMemory = false;
  } catch {
    useMemory = true;
  }
  window.dispatchEvent(new Event(EVENT));
}

export function readDoorSyncNotices(): DoorSyncNotice[] {
  const now = Date.now();
  const all = readRaw();
  const live = all.filter((row) => row.expiresAt > now);
  if (live.length !== all.length) write(live);
  return live.map((row) =>
    row.pending > 0 && row.pendingUntil <= now
      ? { ...row, missing: row.missing + row.pending, pending: 0 }
      : row,
  );
}

export function createDoorSyncNotice(count: number, uploading: boolean): string {
  const now = Date.now();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${now}-${Math.random().toString(36).slice(2)}`;
  const notice: DoorSyncNotice = {
    id,
    uploaded: 0,
    missing: uploading ? 0 : count,
    pending: uploading ? count : 0,
    pendingUntil: now + FINAL_UPLOAD_NOTICE_MS,
    expiresAt: now + RETENTION_MS,
  };
  write([...readRaw().filter((row) => row.expiresAt > now), notice]);
  return id;
}

/** Records the final upload result. A dismissed or signed-out notice is never recreated. */
export function finishDoorSyncNotice(id: string, uploaded: number): void {
  const all = readRaw();
  if (!all.some((row) => row.id === id)) return;
  write(
    all.map((row) => {
      if (row.id !== id) return row;
      const total = row.uploaded + row.missing + row.pending;
      return { ...row, uploaded, missing: total - uploaded, pending: 0 };
    }),
  );
}

export function dismissDoorSyncNotices(ids: string[]): void {
  write(readRaw().filter((row) => !ids.includes(row.id)));
}

export function clearDoorSyncNotices(): void {
  if (typeof window === 'undefined') return;
  write([]);
}

export function subscribeDoorSyncNotices(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
