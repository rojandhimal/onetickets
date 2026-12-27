// Counts only: no attendee, ticket or event identifiers. Kept until door staff dismiss it,
// sign out, or seven days pass. Rendered only on door screens.
// Each notice has its own key, and its upload result another, so tabs never overwrite each
// other's counts and a late result cannot restore a dismissed notice (SEC-28).
const KEY = 'ot_door_sync_notice_v1';
const PREFIX = `${KEY}:`;
const RESULT = ':result';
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

function isNotice(row: unknown): row is DoorSyncNotice {
  if (row === null || typeof row !== 'object') return false;
  const n = row as DoorSyncNotice;
  return (
    typeof n.id === 'string' &&
    validCount(n.uploaded) &&
    validCount(n.missing) &&
    validCount(n.pending) &&
    typeof n.pendingUntil === 'number' &&
    typeof n.expiresAt === 'number'
  );
}

function parse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function legacyNotices(storage: Storage): DoorSyncNotice[] {
  const parsed = parse(storage.getItem(KEY));
  return Array.isArray(parsed) ? parsed.filter(isNotice) : [];
}

function noticeKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key?.startsWith(PREFIX)) keys.push(key);
  }
  return keys;
}

function withResult(row: DoorSyncNotice, uploaded: number): DoorSyncNotice {
  const total = row.uploaded + row.missing + row.pending;
  return { ...row, uploaded, missing: total - uploaded, pending: 0 };
}

function emit(): void {
  window.dispatchEvent(new Event(EVENT));
}

function readRaw(): DoorSyncNotice[] {
  if (typeof window === 'undefined') return [];
  if (useMemory) return memory;
  try {
    const storage = window.localStorage;
    const rows = new Map<string, DoorSyncNotice>();
    for (const row of legacyNotices(storage)) rows.set(row.id, row);
    for (const key of noticeKeys(storage)) {
      if (key.endsWith(RESULT)) continue;
      const row = parse(storage.getItem(key));
      if (!isNotice(row)) continue;
      const result = parse(storage.getItem(`${key}${RESULT}`)) as { uploaded?: unknown } | null;
      rows.set(
        row.id,
        result && validCount(result.uploaded) ? withResult(row, result.uploaded) : row,
      );
    }
    return [...rows.values()].sort((a, b) => a.expiresAt - b.expiresAt);
  } catch {
    return memory;
  }
}

function remove(ids: string[]): void {
  const before = readRaw();
  memory = before.filter((row) => !ids.includes(row.id));
  if (useMemory) {
    emit();
    return;
  }
  try {
    const storage = window.localStorage;
    for (const id of ids) {
      storage.removeItem(`${PREFIX}${id}`);
      storage.removeItem(`${PREFIX}${id}${RESULT}`);
    }
    const legacy = legacyNotices(storage);
    const kept = legacy.filter((row) => !ids.includes(row.id));
    if (kept.length !== legacy.length) {
      if (kept.length === 0) storage.removeItem(KEY);
      else storage.setItem(KEY, JSON.stringify(kept));
    }
  } catch {
    useMemory = true;
  }
  emit();
}

export function readDoorSyncNotices(): DoorSyncNotice[] {
  const now = Date.now();
  const all = readRaw();
  const live = all.filter((row) => row.expiresAt > now);
  if (live.length !== all.length) {
    remove(all.filter((row) => row.expiresAt <= now).map((row) => row.id));
  }
  if (typeof window !== 'undefined' && !useMemory) {
    try {
      const storage = window.localStorage;
      for (const key of noticeKeys(storage)) {
        if (key.endsWith(RESULT) && storage.getItem(key.slice(0, -RESULT.length)) === null) {
          storage.removeItem(key);
        }
      }
    } catch {
      // Storage may be unavailable.
    }
  }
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
  const before = readRaw().filter((row) => row.expiresAt > now);
  memory = [...before, notice];
  if (!useMemory) {
    try {
      window.localStorage.setItem(`${PREFIX}${id}`, JSON.stringify(notice));
    } catch {
      useMemory = true;
    }
  }
  emit();
  return id;
}

/** Records the final upload result. A dismissed or signed-out notice is never recreated. */
export function finishDoorSyncNotice(id: string, uploaded: number): void {
  if (typeof window === 'undefined') return;
  const all = readRaw();
  if (!all.some((row) => row.id === id)) return;
  memory = all.map((row) => (row.id === id ? withResult(row, uploaded) : row));
  if (!useMemory) {
    try {
      const storage = window.localStorage;
      const key = `${PREFIX}${id}`;
      if (storage.getItem(key) !== null) {
        storage.setItem(`${key}${RESULT}`, JSON.stringify({ uploaded }));
        // Dismissed or signed out in another tab while the result was written.
        if (storage.getItem(key) === null) storage.removeItem(`${key}${RESULT}`);
      } else {
        // A notice saved by SEC-27 in the single legacy list.
        const legacy = legacyNotices(storage);
        if (legacy.some((row) => row.id === id)) {
          storage.setItem(
            KEY,
            JSON.stringify(legacy.map((row) => (row.id === id ? withResult(row, uploaded) : row))),
          );
        }
      }
    } catch {
      useMemory = true;
    }
  }
  emit();
}

export function dismissDoorSyncNotices(ids: string[]): void {
  remove(ids);
}

export function clearDoorSyncNotices(): void {
  if (typeof window === 'undefined') return;
  memory = [];
  try {
    const storage = window.localStorage;
    storage.removeItem(KEY);
    for (const key of noticeKeys(storage)) storage.removeItem(key);
    useMemory = false;
  } catch {
    useMemory = true;
  }
  emit();
}

export function subscribeDoorSyncNotices(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === KEY || event.key.startsWith(PREFIX)) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
