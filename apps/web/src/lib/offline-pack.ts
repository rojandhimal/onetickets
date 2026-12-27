import {
  decodeTicketToken,
  type CheckInCountDto,
  type CheckInGuestDto,
  type CheckInScanDto,
  type OfflinePackDto,
  type OfflinePackTicketDto,
  type Session,
} from '@onetickets/shared';

import {
  DOOR_CHANNEL,
  DOOR_CLEAR_KEY,
  doorId,
  markDoorCleared,
  onDoorSignOut,
  readDoorClearMarker,
} from './door-clear-signal';
import {
  clearDoorSyncNotices,
  createDoorSyncNotice,
  finishDoorSyncNotice,
  readDoorSyncNotices,
} from './door-sync-notice';

const DB_NAME = 'onetickets-door';
const DB_VERSION = 2;
const PACK_STORE = 'packs';
const QUEUE_STORE = 'queue';
const META_STORE = 'meta';
const ORDER_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Server clock minus device clock, recorded when the pack was downloaded. */
export type DoorTiming = {
  endsAt?: string | null;
  clockOffsetMs?: number;
  timeZone?: string;
};

type Timing = DoorTiming;

type StoredPack = OfflinePackDto & Timing & { clearing?: string };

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
  /** User who downloaded the pack and recorded this scan (SEC-28). */
  userId?: string;
  clearing?: string;
} & ({ kind?: 'scan'; token: string } | { kind: 'name_search'; ticketId: string });

export type DoorWipe = {
  eventId: string;
  reason: 'ended' | 'legacy';
  unsyncedScans: number;
};

type DoorChange = {
  wipes: DoorWipe[];
  cleared?: boolean;
  clearing?: string;
  /** Set when data was cleared because another user signed in. */
  nextUser?: string;
};

type Meta = {
  id: 'state';
  clearing: string;
  /** User whose door data or count-only notices are on this device. */
  owner?: string;
  sequence: number;
  identityOrder: number;
  identityUser?: string;
  /** Latest applied server response per event, kept briefly after deletion to reject old ones. */
  events: Record<string, { order: number; at: number }>;
};

/** Captured before a request, so a response after sign-out or a newer response is discarded. */
export type DoorRequest = {
  local: number;
  clearing: string;
  order: number;
  marker: string | null;
};

const listeners = new Set<(change: DoorChange) => void>();
let channel: BroadcastChannel | null = null;
let generation = 0;
let knownClearing: string | undefined;
let listening = false;
const uploads = new Set<AbortController>();

function abortUploads(): void {
  for (const controller of uploads) controller.abort();
  uploads.clear();
}

onDoorSignOut(() => {
  generation += 1;
  abortUploads();
});

/** Changes whenever this tab learns that door data was cleared. */
export function doorGeneration(): number {
  return generation;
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

function receiveClear(clearing?: string, nextUser?: string): void {
  if (clearing && clearing === knownClearing) {
    // A storage event may arrive before the broadcast that names the new user.
    if (nextUser) {
      for (const listener of listeners) {
        listener({ wipes: [], cleared: true, clearing, nextUser });
      }
    }
    return;
  }
  if (clearing) knownClearing = clearing;
  generation += 1;
  abortUploads();
  const change: DoorChange = {
    wipes: [],
    cleared: true,
    ...(clearing ? { clearing } : {}),
    ...(nextUser ? { nextUser } : {}),
  };
  for (const listener of listeners) listener(change);
}

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined') return channel;
  if (!listening) {
    listening = true;
    window.addEventListener('storage', (event: StorageEvent) => {
      if (event.key === DOOR_CLEAR_KEY && event.newValue) receiveClear(event.newValue);
    });
  }
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel(DOOR_CHANNEL);
  channel.onmessage = (event: MessageEvent<DoorChange>) => {
    const change = event.data;
    if (!change || !Array.isArray(change.wipes)) return;
    if (change.cleared) {
      receiveClear(change.clearing, change.nextUser);
      return;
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
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let missing = false;
    request.onerror = () => {
      if (missing) resolve(null);
      else reject(request.error ?? new Error('indexedDB open failed'));
    };
    request.onupgradeneeded = (event) => {
      if (existingOnly && event.oldVersion === 0) {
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
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' });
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
  meta: Meta;
  cleared?: string;
  nextUser?: string;
};

/** Runs one atomic read-modify-write over the door database and resolves when it commits. */
async function transact<T>(
  action: (snapshot: Snapshot) => T,
  existingOnly = false,
): Promise<{ value: T; snapshot: Snapshot } | undefined> {
  if (existingOnly && typeof indexedDB === 'undefined') return undefined;
  const db = await openDb(existingOnly);
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    let result: T;
    let failure: unknown;
    let snapshot: Snapshot;
    try {
      const tx = db.transaction([PACK_STORE, QUEUE_STORE, META_STORE], 'readwrite');
      const packStore = tx.objectStore(PACK_STORE);
      const queueStore = tx.objectStore(QUEUE_STORE);
      const metaStore = tx.objectStore(META_STORE);
      const packsRequest = packStore.getAll() as IDBRequest<StoredPack[]>;
      const queueRequest = queueStore.getAll() as IDBRequest<QueuedScan[]>;
      const metaRequest = metaStore.get('state') as IDBRequest<Meta | undefined>;
      let loaded = 0;
      const ready = () => {
        loaded += 1;
        if (loaded < 3) return;
        try {
          const meta: Meta = metaRequest.result ?? {
            id: 'state',
            clearing: doorId(),
            sequence: 0,
            identityOrder: 0,
            events: {},
          };
          const before = JSON.stringify(meta);
          snapshot = {
            packs: packsRequest.result,
            queue: queueRequest.result,
            packStore,
            queueStore,
            meta,
          };
          result = action(snapshot);
          if (!metaRequest.result || JSON.stringify(meta) !== before) metaStore.put(meta);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      packsRequest.onsuccess = ready;
      queueRequest.onsuccess = ready;
      metaRequest.onsuccess = ready;
      tx.oncomplete = () => {
        db.close();
        resolve({ value: result, snapshot });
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

function clearSnapshot(snapshot: Snapshot, clearing = doorId()): string {
  snapshot.packStore.clear();
  snapshot.queueStore.clear();
  snapshot.packs = [];
  snapshot.queue = [];
  snapshot.meta.clearing = clearing;
  delete snapshot.meta.owner;
  delete snapshot.meta.identityUser;
  snapshot.meta.events = {};
  snapshot.cleared = clearing;
  return clearing;
}

function announceClear(clearing: string, nextUser?: string): void {
  knownClearing = clearing;
  generation += 1;
  abortUploads();
  clearDoorSyncNotices();
  markDoorCleared(clearing);
  notify({ wipes: [], cleared: true, clearing, ...(nextUser ? { nextUser } : {}) });
}

/** Detects a clear from another tab even if its broadcast was missed. */
function observe(snapshot: Snapshot | undefined): void {
  if (!snapshot) return;
  const clearing = snapshot.meta.clearing;
  if (knownClearing === undefined) {
    knownClearing = clearing;
  } else if (knownClearing !== clearing) {
    receiveClear(clearing);
  }
}

type Sweep = {
  wipes: DoorWipe[];
  removed: QueuedScan[];
  nextDelay: number | null;
};

function hasOwner(row: { userId?: string }): row is { userId: string } {
  return typeof row.userId === 'string' && row.userId.length > 0;
}

function sweep(snapshot: Snapshot): Sweep {
  const wipes = new Map<string, DoorWipe>();
  const removed: QueuedScan[] = [];
  let nextDelay: number | null = null;
  const packs = new Map(snapshot.packs.map((pack) => [pack.eventId, pack]));

  const mark = (eventId: string, reason: DoorWipe['reason']) => {
    if (!wipes.has(eventId)) {
      wipes.set(eventId, { eventId, reason, unsyncedScans: 0 });
    }
    return wipes.get(eventId)!;
  };
  const schedule = (timing: Timing) => {
    const delay = doorTimeRemaining(timing);
    nextDelay = nextDelay === null ? delay : Math.min(nextDelay, delay);
  };

  for (const pack of snapshot.packs) {
    if (!hasOwner(pack) || isDoorDataExpired(pack)) {
      snapshot.packStore.delete(pack.eventId);
      mark(pack.eventId, hasOwner(pack) && Number.isFinite(endTime(pack)) ? 'ended' : 'legacy');
    } else {
      schedule(pack);
    }
  }
  for (const scan of snapshot.queue) {
    const pack = packs.get(scan.eventId);
    const timing: Timing | undefined = scan.endsAt !== undefined ? scan : (pack ?? scan);
    const unbound =
      !hasOwner(scan) ||
      (pack !== undefined && (!hasOwner(pack) || pack.userId !== scan.userId)) ||
      (pack !== undefined && wipes.has(pack.eventId));
    if (unbound || isDoorDataExpired(timing)) {
      snapshot.queueStore.delete(scan.id);
      const reason =
        wipes.get(scan.eventId)?.reason ??
        (hasOwner(scan) && Number.isFinite(endTime(timing)) ? 'ended' : 'legacy');
      mark(scan.eventId, reason).unsyncedScans += 1;
      removed.push(scan);
    } else if (timing) {
      schedule(timing);
    }
  }
  snapshot.packs = snapshot.packs.filter((pack) => !wipes.has(pack.eventId));
  const removedIds = new Set(removed.map((scan) => scan.id));
  snapshot.queue = snapshot.queue.filter((scan) => !removedIds.has(scan.id));

  const now = Date.now();
  for (const [eventId, entry] of Object.entries(snapshot.meta.events)) {
    if (
      now - entry.at > ORDER_RETENTION_MS &&
      !snapshot.packs.some((pack) => pack.eventId === eventId)
    ) {
      delete snapshot.meta.events[eventId];
    }
  }
  return { wipes: [...wipes.values()], removed, nextDelay };
}

/** Uploads one queued scan. The server is idempotent per clientCheckInId. */
export async function uploadQueuedScan(
  item: QueuedScan,
  target: { organisationId: string; eventId: string } = item,
  signal?: AbortSignal,
): Promise<CheckInScanDto | null> {
  // Never upload a scan whose original user is unknown.
  if (!hasOwner(item)) return null;
  const started = generation;
  const current = await transact(({ meta }) => meta.clearing, true);
  if (!current) return null;
  observe(current.snapshot);
  if (
    started !== generation ||
    signal?.aborted ||
    (item.clearing !== undefined && item.clearing !== current.value) ||
    (current.snapshot.meta.owner !== undefined && current.snapshot.meta.owner !== item.userId)
  ) {
    return null;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  uploads.add(controller);
  try {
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
              ownerUserId: item.userId,
            }
          : {
              token: item.token,
              doorName: item.doorName,
              clientCheckInId: item.clientCheckInId,
              ownerUserId: item.userId,
            },
      ),
      signal: controller.signal,
    });
    if (response.status === 409) {
      const body = (await response.json().catch(() => null)) as { code?: string } | null;
      if (body?.code === 'door_user_changed') await clearDoorDataOf(item.userId);
      return null;
    }
    if (!response.ok) return null;
    const result = (await response.json()) as CheckInScanDto;
    return started === generation ? result : null;
  } finally {
    signal?.removeEventListener('abort', abort);
    uploads.delete(controller);
  }
}

/** After deletion, try once to upload removed scans from memory. Only counts are kept. */
async function syncRemovedScans(scans: QueuedScan[], noticeId: string): Promise<void> {
  const controller = new AbortController();
  uploads.add(controller);
  const started = generation;
  const timeout = setTimeout(() => controller.abort(), 10_000);
  let uploaded = 0;
  try {
    for (const scan of scans) {
      if (controller.signal.aborted || started !== generation) break;
      const result = await uploadQueuedScan(scan, scan, controller.signal);
      if (result?.result === 'admit' || result?.result === 'already_in') uploaded += 1;
    }
  } catch {
    // Best effort only; the data has already left the device.
  } finally {
    clearTimeout(timeout);
    uploads.delete(controller);
    if (started === generation) finishDoorSyncNotice(noticeId, uploaded);
  }
}

async function doorTransaction<T>(
  action: (snapshot: Snapshot) => T,
  existingOnly = false,
): Promise<{ value: T | undefined; nextDelay: number | null }> {
  const started = generation;
  let swept: Sweep = { wipes: [], removed: [], nextDelay: null };
  const committed = await transact((snapshot) => {
    swept = sweep(snapshot);
    const result = action(snapshot);
    return result;
  }, existingOnly);
  if (committed?.snapshot.cleared) {
    announceClear(committed.snapshot.cleared, committed.snapshot.nextUser);
    // The previous user's removed scans are not uploaded or shown to the next user.
    return { value: committed.value, nextDelay: swept.nextDelay };
  }
  observe(committed?.snapshot);
  if (swept.wipes.length > 0) {
    let noticeId: string | null = null;
    const uploading = typeof navigator !== 'undefined' && navigator.onLine;
    if (swept.removed.length > 0 && started === generation && typeof window !== 'undefined') {
      noticeId = createDoorSyncNotice(swept.removed.length, uploading);
    }
    notify({ wipes: swept.wipes });
    if (noticeId && uploading) void syncRemovedScans(swept.removed, noticeId);
  }
  if (committed) await forgetUnusedOwner(committed.snapshot);
  return { value: committed?.value, nextDelay: swept.nextDelay };
}

/** Removes the stored owner once neither door data nor notices remain. */
async function forgetUnusedOwner(snapshot: Snapshot): Promise<void> {
  if (
    (!snapshot.meta.owner && !snapshot.meta.identityUser) ||
    snapshot.packs.length > 0 ||
    snapshot.queue.length > 0
  ) {
    return;
  }
  if (uploads.size > 0) return;
  if (typeof window !== 'undefined' && readDoorSyncNotices().length > 0) return;
  await transact((current) => {
    if (
      current.meta.clearing === snapshot.meta.clearing &&
      current.packs.length === 0 &&
      current.queue.length === 0 &&
      uploads.size === 0 &&
      (typeof window === 'undefined' || readDoorSyncNotices().length === 0)
    ) {
      delete current.meta.owner;
      delete current.meta.identityUser;
    }
  }, true);
}

/** Deletes every ended event's pack and queued scans. Returns the delay to the next expiry. */
export async function wipeExpiredDoorData(): Promise<number | null> {
  // Remove expired count-only notices even when the next visit is not a door screen.
  if (typeof window !== 'undefined') readDoorSyncNotices();
  const { nextDelay } = await doorTransaction(() => undefined, true);
  return nextDelay;
}

/** Starts tracking a server request. Returns null when there is no door database. */
export async function beginDoorRequest(create = false): Promise<DoorRequest | null> {
  getChannel();
  const local = generation;
  const marker = readDoorClearMarker();
  const committed = await transact(({ meta }) => {
    meta.sequence += 1;
    return { clearing: meta.clearing, order: meta.sequence };
  }, !create);
  if (!committed) return null;
  observe(committed.snapshot);
  return { local, ...committed.value, marker };
}

function requestInvalid(snapshot: Snapshot, request: DoorRequest): boolean {
  return (
    request.local !== generation ||
    request.clearing !== snapshot.meta.clearing ||
    request.marker !== readDoorClearMarker()
  );
}

function staleOrder(snapshot: Snapshot, eventId: string, request?: DoorRequest): boolean {
  if (!request) return false;
  const previous = snapshot.meta.events[eventId];
  return previous !== undefined && request.order < previous.order;
}

function recordOrder(snapshot: Snapshot, eventId: string, request?: DoorRequest): void {
  if (!request) return;
  snapshot.meta.events[eventId] = { order: request.order, at: Date.now() };
}

/** Clears data belonging to anyone other than userId. Returns true if it cleared. */
function applyUser(snapshot: Snapshot, userId: string, request?: DoorRequest): boolean | null {
  if (request && request.order < snapshot.meta.identityOrder) {
    // Parallel requests for the same user are independent; only their event order matters.
    if (snapshot.meta.identityUser !== userId) return null;
  }
  const foreign =
    (snapshot.meta.owner !== undefined && snapshot.meta.owner !== userId) ||
    snapshot.packs.some((pack) => pack.userId !== userId) ||
    snapshot.queue.some((scan) => scan.userId !== userId);
  if (foreign) {
    clearSnapshot(snapshot);
    snapshot.nextUser = userId;
  }
  if (request) {
    snapshot.meta.identityOrder = Math.max(snapshot.meta.identityOrder, request.order);
    snapshot.meta.identityUser = userId;
  }
  return foreign;
}

/** Clears door data left by another user on this device. */
export async function ensureDoorUser(userId: string): Promise<boolean> {
  getChannel();
  const committed = await transact((snapshot) => {
    const foreign = applyUser(snapshot, userId);
    if (snapshot.meta.identityUser !== undefined || foreign) {
      snapshot.meta.identityUser = userId;
    }
    return foreign === true;
  }, true);
  if (!committed) return false;
  if (committed.snapshot.cleared)
    announceClear(committed.snapshot.cleared, committed.snapshot.nextUser);
  else observe(committed.snapshot);
  return committed.value;
}

async function clearDoorDataOf(userId: string): Promise<void> {
  const committed = await transact((snapshot) => {
    if (
      snapshot.meta.owner === userId ||
      snapshot.packs.some((pack) => pack.userId === userId) ||
      snapshot.queue.some((scan) => scan.userId === userId)
    ) {
      clearSnapshot(snapshot);
    }
  }, true);
  if (committed?.snapshot.cleared)
    announceClear(committed.snapshot.cleared, committed.snapshot.nextUser);
}

function scanTicketId(scan: QueuedScan): string | null {
  if (scan.kind === 'name_search') return scan.ticketId;
  return decodeTicketToken(scan.token)?.ticketId ?? null;
}

/** Saves a downloaded pack. Returns false when the event has ended or the device was cleared. */
export async function saveOfflinePack(
  pack: OfflinePackDto,
  started: number | DoorRequest = generation,
): Promise<boolean> {
  const stored = pack as StoredPack;
  const { value } = await doorTransaction((snapshot) => {
    const { packStore, queueStore, queue, meta } = snapshot;
    const request = typeof started === 'object' ? started : undefined;
    if (request ? requestInvalid(snapshot, request) : started !== generation) return false;
    if (!hasOwner(stored)) return false;
    if (staleOrder(snapshot, pack.eventId, request)) return false;
    if (applyUser(snapshot, stored.userId, request) === null) return false;
    recordOrder(snapshot, pack.eventId, request);
    if (isDoorDataExpired(stored)) {
      packStore.delete(pack.eventId);
      return false;
    }
    const previous = snapshot.packs.find((row) => row.eventId === pack.eventId);
    const checkIns = [...stored.checkIns];
    // Keep offline check-ins that are still waiting to upload.
    if (previous && previous.userId === stored.userId) {
      const pending = new Set(
        queue
          .filter((scan) => scan.eventId === pack.eventId)
          .map(scanTicketId)
          .filter((id): id is string => id !== null),
      );
      for (const checkIn of previous.checkIns) {
        if (
          pending.has(checkIn.ticketId) &&
          !checkIns.some((row) => row.ticketId === checkIn.ticketId)
        ) {
          checkIns.push(checkIn);
        }
      }
    }
    meta.owner = stored.userId;
    const saved: StoredPack = {
      ...stored,
      checkIns,
      clockOffsetMs: stored.clockOffsetMs ?? 0,
      clearing: meta.clearing,
    };
    packStore.put(saved);
    snapshot.packs = [...snapshot.packs.filter((row) => row.eventId !== pack.eventId), saved];
    for (const scan of queue) {
      if (scan.eventId === pack.eventId && scan.userId === stored.userId) {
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

export async function loadOfflinePack(
  eventId: string,
  userId?: string,
): Promise<OfflinePackDto | null> {
  if (userId) await ensureDoorUser(userId);
  const { value } = await doorTransaction(
    ({ packs }) => packs.find((pack) => pack.eventId === eventId) ?? null,
    true,
  );
  return value ?? null;
}

export async function clearOfflinePacks(existingOnly = false): Promise<void> {
  getChannel();
  const clearing = doorId();
  generation += 1;
  abortUploads();
  clearDoorSyncNotices();
  let committedClear = false;
  try {
    const committed = await transact((snapshot) => {
      clearSnapshot(snapshot, clearing);
    }, existingOnly);
    committedClear = committed !== undefined;
  } finally {
    clearDoorSyncNotices();
    if (committedClear || !existingOnly) {
      knownClearing = clearing;
      markDoorCleared(clearing);
      notify({ wipes: [], cleared: true, clearing });
    }
  }
}

/**
 * Records an offline admit and its queued upload together. Refuses when the event has ended or
 * the pack is no longer on the device (sign-out or another tab's cleanup). Merges the check-in
 * into the currently stored pack, which another tab may have downloaded again.
 */
export async function recordOfflineScan(pack: OfflinePackDto, scan: QueuedScan): Promise<boolean> {
  const caller = pack as StoredPack;
  const { value } = await doorTransaction(({ packs, packStore, queueStore, meta, queue }) => {
    const current = packs.find((row) => row.eventId === pack.eventId);
    if (
      !current ||
      scan.eventId !== pack.eventId ||
      scan.organisationId !== current.organisationId ||
      isDoorDataExpired(current) ||
      isDoorDataExpired(caller) ||
      !hasOwner(current) ||
      (caller.userId !== undefined && caller.userId !== current.userId) ||
      (caller.clearing !== undefined && caller.clearing !== meta.clearing) ||
      (current.clearing !== undefined && current.clearing !== meta.clearing)
    ) {
      return false;
    }
    const ticketId = scanTicketId(scan);
    const ticket = current.tickets.find((row) => row.ticketId === ticketId);
    if (ticket?.revoked) return false;
    if (ticketId && current.checkIns.some((row) => row.ticketId === ticketId)) return false;

    const checkIns = [...current.checkIns];
    const added = ticketId
      ? pack.checkIns.filter((row) => row.ticketId === ticketId)
      : pack.checkIns;
    for (const checkIn of added) {
      if (!checkIns.some((row) => row.ticketId === checkIn.ticketId)) checkIns.push(checkIn);
    }
    packStore.put({ ...current, checkIns } satisfies StoredPack);
    queueStore.put({
      ...scan,
      userId: current.userId,
      clearing: meta.clearing,
      endsAt: current.endsAt,
      clockOffsetMs: current.clockOffsetMs ?? 0,
    } satisfies QueuedScan);
    queue.push(scan);
    return true;
  });
  if (value) notify({ wipes: [] });
  return value ?? false;
}

export type DoorTimingResult = 'applied' | 'stale' | 'cleared';

/** Applies the current event end reported by the server, in case the organiser changed it. */
export async function updateDoorEventEnd(
  organisationId: string,
  eventId: string,
  endsAt: string | null,
  clockOffsetMs: number,
  request?: DoorRequest,
  details?: { userId?: string; timeZone?: string },
): Promise<DoorTimingResult> {
  let changed = false;
  const { value } = await doorTransaction((snapshot): DoorTimingResult => {
    if (request && requestInvalid(snapshot, request)) return 'cleared';
    if (details?.userId) {
      const foreign = applyUser(snapshot, details.userId, request);
      if (foreign === null) return 'stale';
      if (foreign) return 'cleared';
    }
    if (staleOrder(snapshot, eventId, request)) return 'stale';
    recordOrder(snapshot, eventId, request);
    const pack = snapshot.packs.find(
      (row) => row.eventId === eventId && row.organisationId === organisationId,
    );
    if (!pack) return 'applied';
    const timing = {
      endsAt,
      clockOffsetMs,
      ...(details?.timeZone ? { timeZone: details.timeZone } : {}),
    };
    const expired = isDoorDataExpired(timing);
    const meaningful =
      pack.endsAt !== endsAt ||
      Math.abs((pack.clockOffsetMs ?? 0) - clockOffsetMs) >= 5_000 ||
      expired ||
      (details?.timeZone !== undefined && pack.timeZone !== details.timeZone);
    // Persist small clock corrections too, so the screen and storage agree on the end.
    snapshot.packStore.put({ ...pack, ...timing });
    for (const scan of snapshot.queue) {
      if (scan.eventId === eventId) {
        snapshot.queueStore.put({ ...scan, endsAt, clockOffsetMs });
      }
    }
    changed = meaningful;
    return 'applied';
  }, true);
  if (changed) {
    // Delete immediately if the new end has passed, and reschedule other timers.
    await wipeExpiredDoorData();
    notify({ wipes: [] });
  }
  return value ?? 'applied';
}

/** True only when neither the event's pack nor any of its queued scans remain on the device. */
export async function confirmDoorDataDeleted(eventId: string): Promise<boolean> {
  const committed = await doorTransaction(
    ({ packs, queue }) =>
      !packs.some((pack) => pack.eventId === eventId) &&
      !queue.some((scan) => scan.eventId === eventId),
    true,
  );
  return committed.value ?? true;
}

/**
 * Checks an ended screen's event. Retries an end time that could not be saved, and reports an
 * extension when another tab stored a later end that is still in the future.
 */
export async function checkEndedDoorData(
  eventId: string,
  organisationId?: string,
  known?: DoorTiming | null,
  pending = false,
): Promise<'deleted' | 'extended'> {
  if (organisationId && known && isDoorDataExpired(known)) {
    const stored = (await loadOfflinePack(eventId)) as StoredPack | null;
    if (
      stored &&
      stored.organisationId === organisationId &&
      (pending || stored.endsAt === known.endsAt)
    ) {
      await updateDoorEventEnd(
        organisationId,
        eventId,
        known.endsAt ?? null,
        known.clockOffsetMs ?? 0,
      );
    }
  }
  if (await confirmDoorDataDeleted(eventId)) return 'deleted';
  const remaining = await loadOfflinePack(eventId);
  if (remaining && !isDoorDataExpired(remaining)) return 'extended';
  if (await confirmDoorDataDeleted(eventId)) return 'deleted';
  throw new Error('Door data remains on this device.');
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
  notify({ wipes: [] });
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
  expectedUserId?: string,
): Promise<OfflinePackDto | null> {
  getChannel();
  const started = await beginDoorRequest(true);
  if (!started || started.local !== generation) return null;
  const response = await fetch(
    `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/pack`,
    { cache: 'no-store' },
  );
  if (!response.ok) return null;
  const pack = (await response.json()) as OfflinePackDto;
  if (started.local !== generation) return null;
  if (!hasOwner(pack)) return null;
  if (expectedUserId && pack.userId !== expectedUserId) {
    await ensureDoorUser(pack.userId!);
    return null;
  }
  const stored: StoredPack = {
    ...pack,
    clockOffsetMs: doorClockOffset(pack.downloadedAt),
    clearing: started.clearing,
  };
  if (isDoorDataExpired(stored)) {
    const updated = await updateDoorEventEnd(
      organisationId,
      eventId,
      stored.endsAt ?? null,
      stored.clockOffsetMs ?? 0,
      started,
      { userId: pack.userId },
    );
    if (updated === 'cleared') return null;
    if (updated === 'stale') return null;
    if (Number.isFinite(endTime(stored))) throw new DoorEventEndedError();
    return null;
  }
  const saved = await saveOfflinePack(stored, started);
  if (!saved) {
    // A newer response may have updated the event while this download was in flight.
    const current = (await loadOfflinePack(eventId)) as StoredPack | null;
    if (
      current &&
      current.userId === pack.userId &&
      current.clearing === started.clearing &&
      started.local === generation
    ) {
      const newer = await transact(({ meta }) => {
        const entry = meta.events[eventId];
        return entry !== undefined && entry.order > started.order;
      }, true);
      if (newer?.value) return current;
    }
    return null;
  }
  // Return what was stored, including a new clearing generation if another user's data was removed.
  const current = (await loadOfflinePack(eventId)) as StoredPack | null;
  if (!current || current.userId !== pack.userId) return null;
  return current;
}

/** Refreshes the signed-in user and the end times of every stored pack, on any page. */
export async function refreshStoredDoorData(): Promise<void> {
  getChannel();
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const state = await transact(
    ({ packs, queue, meta }) => ({
      packs: packs.map((pack) => ({
        organisationId: pack.organisationId,
        eventId: pack.eventId,
      })),
      hasData: packs.length > 0 || queue.length > 0 || meta.owner !== undefined,
    }),
    true,
  );
  if (!state?.value.hasData) return;

  let checkSession = state.value.packs.length === 0;
  await Promise.all(
    state.value.packs.map(async ({ organisationId, eventId }) => {
      try {
        const request = await beginDoorRequest(false);
        if (!request) return;
        const response = await fetch(
          `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins`,
          { cache: 'no-store' },
        );
        if (!response.ok) {
          if ([401, 403, 404].includes(response.status)) checkSession = true;
          return;
        }
        const body = (await response.json()) as CheckInCountDto;
        if (typeof body.endsAt === 'string' || body.endsAt === null) {
          await updateDoorEventEnd(
            organisationId,
            eventId,
            body.endsAt,
            doorClockOffset(body.serverTime),
            request,
            { userId: body.userId, timeZone: body.timeZone },
          );
        } else if (body.userId) {
          await applySessionUser(body.userId, request);
        }
      } catch {
        // Offline or storage unavailable; the stored end time still deletes the data.
      }
    }),
  );
  if (checkSession) {
    try {
      const request = await beginDoorRequest(false);
      if (!request) return;
      const response = await fetch('/api/me', { cache: 'no-store' });
      if (!response.ok) return;
      const session = (await response.json()) as Session;
      if (typeof session?.user?.id === 'string') {
        await applySessionUser(session.user.id, request);
      }
    } catch {
      // Try again on the next visit or reconnection.
    }
  }
}

async function applySessionUser(userId: string, request: DoorRequest): Promise<void> {
  const committed = await transact((snapshot) => {
    if (requestInvalid(snapshot, request)) return;
    applyUser(snapshot, userId, request);
  }, true);
  if (committed?.snapshot.cleared)
    announceClear(committed.snapshot.cleared, committed.snapshot.nextUser);
  else observe(committed?.snapshot);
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
