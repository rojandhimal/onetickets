import {
  can,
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
import { clearDoorPick } from './door-pick';
import {
  clearDoorSyncNotices,
  clearLegacyDoorSyncNotices,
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
/**
 * Marks a clearing generation caused by an ended session. The id already reaches every tab, by
 * broadcast, storage event or the next database read, so the reason always travels with it.
 */
const SESSION_ENDED = 'session-ended:';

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

/** A server end time and the request that reported it, kept in memory until it is saved. */
export type DoorServerTiming = DoorTiming & { request?: DoorRequest | null };

export type DoorWipe = {
  eventId: string;
  reason: 'ended' | 'legacy' | 'access_removed';
  unsyncedScans: number;
};

type DoorChange = {
  wipes: DoorWipe[];
  cleared?: boolean;
  clearing?: string;
  /** Set when data was cleared because another user signed in. */
  nextUser?: string;
  /** Set when data was cleared because the session expired or was revoked. */
  sessionEnded?: boolean;
  /** Organisation the signed-in user can no longer access. */
  accessRemoved?: string;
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
  events: Record<string, EventOrder>;
  /** Organisations whose access was removed, to reject downloads started before that. */
  deniedOrganisations?: Record<string, { order: number; at: number }>;
};

type EventOrder = {
  order: number;
  at: number;
  /** Latest applied full download. Timing-only responses don't replace downloaded content. */
  packOrder?: number;
  timing?: { endsAt: string | null; clockOffsetMs: number; timeZone?: string };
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

function endedBySession(clearing: string | undefined): boolean {
  return clearing?.startsWith(SESSION_ENDED) ?? false;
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
    ...(endedBySession(clearing) ? { sessionEnded: true } : {}),
  };
  // The choice is also kept per tab, so every tab forgets its own.
  if (change.sessionEnded) clearDoorPick();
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
    if (change.accessRemoved) clearDoorPick(change.accessRemoved);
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
  delete snapshot.meta.deniedOrganisations;
  snapshot.cleared = clearing;
  return clearing;
}

function announceClear(clearing: string, nextUser?: string): void {
  const sessionEnded = endedBySession(clearing);
  knownClearing = clearing;
  generation += 1;
  abortUploads();
  // Counts belong to the user whose session ended, who still needs to read them (SEC-31).
  if (sessionEnded) clearDoorPick();
  else clearDoorSyncNotices();
  markDoorCleared(clearing);
  notify({
    wipes: [],
    cleared: true,
    clearing,
    ...(nextUser ? { nextUser } : {}),
    ...(sessionEnded ? { sessionEnded } : {}),
  });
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
  for (const [organisationId, entry] of Object.entries(snapshot.meta.deniedOrganisations ?? {})) {
    if (now - entry.at > ORDER_RETENTION_MS) {
      delete snapshot.meta.deniedOrganisations![organisationId];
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

  const uploadRequest = await beginDoorRequest(false).catch(() => null);
  if (started !== generation || signal?.aborted) return null;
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
    if (!response.ok) {
      if ([401, 403, 404].includes(response.status)) {
        await handleDoorAccessFailure(
          response,
          target.organisationId,
          uploadRequest,
          target.eventId,
        ).catch(() => undefined);
      }
      return null;
    }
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
    // Does nothing if a sign-out or another user removed the notice. If the session ended during
    // the upload, the notice stays and shows what is missing.
    finishDoorSyncNotice(noticeId, uploaded);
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

export type QueuedDoorScans = {
  count: number;
  /** The scanner with the most waiting check-ins, where they can be synced. */
  scanner: { organisationId: string; eventId: string; doorName: string } | null;
};

/** Counts queued check-ins across events before a voluntary sign-out. */
export async function queuedDoorScans(): Promise<QueuedDoorScans> {
  const { value } = await doorTransaction(({ queue }) => {
    const perEvent = new Map<string, number>();
    let top: QueuedScan | undefined;
    for (const scan of queue) {
      const n = (perEvent.get(scan.eventId) ?? 0) + 1;
      perEvent.set(scan.eventId, n);
      if (!top || n > perEvent.get(top.eventId)!) top = scan;
    }
    return {
      count: queue.length,
      scanner: top
        ? { organisationId: top.organisationId, eventId: top.eventId, doorName: top.doorName }
        : null,
    };
  }, true);
  return value ?? { count: 0, scanner: null };
}

/** Runs one queue upload at a time across tabs. Returns false if another tab is uploading. */
export async function withDoorUploadLock(task: () => Promise<void>): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) {
    await task();
    return true;
  }
  return locks.request('onetickets-door-upload', { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await task();
    return true;
  });
}

/** Deletes every ended event's pack and queued scans. Returns the delay to the next expiry. */
export async function wipeExpiredDoorData(): Promise<number | null> {
  clearLegacyDoorSyncNotices();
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

function latestPackOrder(entry: EventOrder | undefined): number {
  if (!entry) return 0;
  // Metadata written by SEC-28 doesn't distinguish downloads from timing updates.
  return entry.packOrder ?? (entry.timing ? 0 : entry.order);
}

function organisationDenied(snapshot: Snapshot, organisationId: string, request?: DoorRequest) {
  const denied = snapshot.meta.deniedOrganisations?.[organisationId];
  return request !== undefined && denied !== undefined && request.order < denied.order;
}

function recordOrder(
  snapshot: Snapshot,
  eventId: string,
  request: DoorRequest | undefined,
  kind: 'pack' | 'timing',
  timing: Timing,
): void {
  if (!request) return;
  const previous = snapshot.meta.events[eventId];
  const newerPrevious = previous !== undefined && previous.order > request.order;
  snapshot.meta.events[eventId] = {
    order: Math.max(previous?.order ?? 0, request.order),
    at: Date.now(),
    packOrder: kind === 'pack' ? request.order : latestPackOrder(previous),
    timing:
      newerPrevious && previous.timing
        ? previous.timing
        : {
            endsAt: timing.endsAt ?? null,
            clockOffsetMs: timing.clockOffsetMs ?? 0,
            ...(timing.timeZone ? { timeZone: timing.timeZone } : {}),
          },
  };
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
  clearLegacyDoorSyncNotices();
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
  let stored = pack as StoredPack;
  const { value } = await doorTransaction((snapshot) => {
    const { packStore, queueStore, queue, meta } = snapshot;
    const request = typeof started === 'object' ? started : undefined;
    if (request ? requestInvalid(snapshot, request) : started !== generation) return false;
    if (!hasOwner(stored)) return false;
    const userId = stored.userId;
    if (organisationDenied(snapshot, pack.organisationId, request)) return false;
    const latest = meta.events[pack.eventId];
    if (request && latest && request.order < latest.order) {
      // A newer download wins entirely. A newer timing-only response keeps this download's
      // tickets and check-ins, with the newer end time.
      if (request.order < latestPackOrder(latest)) return false;
      // The API sends no tickets once an event has ended. If it has since been extended, that
      // empty list says nothing about the event, so it must not replace a good pack.
      if (isDoorDataExpired(stored) || (stored.tickets.length === 0 && stored.keys.length === 0)) {
        return false;
      }
      const current = snapshot.packs.find((row) => row.eventId === pack.eventId);
      const timing =
        latest.timing ??
        (current
          ? {
              endsAt: current.endsAt ?? null,
              clockOffsetMs: current.clockOffsetMs ?? 0,
              ...(current.timeZone ? { timeZone: current.timeZone } : {}),
            }
          : undefined);
      if (!timing) return false;
      stored = {
        ...stored,
        endsAt: timing.endsAt,
        clockOffsetMs: timing.clockOffsetMs,
        ...(timing.timeZone ? { timeZone: timing.timeZone } : {}),
      };
    }
    if (applyUser(snapshot, userId, request) === null) return false;
    recordOrder(snapshot, pack.eventId, request, 'pack', stored);
    if (isDoorDataExpired(stored)) {
      packStore.delete(pack.eventId);
      return false;
    }
    const previous = snapshot.packs.find((row) => row.eventId === pack.eventId);
    const checkIns = [...stored.checkIns];
    // Keep offline check-ins that are still waiting to upload.
    if (previous && previous.userId === userId) {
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
    meta.owner = userId;
    const saved: StoredPack = {
      ...stored,
      checkIns,
      clockOffsetMs: stored.clockOffsetMs ?? 0,
      clearing: meta.clearing,
    };
    packStore.put(saved);
    snapshot.packs = [...snapshot.packs.filter((row) => row.eventId !== pack.eventId), saved];
    for (const scan of queue) {
      if (scan.eventId === pack.eventId && scan.userId === userId) {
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
    ({ packs }) =>
      packs.find((pack) => pack.eventId === eventId && (!userId || pack.userId === userId)) ?? null,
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
    if (organisationDenied(snapshot, organisationId, request)) return 'stale';
    if (details?.userId) {
      const foreign = applyUser(snapshot, details.userId, request);
      if (foreign === null) return 'stale';
      if (foreign) return 'cleared';
    }
    if (staleOrder(snapshot, eventId, request)) return 'stale';
    recordOrder(snapshot, eventId, request, 'timing', {
      endsAt,
      clockOffsetMs,
      ...(details?.timeZone ? { timeZone: details.timeZone } : {}),
    });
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
  known?: DoorServerTiming | null,
  pending = false,
): Promise<'deleted' | 'extended'> {
  if (organisationId && known && isDoorDataExpired(known)) {
    const stored = (await loadOfflinePack(eventId)) as StoredPack | null;
    if (
      stored &&
      stored.organisationId === organisationId &&
      (pending || stored.endsAt === known.endsAt)
    ) {
      // The original request's order is checked in the write transaction, so a retry can't
      // overwrite an extension that another tab stored afterwards.
      if (pending && !known.request) {
        // Without the original order, only delete when storage already agrees it has ended.
        if (stored.endsAt === known.endsAt) {
          await updateDoorEventEnd(
            organisationId,
            eventId,
            known.endsAt ?? null,
            known.clockOffsetMs ?? 0,
          );
        }
      } else {
        await updateDoorEventEnd(
          organisationId,
          eventId,
          known.endsAt ?? null,
          known.clockOffsetMs ?? 0,
          known.request ?? undefined,
        );
      }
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
  retried = false,
): Promise<OfflinePackDto | null> {
  getChannel();
  const started = await beginDoorRequest(true);
  if (!started || started.local !== generation) return null;
  const response = await fetch(
    `/api/organisations/${encodeURIComponent(organisationId)}/events/${encodeURIComponent(eventId)}/check-ins/pack`,
    { cache: 'no-store' },
  );
  if (!response.ok) {
    await handleDoorAccessFailure(response, organisationId, started, eventId).catch(
      () => undefined,
    );
    return null;
  }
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
    if (updated !== 'stale') {
      if (Number.isFinite(endTime(stored))) throw new DoorEventEndedError();
      return null;
    }
    // A newer response has a different end time, so the event was probably extended while this
    // download was in flight. This response has no tickets: ask once for a new one.
    return retried ? null : fetchOfflinePack(organisationId, eventId, expectedUserId, true);
  }
  const saved = await saveOfflinePack(stored, started);
  if (!saved) {
    // Only a newer full download can stand in for this one.
    const current = (await loadOfflinePack(eventId)) as StoredPack | null;
    if (
      current &&
      current.userId === pack.userId &&
      current.clearing === started.clearing &&
      started.local === generation
    ) {
      const newer = await transact(({ meta }) => {
        return latestPackOrder(meta.events[eventId]) > started.order;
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
          if (response.status === 404 && (await errorCode(response)) === 'not_a_member') {
            await clearOrganisationDoorData(organisationId, request, eventId);
          } else if ([401, 403, 404].includes(response.status)) {
            checkSession = true;
          }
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
      await checkDoorSession();
    } catch {
      // Try again on the next visit or reconnection.
    }
  }
}

/** The API's stable error code, or null for any other body, such as a proxy's own error page. */
async function errorCode(response: Response): Promise<string | null> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === 'string' ? body.code : null;
}

/** Tells only this tab, when there is nothing left to delete. */
function notifyLocally(change: DoorChange): void {
  for (const listener of listeners) listener(change);
}

/**
 * Deletes all door data after the API confirmed that no session exists. Only a count of the
 * unsynced check-ins stays, with the owner's id, so the same user sees it after signing in again
 * and anyone else's sign-in removes it.
 */
async function clearRevokedSession(request: DoorRequest | null): Promise<void> {
  if (!request) {
    clearDoorPick();
    notifyLocally({ wipes: [], cleared: true, sessionEnded: true });
    return;
  }
  let lost = 0;
  const committed = await transact((snapshot) => {
    const { packs, queue, meta } = snapshot;
    if (requestInvalid(snapshot, request)) return 'ignored';
    const latest = Math.max(
      meta.identityOrder,
      ...Object.values(meta.events).map((entry) => entry.order),
    );
    // A newer response already confirmed a signed-in user.
    if (request.order < latest) return 'ignored';
    if (packs.length === 0 && queue.length === 0 && endedBySession(meta.clearing)) return 'done';
    lost = queue.length;
    const owner = meta.owner ?? [...packs, ...queue].find(hasOwner)?.userId;
    clearSnapshot(snapshot, `${SESSION_ENDED}${doorId()}`);
    if (owner) meta.owner = owner;
    return 'cleared';
  }, true);
  if (!committed || committed.value === 'ignored') return;
  if (committed.value === 'done') {
    observe(committed.snapshot);
    clearDoorPick();
    notifyLocally({ wipes: [], cleared: true, sessionEnded: true });
    return;
  }
  // Before telling any screen, so the count is there when it shows the reason.
  if (lost > 0) createDoorSyncNotice(lost, false, 'session_ended');
  announceClear(committed.snapshot.cleared!);
  // Removes the owner's id straight away if there is no notice to keep it for.
  await wipeExpiredDoorData().catch(() => undefined);
}

/** Removes one organisation's door data after the user loses access to it, keeping a count. */
async function clearOrganisationDoorData(
  organisationId: string,
  request: DoorRequest | null,
  eventId?: string,
): Promise<void> {
  if (!request) {
    clearDoorPick(organisationId);
    notifyLocally({ wipes: [], accessRemoved: organisationId });
    return;
  }
  let lost = 0;
  let confirmedSince = false;
  const committed = await transact((snapshot) => {
    if (requestInvalid(snapshot, request)) return null;
    const packs = snapshot.packs.filter((pack) => pack.organisationId === organisationId);
    const queue = snapshot.queue.filter((scan) => scan.organisationId === organisationId);
    const ids = new Set([...packs, ...queue].map((row) => row.eventId));
    if (eventId) ids.add(eventId);
    const previous = snapshot.meta.deniedOrganisations?.[organisationId]?.order ?? 0;
    snapshot.meta.deniedOrganisations = {
      ...snapshot.meta.deniedOrganisations,
      [organisationId]: { order: Math.max(previous, request.order), at: Date.now() },
    };
    const wipes: DoorWipe[] = [];
    for (const id of ids) {
      const latest = snapshot.meta.events[id];
      // A newer successful response confirmed access to this event.
      if (latest && latest.order > request.order) {
        confirmedSince = true;
        continue;
      }
      const pack = packs.find((row) => row.eventId === id);
      const scans = queue.filter((row) => row.eventId === id);
      if (pack) snapshot.packStore.delete(id);
      for (const scan of scans) snapshot.queueStore.delete(scan.id);
      snapshot.meta.events[id] = {
        order: request.order,
        at: Date.now(),
        packOrder: request.order,
        timing: { endsAt: null, clockOffsetMs: 0 },
      };
      lost += scans.length;
      wipes.push({ eventId: id, reason: 'access_removed', unsyncedScans: scans.length });
    }
    return wipes;
  }, true);
  if (!committed?.value) return;
  observe(committed.snapshot);
  if (lost > 0) createDoorSyncNotice(lost, false, 'access_removed');
  if (committed.value.length > 0) abortUploads();
  if (!confirmedSince) clearDoorPick(organisationId);
  if (committed.value.length > 0 || !confirmedSince) {
    notify({
      wipes: committed.value,
      ...(confirmedSince ? {} : { accessRemoved: organisationId }),
    });
  }
  await wipeExpiredDoorData().catch(() => undefined);
}

/**
 * Handles responses that can mean the session ended or access was removed. Nothing is deleted on
 * the strength of the status alone: the API's own error code or `/api/me` must confirm it, so a
 * proxy or captive portal can't wipe the phone. Network errors and server failures keep the data.
 */
export async function handleDoorAccessFailure(
  response: Response,
  organisationId: string,
  request: DoorRequest | null,
  eventId?: string,
): Promise<void> {
  if (![401, 403, 404].includes(response.status)) return;
  if (response.status === 404 && (await errorCode(response)) === 'not_a_member') {
    await clearOrganisationDoorData(
      organisationId,
      request ?? (await beginDoorRequest(false)),
      eventId,
    );
    return;
  }
  await checkDoorSession(organisationId);
}

/** Asks the API who is signed in and what they can scan, and deletes what they can't keep. */
async function checkDoorSession(organisationId?: string): Promise<void> {
  const request = await beginDoorRequest(false);
  const response = await fetch('/api/me', { cache: 'no-store', redirect: 'error' });
  if (response.status === 401) {
    if ((await errorCode(response)) === 'not_signed_in') await clearRevokedSession(request);
    return;
  }
  if (!response.ok) return;
  const session = (await response.json()) as Session;
  if (typeof session?.user?.id !== 'string') return;
  if (request) await applySessionUser(session.user.id, request);
  if (!Array.isArray(session.organisations)) return;
  const state = await transact(
    ({ packs, queue }) => [...packs, ...queue].map((row) => row.organisationId),
    true,
  );
  const ids = new Set(state?.value);
  if (organisationId) ids.add(organisationId);
  for (const id of ids) {
    const organisation = session.organisations.find((row) => row.id === id);
    if (!organisation || !can(organisation.role, 'scanTickets')) {
      await clearOrganisationDoorData(id, request);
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
