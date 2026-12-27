import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearOfflinePacks,
  DoorEventEndedError,
  fetchOfflinePack,
  listQueuedScans,
  loadOfflinePack,
  recordOfflineScan,
  saveOfflinePack,
  subscribeDoorChanges,
  updateDoorEventEnd,
  wipeExpiredDoorData,
  type QueuedScan,
} from './offline-pack';

const ORG = '33333333-3333-4333-8333-333333333333';
const START = Date.parse('2027-01-10T08:00:00.000Z');
const END = START + 60 * 60 * 1000;

function makePack(eventId = 'event-a', end = END): OfflinePackDto {
  return {
    organisationId: ORG,
    userId: '44444444-4444-4444-8444-444444444444',
    eventId,
    downloadedAt: new Date(Date.now()).toISOString(),
    endsAt: new Date(end).toISOString(),
    keys: [],
    tickets: [
      {
        ticketId: '22222222-2222-4222-8222-222222222222',
        ref: 'ABCD1234',
        holderName: 'Alex Example',
        maskedEmail: 'a•••@example.test',
        ticketTypeName: 'General',
        keyId: null,
        signature: null,
        revoked: false,
      },
    ],
    checkIns: [],
  };
}

function makeScan(eventId = 'event-a'): QueuedScan {
  return {
    id: `scan-${eventId}`,
    organisationId: ORG,
    userId: '44444444-4444-4444-8444-444444444444',
    eventId,
    doorName: 'Main door',
    clientCheckInId: `client-${eventId}`,
    queuedAt: new Date(Date.now()).toISOString(),
    kind: 'name_search',
    ticketId: '22222222-2222-4222-8222-222222222222',
  };
}

function raw<T>(
  store: 'packs' | 'queue',
  mode: IDBTransactionMode,
  action: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('onetickets-door', 2);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('packs')) {
        db.createObjectStore('packs', { keyPath: 'eventId' });
      }
      if (!db.objectStoreNames.contains('queue')) {
        db.createObjectStore('queue', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'id' });
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(store, mode);
      const request = action(tx.objectStore(store));
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  setOnline(false);
  await clearOfflinePacks();
});

afterEach(async () => {
  await clearOfflinePacks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setOnline(true);
});

describe('door data at event end (SEC-27)', () => {
  it('keeps packs and queued scans until the event ends', async () => {
    const pack = makePack();
    expect(await saveOfflinePack(pack)).toBe(true);
    expect(await recordOfflineScan(pack, makeScan())).toBe(true);
    vi.setSystemTime(END - 1);
    expect(await wipeExpiredDoorData()).toBe(1);
    expect(await loadOfflinePack('event-a')).toEqual({
      ...pack,
      clockOffsetMs: 0,
      clearing: expect.any(String),
    });
    expect(await listQueuedScans('event-a')).toHaveLength(1);
  });

  it('deletes only the ended event at its end time, while offline', async () => {
    const a = makePack('event-a');
    const b = makePack('event-b', END + 60_000);
    await saveOfflinePack(a);
    await saveOfflinePack(b);
    await recordOfflineScan(a, makeScan('event-a'));
    await recordOfflineScan(b, makeScan('event-b'));
    const listener = vi.fn();
    const unsubscribe = subscribeDoorChanges(listener);

    vi.setSystemTime(END);
    expect(await wipeExpiredDoorData()).toBe(60_000);
    unsubscribe();

    expect(await raw('packs', 'readonly', (s) => s.getAllKeys())).toEqual(['event-b']);
    expect(await raw('queue', 'readonly', (s) => s.getAllKeys())).toEqual(['scan-event-b']);
    expect(listener).toHaveBeenCalledWith({
      wipes: [{ eventId: 'event-a', reason: 'ended', unsyncedScans: 1 }],
    });
  });

  it('never returns or rewrites an expired pack', async () => {
    const pack = makePack();
    await saveOfflinePack(pack);
    vi.setSystemTime(END + 1);
    expect(await recordOfflineScan(pack, makeScan())).toBe(false);
    expect(await loadOfflinePack('event-a')).toBeNull();
    expect(await saveOfflinePack(pack)).toBe(false);
    expect(await raw('packs', 'readonly', (s) => s.count())).toBe(0);
    expect(await raw('queue', 'readonly', (s) => s.count())).toBe(0);
  });

  it('deletes packs and queued scans saved before end times were stored', async () => {
    const legacy = makePack();
    delete legacy.endsAt;
    await raw('packs', 'readwrite', (s) => s.put(legacy));
    await raw('queue', 'readwrite', (s) => s.put(makeScan()));
    await wipeExpiredDoorData();
    expect(await raw('packs', 'readonly', (s) => s.count())).toBe(0);
    expect(await raw('queue', 'readonly', (s) => s.count())).toBe(0);
  });

  it('uses the server clock when the device clock is behind', async () => {
    const pack = makePack();
    vi.setSystemTime(START - 30 * 60 * 1000);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(pack), { status: 200 })),
    );
    expect(await fetchOfflinePack(ORG, 'event-a')).not.toBeNull();
    vi.setSystemTime(END - 30 * 60 * 1000);
    expect(await loadOfflinePack('event-a')).toBeNull();
  });

  it('refuses to download a pack for an ended event', async () => {
    const pack = makePack();
    vi.setSystemTime(END);
    pack.downloadedAt = new Date(END).toISOString();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(pack), { status: 200 })),
    );
    await expect(fetchOfflinePack(ORG, 'event-a')).rejects.toBeInstanceOf(DoorEventEndedError);
    expect(await loadOfflinePack('event-a')).toBeNull();
  });

  it('follows a changed event end reported by the server', async () => {
    const pack = makePack();
    await saveOfflinePack(pack);
    await recordOfflineScan(pack, makeScan());
    await updateDoorEventEnd(ORG, 'event-a', new Date(START + 1000).toISOString(), 0);
    expect(await wipeExpiredDoorData()).toBe(1000);
    vi.setSystemTime(START + 1000);
    await wipeExpiredDoorData();
    expect(await raw('packs', 'readonly', (s) => s.count())).toBe(0);
    expect(await raw('queue', 'readonly', (s) => s.count())).toBe(0);
  });

  it('tries to upload removed scans from memory without storing them again', async () => {
    const pack = makePack();
    await saveOfflinePack(pack);
    await recordOfflineScan(pack, makeScan());
    setOnline(true);
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);
    vi.setSystemTime(END);
    await wipeExpiredDoorData();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]![0]).toBe(
      `/api/organisations/${ORG}/events/event-a/check-ins/by-name`,
    );
    expect(await raw('queue', 'readonly', (s) => s.count())).toBe(0);
  });

  it('does not save a download that finishes after sign-out', async () => {
    let finish: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const downloading = fetchOfflinePack(ORG, 'event-a');
    await clearOfflinePacks();
    finish(new Response(JSON.stringify(makePack()), { status: 200 }));
    expect(await downloading).toBeNull();
    expect(await loadOfflinePack('event-a')).toBeNull();
  });

  it('still clears every event on sign-out', async () => {
    const a = makePack('event-a');
    const b = makePack('event-b');
    await saveOfflinePack(a);
    await saveOfflinePack(b);
    await recordOfflineScan(a, makeScan());
    await clearOfflinePacks();
    expect(await raw('packs', 'readonly', (s) => s.count())).toBe(0);
    expect(await raw('queue', 'readonly', (s) => s.count())).toBe(0);
    expect(await recordOfflineScan(a, makeScan())).toBe(false);
  });
});
