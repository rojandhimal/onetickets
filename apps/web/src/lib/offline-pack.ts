import type {
  CheckInGuestDto,
  CheckInScanDto,
  OfflinePackDto,
  OfflinePackTicketDto,
} from '@onetickets/shared';

import {
  clearDoorSyncNotices,
  createDoorSyncNotice,
  finishDoorSyncNotice,
  readDoorSyncNotices,
} from './door-sync-notice';

const DB_NAME = 'onetickets-door';
const DB_VERSION = 1;
const PACK_STORE = 'packs';
const QUEUE_STORE = 'queue';

/** Server clock minus device clock, recorded when the pack was downloaded. */
export type DoorTiming = {
  endsAt?: string | null;
  clockOffsetMs?: number;
};

type Timing = DoorTiming;

type StoredPack = OfflinePackDto & Timing;

/** Queued offline admit: QR token sync or name-search by ticket id. */
export type QueuedScan = {
  id: string;
  organisationId: string;
  eventId: string;
  doorName: string;
  clientCheckInId: string;
  queuedAt: string;
  endsAt?: string | null;
  clockOffsetMs?: number;
} & ({ kind?: 'scan'; token: string } | { kind: 'name_search'; ticketId: string });

export type DoorWipe = {
  eventId: string;
  reason: 'ended' | 'legacy';
  unsyncedScans: number;
};

type DoorChange = { wipes: DoorWipe[]; cleared?: boolean };

const listeners = new Set<(change: DoorChange) => void>();
let channel: BroadcastChannel | null = null;
let generation = 0;
const finalSyncs = new Set<AbortController>();

function abortFinalSyncs(): void {
  for (const controller of finalSyncs) controller.abort();
  finalSyncs.clear();
}

function endTime(timing: Timing | undefined): number {
  return typeof timing?.endsAt === 'string' ? Date.parse(timing.endsAt) : Number.NaN;
}

/** Milliseconds until the event ends; 0 when it has ended or the end time is unknown. */
export function doorTimeRemaining(timing: Timing | null | undefined): number {
  const end = endTime(timing ?? undefined);
  if (!Number.isFinite(end)) return 0;
  const offset = timing?.clockOffsetMs;
  const now = Date.now() + (typeof offset === 'number' && Number.isFinite(offset) ? offset : 0);
  return Math.max(0, end - now);
}

/** True at and after the event end, and for data saved without an end time (SEC-27). */
export function isDoorDataExpired(timing: Timing | null | undefined): boolean {
  return doorTimeRemaining(timing) <= 0;
}

export function doorClockOffset(serverTime: string | undefined): number {
  const server = typeof serverTime === 'string' ? Date.parse(serverTime) : Number.NaN;
  return Number.isFinite(server) ? server - Date.now() : 0;
}

function getChannel(): BroadcastChannel | null {
  if (channel || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return channel;
  }
  channel = new BroadcastChannel('onetickets-door');
  channel.onmessage = (event: MessageEvent<DoorChange>) => {
    const change = event.data;
    if (!change || !Array.isArray(change.wipes)) return;
    if (change.cleared) {
      generation += 1;
      abortFinalSyncs();
    }
    for (const listener of listeners) listener(change);
  };
  return channel;
}

function notify(change: DoorChange): void {
  for (const listener of listeners) listener(change);
  try {
    getChannel()?.postMessage(change);
  } catch {
    // Other tabs still check on their own timers and when they become visible.
  }
}

export function subscribeDoorChanges(listener: (change: DoorChange) => void): () => void {
  getChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function openDb(existingOnly = false): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = existingOnly ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, DB_VERSION);
    let missing = false;
    request.onerror = () => {
      if (missing) resolve(null);
      else reject(request.error ?? new Error('indexedDB open failed'));
    };
    request.onupgradeneeded = () => {
      if (existingOnly) {
        // Don't create a door database for visitors who never downloaded a pack.
        missing = true;
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      if (!db.objectStoreNames.contains(PACK_STORE)) {
        db.createObjectStore(PACK_STORE, { keyPath: 'eventId' });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

type Snapshot = {
  packs: StoredPack[];
  queue: QueuedScan[];
  packStore: IDBObjectStore;
  queueStore: IDBObjectStore;
};

/** Runs one atomic read-modify-write over the door database and resolves when it commits. */
async function transact<T>(
  action: (snapshot: Snapshot) => T,
  existingOnly = false,
): Promise<T | undefined> {
  if (existingOnly && typeof indexedDB === 'undefined') return undefined;
  const db = await openDb(existingOnly);
  if (!db) return undefined;
  return new Promise<T>((resolve, reject) => {
    let result: T;
    let failure: unknown;
    try {
      const tx = db.transaction([PACK_STORE, QUEUE_STORE], 'readwrite');
      const packStore = tx.objectStore(PACK_STORE);
      const queueStore = tx.objectStore(QUEUE_STORE);
      const packsRequest = packStore.getAll() as IDBRequest<StoredPack[]>;
      const queueRequest = queueStore.getAll() as IDBRequest<QueuedScan[]>;
      let loaded = 0;
      const ready = () => {
        loaded += 1;
        if (loaded < 2) return;
        try {
          result = action({
            packs: packsRequest.result,
            queue: queueRequest.result,
            packStore,
            queueStore,
          });
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      packsRequest.onsuccess = ready;
      queueRequest.onsuccess = ready;
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = () => {
        db.close();
        reject(failure ?? tx.error ?? new Error('indexedDB transaction aborted'));
      };
    } catch (error) {
      db.close();
      reject(error);
    }
  });
}

type Sweep = {
  wipes: DoorWipe[];
  removed: QueuedScan[];
  nextDelay: number | null;
};

function sweep(snapshot: Snapshot): Sweep {
  const wipes = new Map<string, DoorWipe>();
  const removed: QueuedScan[] = [];
  let nextDelay: number | null = null;
  const packs = new Map(snapshot.packs.map((pack) => [pack.eventId, pack]));

  const mark = (eventId: string, timing: Timing | undefined) => {
    if (!wipes.has(eventId)) {
      wipes.set(eventId, {
        eventId,
        reason: Number.isFinite(endTime(timing)) ? 'ended' : 'legacy',
        unsyncedScans: 0,
      });
    }
    return wipes.get(eventId)!;
  };
  const schedule = (timing: Timing) => {
    const delay = doorTimeRemaining(timing);
    nextDelay = nextDelay === null ? delay : Math.min(nextDelay, delay);
  };

  for (const pack of snapshot.packs) {
    if (isDoorDataExpired(pack)) {
      snapshot.packStore.delete(pack.eventId);
      mark(pack.eventId, pack);
    } else {
      schedule(pack);
    }
  }
  for (const scan of snapshot.queue) {
    const timing: Timing | undefined =
      scan.endsAt !== undefined ? scan : (packs.get(scan.eventId) ?? scan);
    if (isDoorDataExpired(timing)) {
      snapshot.queueStore.delete(scan.id);
      mark(scan.eventId, timing).unsyncedScans += 1;
      removed.push(scan);
    } else if (timing) {
      schedule(timing);
    }
  }
  snapshot.packs = snapshot.packs.filter((pack) => !isDoorDataExpired(pack));
  const removedIds = new Set(removed.map((scan) => scan.id));
  snapshot.queue = snapshot.queue.filter((scan) => !removedIds.has(scan.id));
  return { wipes: [...wipes.values()], removed, nextDelay };
}

/** Uploads one queued scan. The server is idempotent per clientCheckInId. */
export async function uploadQueuedScan(
  item: QueuedScan,
  target: { organisationId: string; eventId: string } = item,
  signal?: AbortSignal,
): Promise<CheckInScanDto | null> {
  const base = `/api/organisations/${encodeURIComponent(target.organisationId)}/events/${encodeURIComponent(target.eventId)}/check-ins`;
  const response = await fetch(item.kind === 'name_search' ? `${base}/by-name` : base, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(
      item.kind === 'name_search'
        ? {
            ticketId: item.ticketId,
            doorName: item.doorName,
            clientCheckInId: item.clientCheckInId,
          }
        : {
            token: item.token,
            doorName: item.doorName,
            clientCheckInId: item.clientCheckInId,
          },
    ),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) return null;
  return (await response.json()) as CheckInScanDto;
}

/** After deletion, try once to upload removed scans from memory. Only counts are kept. */
async function syncRemovedScans(scans: QueuedScan[], noticeId: string): Promise<void> {
  const controller = new AbortController();
  finalSyncs.add(controller);
  const timeout = setTimeout(() => controller.abort(), 10_000);
  let uploaded = 0;
  try {
    for (const scan of scans) {
      if (controller.signal.aborted) break;
      const result = await uploadQueuedScan(scan, scan, controller.signal);
      if (result?.result === 'admit' || result?.result === 'already_in') uploaded += 1;
    }
  } catch {
    // Best effort only; the data has already left the device.
  } finally {
    clearTimeout(timeout);
    finalSyncs.delete(controller);
    finishDoorSyncNotice(noticeId, uploaded);
  }
}

async function doorTransaction<T>(
  action: (snapshot: Snapshot) => T,
  existingOnly = false,
): Promise<{ value: T | undefined; nextDelay: number | null }> {
  const started = generation;
  let swept: Sweep = { wipes: [], removed: [], nextDelay: null };
  const value = await transact((snapshot) => {
    swept = sweep(snapshot);
    const result = action(snapshot);
    return result;
  }, existingOnly);
  if (swept.wipes.length > 0) {
    let noticeId: string | null = null;
    const uploading = typeof navigator !== 'undefined' && navigator.onLine;
    if (swept.removed.length > 0 && started === generation && typeof window !== 'undefined') {
      noticeId = createDoorSyncNotice(swept.removed.length, uploading);
    }
    notify({ wipes: swept.wipes });
    if (noticeId && uploading) void syncRemovedScans(swept.removed, noticeId);
  }
  return { value, nextDelay: swept.nextDelay };
}

/** Deletes every ended event's pack and queued scans. Returns the delay to the next expiry. */
export async function wipeExpiredDoorData(): Promise<number | null> {
  // Remove expired count-only notices even when the next visit is not a door screen.
  if (typeof window !== 'undefined') readDoorSyncNotices();
  const { nextDelay } = await doorTransaction(() => undefined, true);
  return nextDelay;
}

/** Saves a downloaded pack. Returns false when the event has ended or the device was cleared. */
export async function saveOfflinePack(
  pack: OfflinePackDto,
  started: number = generation,
): Promise<boolean> {
  const stored = pack as StoredPack;
  const { value } = await doorTransaction(({ packStore, queueStore, queue }) => {
    if (started !== generation) return false;
    if (isDoorDataExpired(stored)) {
      packStore.delete(pack.eventId);
      return false;
    }
    packStore.put(stored);
    for (const scan of queue) {
      if (scan.eventId === pack.eventId) {
        queueStore.put({
          ...scan,
          endsAt: stored.endsAt,
          clockOffsetMs: stored.clockOffsetMs ?? 0,
        });
      }
    }
    return true;
  });
  if (value) notify({ wipes: [] });
  return value ?? false;
}

export async function loadOfflinePack(eventId: string): Promise<OfflinePackDto | null> {
  const { value } = await doorTransaction(
    ({ packs }) => packs.find((pack) => pack.eventId === eventId) ?? null,
    true,
  );
  return value ?? null;
}

export async function clearOfflinePacks(): Promise<void> {
  generation += 1;
  abortFinalSyncs();
  clearDoorSyncNotices();
  try {
    await transact(({ packStore, queueStore }) => {
      packStore.clear();
      queueStore.clear();
    });
  } finally {
    clearDoorSyncNotices();
  }
  notify({ wipes: [], cleared: true });
}

/**
 * Records an offline admit and its queued upload together. Refuses when the event has ended or
 * the pack is no longer on the device (sign-out or another tab's cleanup).
 */
export async function recordOfflineScan(pack: OfflinePackDto, scan: QueuedScan): Promise<boolean> {
  const { value } = await doorTransaction(({ packs, packStore, queueStore }) => {
    const current = packs.find((row) => row.eventId === pack.eventId);
    if (
      !current ||
      scan.eventId !== pack.eventId ||
      isDoorDataExpired(current) ||
      isDoorDataExpired(pack as StoredPack)
    ) {
      return false;
    }
    packStore.put({
      ...pack,
      endsAt: current.endsAt,
      clockOffsetMs: current.clockOffsetMs ?? 0,
    } satisfies StoredPack);
    queueStore.put({
      ...scan,
      endsAt: current.endsAt,
      clockOffsetMs: current.clockOffsetMs ?? 0,
    } satisfies QueuedScan);
    return true;
  });
  return value ?? false;
}

/** Applies the current event end reported by the server, in case the organiser changed it. */
export async function updateDoorEventEnd(
  organisationId: string,
  eventId: string,
  endsAt: string | null,
  clockOffsetMs: number,
): Promise<void> {
  let changed = false;
  await doorTransaction(({ packs, queue, packStore, queueStore }) => {
    const pack = packs.find(
      (row) => row.eventId === eventId && row.organisationId === organisationId,
    );
    if (!pack) return;
    const timing = { endsAt, clockOffsetMs };
    if (pack.endsAt === endsAt && Math.abs((pack.clockOffsetMs ?? 0) - clockOffsetMs) < 5_000) {
      return;
    }
    changed = true;
    packStore.put({ ...pack, ...timing });
    for (const scan of queue) {
      if (scan.eventId === eventId) queueStore.put({ ...scan, ...timing });
    }
  }, true);
  if (changed) {
    // Delete immediately if the new end has passed, and reschedule other timers.
    await wipeExpiredDoorData();
    notify({ wipes: [] });
  }
}

export async function listQueuedScans(eventId: string): Promise<QueuedScan[]> {
  const { value } = await doorTransaction(
    ({ queue }) => queue.filter((row) => row.eventId === eventId),
    true,
  );
  return value ?? [];
}

export async function removeQueuedScan(id: string): Promise<void> {
  await transact(({ queueStore }) => {
    queueStore.delete(id);
  }, true);
}

export class DoorEventEndedError extends Error {
  constructor() {
    super('This event has ended.');
    this.name = 'DoorEventEndedError';
  }
}

export async function fetchOfflinePack(
  organisationId: string,
  eventId: string,
): Promise<OfflinePackDto | null> {
  const started = generation;
  const response = await fetch(
    `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/pack`,
    { cache: 'no-store' },
  );
  if (!response.ok) return null;
  const pack = (await response.json()) as OfflinePackDto;
  if (started !== generation) return null;
  const stored: StoredPack = { ...pack, clockOffsetMs: doorClockOffset(pack.downloadedAt) };
  if (isDoorDataExpired(stored)) {
    await updateDoorEventEnd(
      organisationId,
      eventId,
      stored.endsAt ?? null,
      stored.clockOffsetMs ?? 0,
    );
    if (Number.isFinite(endTime(stored))) throw new DoorEventEndedError();
    return null;
  }
  const saved = await saveOfflinePack(stored, started);
  return saved ? stored : null;
}

function guestFromPackTicket(ticket: OfflinePackTicketDto, pack: OfflinePackDto): CheckInGuestDto {
  const previous = pack.checkIns.find((row) => row.ticketId === ticket.ticketId);
  return {
    ticketId: ticket.ticketId,
    holderName: ticket.holderName,
    ticketTypeName: ticket.ticketTypeName,
    maskedEmail: ticket.maskedEmail,
    checkedInAt: previous?.scannedAt ?? null,
    checkedInDoorName: previous?.doorName ?? null,
  };
}

/** Name search over the downloaded pack (S3-4 offline). Excludes revoked tickets. */
export function searchGuestsInPack(pack: OfflinePackDto, query: string): CheckInGuestDto[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  return pack.tickets
    .filter(
      (ticket) =>
        !ticket.revoked &&
        (ticket.holderName.toLowerCase().includes(needle) ||
          ticket.ref.toLowerCase().includes(needle)),
    )
    .slice(0, 25)
    .map((ticket) => guestFromPackTicket(ticket, pack));
}

/**
 * Offline name-search admit against the pack. Mutates nothing; caller updates pack + queue.
 */
export function checkInGuestOffline(
  pack: OfflinePackDto,
  ticketId: string,
  doorName: string,
): CheckInScanDto {
  const ticket = pack.tickets.find((row) => row.ticketId === ticketId);
  if (!ticket || ticket.revoked) return { result: 'invalid', reason: 'revoked' };
  const previous = pack.checkIns.find((row) => row.ticketId === ticketId);
  if (previous) {
    return {
      result: 'already_in',
      ticketId,
      holderName: ticket.holderName,
      ticketTypeName: ticket.ticketTypeName,
      previousDoorName: previous.doorName,
      previousScannedAt: previous.scannedAt,
    };
  }
  return {
    result: 'admit',
    ticketId,
    holderName: ticket.holderName,
    ticketTypeName: ticket.ticketTypeName,
    doorName,
    scannedAt: new Date().toISOString(),
  };
}
