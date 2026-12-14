import type { OfflinePackDto } from '@onetickets/shared';

const DB_NAME = 'onetickets-door';
const DB_VERSION = 1;
const PACK_STORE = 'packs';
const QUEUE_STORE = 'queue';

export type QueuedScan = {
  id: string;
  organisationId: string;
  eventId: string;
  token: string;
  doorName: string;
  clientCheckInId: string;
  queuedAt: string;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PACK_STORE)) {
        db.createObjectStore(PACK_STORE, { keyPath: 'eventId' });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
  });
}

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB request failed'));
  });
}

export async function saveOfflinePack(pack: OfflinePackDto): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(PACK_STORE, 'readwrite');
  await req(tx.objectStore(PACK_STORE).put(pack));
  db.close();
}

export async function loadOfflinePack(eventId: string): Promise<OfflinePackDto | null> {
  const db = await openDb();
  const tx = db.transaction(PACK_STORE, 'readonly');
  const pack = await req(tx.objectStore(PACK_STORE).get(eventId));
  db.close();
  return (pack as OfflinePackDto | undefined) ?? null;
}

export async function clearOfflinePacks(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PACK_STORE, QUEUE_STORE], 'readwrite');
  await Promise.all([
    req(tx.objectStore(PACK_STORE).clear()),
    req(tx.objectStore(QUEUE_STORE).clear()),
  ]);
  db.close();
}

export async function enqueueScan(scan: QueuedScan): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(QUEUE_STORE, 'readwrite');
  await req(tx.objectStore(QUEUE_STORE).put(scan));
  db.close();
}

export async function listQueuedScans(eventId: string): Promise<QueuedScan[]> {
  const db = await openDb();
  const tx = db.transaction(QUEUE_STORE, 'readonly');
  const all = (await req(tx.objectStore(QUEUE_STORE).getAll())) as QueuedScan[];
  db.close();
  return all.filter((row) => row.eventId === eventId);
}

export async function removeQueuedScan(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(QUEUE_STORE, 'readwrite');
  await req(tx.objectStore(QUEUE_STORE).delete(id));
  db.close();
}

export async function fetchOfflinePack(
  organisationId: string,
  eventId: string,
): Promise<OfflinePackDto | null> {
  const response = await fetch(
    `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/pack`,
    { cache: 'no-store' },
  );
  if (!response.ok) return null;
  const pack = (await response.json()) as OfflinePackDto;
  await saveOfflinePack(pack);
  return pack;
}
