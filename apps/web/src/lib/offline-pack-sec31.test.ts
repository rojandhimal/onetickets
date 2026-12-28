import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoorSyncNotice, readDoorSyncNotices } from './door-sync-notice';
import * as door from './offline-pack';

const ORG = '33333333-3333-4333-8333-333333333333';
const A = '44444444-4444-4444-8444-444444444444';
const B = '55555555-5555-4555-8555-555555555555';
const T1 = '22222222-2222-4222-8222-222222222222';
const T2 = '77777777-7777-4777-8777-777777777777';
const START = Date.parse('2027-01-10T08:00:00.000Z');
const END = START + 60 * 60 * 1000;

function pack(eventId = 'event-a', userId = A, end = END): OfflinePackDto {
  return {
    organisationId: ORG,
    eventId,
    userId,
    timeZone: 'Australia/Perth',
    downloadedAt: new Date(Date.now()).toISOString(),
    endsAt: new Date(end).toISOString(),
    keys: [],
    tickets: [T1, T2].map((ticketId, i) => ({
      ticketId,
      ref: `ABCD123${i}`,
      holderName: i === 0 ? 'Alex Example' : 'Blair Example',
      maskedEmail: 'a•••@example.test',
      ticketTypeName: 'General',
      keyId: null,
      signature: null,
      revoked: false,
    })),
    checkIns: [],
  };
}

function scan(eventId = 'event-a', ticketId = T1): door.QueuedScan {
  return {
    id: `scan-${eventId}-${ticketId}`,
    organisationId: ORG,
    eventId,
    doorName: 'Main door',
    clientCheckInId: `client-${eventId}-${ticketId}`,
    queuedAt: new Date(Date.now()).toISOString(),
    kind: 'name_search',
    ticketId,
  };
}

function withCheckIn(p: OfflinePackDto, ticketId: string): OfflinePackDto {
  return {
    ...p,
    checkIns: [
      ...p.checkIns,
      { ticketId, doorName: 'Main door', scannedAt: new Date(Date.now()).toISOString() },
    ],
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function online(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

function count(end: number, userId = A) {
  return json({
    userId,
    endsAt: new Date(end).toISOString(),
    serverTime: new Date(Date.now()).toISOString(),
    checkedIn: 0,
    issued: 2,
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  online(false);
  await door.clearOfflinePacks();
});

afterEach(async () => {
  await door.clearOfflinePacks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  online(true);
});

const OTHER_ORG = '88888888-8888-4888-8888-888888888888';

async function seed(eventId = 'event-a', organisationId = ORG) {
  const p = { ...pack(eventId), organisationId };
  await door.saveOfflinePack(p);
  await door.recordOfflineScan(withCheckIn(p, T1), { ...scan(eventId), organisationId });
  return p;
}

function raw<T>(store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('onetickets-door');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(store, 'readonly');
      const request = tx.objectStore(store).getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(request.result as T[]);
      };
    };
  });
}

describe('revoked sessions and removed access (SEC-31)', () => {
  it('clears all door data and notices when the server reports no session', async () => {
    await seed();
    await seed('event-b', OTHER_ORG);
    createDoorSyncNotice(1, false);
    const changes: unknown[] = [];
    const unsubscribe = door.subscribeDoorChanges((change) => changes.push(change));
    online(true);
    const fetchMock = vi.fn(async () => json({ code: 'not_signed_in' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await door.refreshStoredDoorData();
      expect(await raw('packs')).toEqual([]);
      expect(await raw('queue')).toEqual([]);
      expect(readDoorSyncNotices()).toEqual([]);
      expect(changes).toContainEqual(expect.objectContaining({ cleared: true }));
      expect(
        fetchMock.mock.calls.some(
          (call) => (call as unknown as [string, RequestInit?])[1]?.method === 'POST',
        ),
      ).toBe(false);
    } finally {
      unsubscribe();
    }
  });

  it.each([
    [404, 'not_a_member'],
    [403, 'forbidden'],
  ])('removes only the organisation that returned %s %s', async (status, code) => {
    await seed('event-a');
    await seed('event-b');
    await seed('event-c', OTHER_ORG);
    online(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(OTHER_ORG)) return count(END);
        if (url === '/api/me') {
          return json({
            user: { id: A },
            organisations: [{ id: OTHER_ORG, role: 'door_staff' }],
          });
        }
        return json({ code }, status);
      }),
    );
    await door.refreshStoredDoorData();
    expect((await raw<OfflinePackDto>('packs')).map((p) => p.eventId)).toEqual(['event-c']);
    expect((await raw<door.QueuedScan>('queue')).map((p) => p.eventId)).toEqual(['event-c']);
  });

  it('removes organisations missing from the session when an event request returns 404', async () => {
    await seed('event-a');
    await seed('event-c', OTHER_ORG);
    online(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/me') {
          return json({
            user: { id: A },
            organisations: [{ id: OTHER_ORG, role: 'door_staff' }],
          });
        }
        return url.includes(OTHER_ORG) ? count(END) : json({ code: 'not_found' }, 404);
      }),
    );
    await door.refreshStoredDoorData();
    expect((await raw<OfflinePackDto>('packs')).map((p) => p.eventId)).toEqual(['event-c']);
  });

  it.each([500, 503, 0])(
    'keeps offline data when the server is unavailable (%s)',
    async (status) => {
      await seed();
      online(true);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          if (status === 0) throw new Error('offline');
          return json({ code: 'unavailable' }, status);
        }),
      );
      await door.refreshStoredDoorData();
      expect(await raw('packs')).toHaveLength(1);
      expect(await raw('queue')).toHaveLength(1);
    },
  );

  it('does not restore data from a download started before access was removed', async () => {
    await seed();
    const delayed = deferred<Response>();
    let started = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/pack')) {
          started = true;
          return delayed.promise;
        }
        return json({ code: 'not_a_member' }, 404);
      }),
    );
    const downloading = door.fetchOfflinePack(ORG, 'event-a', A);
    await vi.waitFor(() => expect(started).toBe(true));
    online(true);
    await door.refreshStoredDoorData();
    delayed.resolve(json(pack()));
    expect(await downloading).toBeNull();
    expect(await raw('packs')).toEqual([]);

    // Access granted again allows a new download.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(pack())),
    );
    expect(await door.fetchOfflinePack(ORG, 'event-a', A)).not.toBeNull();
  });

  it.each([401, 404])('clears data when downloading a pack returns %s', async (status) => {
    await seed();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ code: status === 401 ? 'not_signed_in' : 'not_a_member' }, status)),
    );
    expect(await door.fetchOfflinePack(ORG, 'event-a', A)).toBeNull();
    expect(await raw('packs')).toEqual([]);
    expect(await raw('queue')).toEqual([]);
  });

  it('clears data when uploading a queued scan reports a revoked session', async () => {
    await seed();
    const [queued] = await door.listQueuedScans('event-a');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ code: 'not_signed_in' }, 401)),
    );
    expect(await door.uploadQueuedScan(queued!)).toBeNull();
    expect(await raw('packs')).toEqual([]);
    expect(await raw('queue')).toEqual([]);
  });

  it('ignores an old revoked-session response after a newer successful response', async () => {
    await seed();
    const old = (await door.beginDoorRequest())!;
    const newer = (await door.beginDoorRequest())!;
    await door.updateDoorEventEnd(ORG, 'event-a', new Date(END).toISOString(), 0, newer, {
      userId: A,
    });
    await door.handleDoorAccessFailure(json({ code: 'not_signed_in' }, 401), ORG, old, 'event-a');
    expect(await raw('packs')).toHaveLength(1);
  });
});

describe('overlapping door updates (SEC-31)', () => {
  it('saves a redownloaded pack with the end time from a newer count response', async () => {
    const initial = pack();
    initial.tickets = initial.tickets.slice(0, 1);
    await door.saveOfflinePack(initial);
    await door.recordOfflineScan(withCheckIn(initial, T1), scan());

    const delayed = deferred<Response>();
    let started = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/pack')) {
          started = true;
          return delayed.promise;
        }
        return count(END + 60_000);
      }),
    );
    const downloading = door.fetchOfflinePack(ORG, 'event-a', A);
    await vi.waitFor(() => expect(started).toBe(true));
    online(true);
    await door.refreshStoredDoorData();

    const fresh = pack();
    fresh.tickets[1] = { ...fresh.tickets[1]!, revoked: true };
    delayed.resolve(json(fresh));
    const result = await downloading;
    expect(result?.tickets).toHaveLength(2);
    expect(result?.tickets[1]?.revoked).toBe(true);
    expect(result?.endsAt).toBe(new Date(END + 60_000).toISOString());
    expect(result?.checkIns.map((row) => row.ticketId)).toEqual([T1]);
    expect((await door.listQueuedScans('event-a'))[0]?.endsAt).toBe(
      new Date(END + 60_000).toISOString(),
    );
  });

  it('keeps the newer of two overlapping downloads', async () => {
    await door.saveOfflinePack(pack());
    const delayed = deferred<Response>();
    let calls = 0;
    const newer = pack();
    newer.tickets = newer.tickets.slice(0, 1);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        return calls === 1 ? delayed.promise : json(newer);
      }),
    );
    const first = door.fetchOfflinePack(ORG, 'event-a', A);
    await vi.waitFor(() => expect(calls).toBe(1));
    expect((await door.fetchOfflinePack(ORG, 'event-a', A))?.tickets).toHaveLength(1);
    delayed.resolve(json(pack()));
    expect((await first)?.tickets).toHaveLength(1);
    expect((await door.loadOfflinePack('event-a'))?.tickets).toHaveLength(1);
  });

  it('reports a failed download when its data was discarded without a newer download', async () => {
    await door.saveOfflinePack(pack());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(pack())),
    );
    const delayed = deferred<Response>();
    let started = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        started = true;
        return delayed.promise;
      }),
    );
    const downloading = door.fetchOfflinePack(ORG, 'event-a', A);
    await vi.waitFor(() => expect(started).toBe(true));
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('onetickets-door');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('meta', 'readwrite');
        const store = tx.objectStore('meta');
        const request = store.get('state');
        request.onsuccess = () => {
          const meta = request.result as {
            sequence: number;
            events: Record<string, unknown>;
          };
          meta.sequence += 1;
          meta.events['event-a'] = {
            order: meta.sequence,
            at: Date.now(),
            packOrder: 0,
            timing: { endsAt: new Date(START).toISOString(), clockOffsetMs: 0 },
          };
          store.put(meta);
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    delayed.resolve(json(pack()));
    expect(await downloading).toBeNull();
  });

  it('retries an unsaved end time without deleting an extension stored by another tab', async () => {
    await seed();
    const first = (await door.beginDoorRequest())!;
    const pending = { endsAt: new Date(START).toISOString(), clockOffsetMs: 0, request: first };
    const second = (await door.beginDoorRequest())!;
    await door.updateDoorEventEnd(ORG, 'event-a', new Date(END + 60_000).toISOString(), 0, second);

    expect(await door.checkEndedDoorData('event-a', ORG, pending, true)).toBe('extended');
    expect((await door.loadOfflinePack('event-a'))?.endsAt).toBe(
      new Date(END + 60_000).toISOString(),
    );
    expect(await door.listQueuedScans('event-a')).toHaveLength(1);
  });

  it('retries an unsaved end time when no newer response was stored', async () => {
    await seed();
    const request = (await door.beginDoorRequest())!;
    const pending = { endsAt: new Date(START).toISOString(), clockOffsetMs: 0, request };
    expect(await door.checkEndedDoorData('event-a', ORG, pending, true)).toBe('deleted');
    expect(await raw('packs')).toEqual([]);
    expect(await raw('queue')).toEqual([]);
  });

  it('does not retry a pending end time from before the device was cleared', async () => {
    await seed();
    const request = (await door.beginDoorRequest())!;
    await door.clearOfflinePacks();
    await seed();
    expect(
      await door.checkEndedDoorData(
        'event-a',
        ORG,
        { endsAt: new Date(START).toISOString(), clockOffsetMs: 0, request },
        true,
      ),
    ).toBe('extended');
    expect(await raw('packs')).toHaveLength(1);
  });
});

describe('owner metadata (SEC-31)', () => {
  it('does not return another user’s pack saved between checking the user and reading', async () => {
    await door.saveOfflinePack(pack());
    let changed = false;
    const transaction = IDBDatabase.prototype.transaction;
    let transactions = 0;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const tx = transaction.apply(this, args);
      transactions += 1;
      if (transactions === 1) {
        tx.addEventListener('complete', () => {
          const other = transaction.call(this, 'packs', 'readwrite');
          other.objectStore('packs').put(pack('event-a', B));
          changed = true;
        });
      }
      return tx;
    });
    const result = await door.loadOfflinePack('event-a', A);
    expect(changed).toBe(true);
    expect(result).toBeNull();
  });

  it('removes the stored owner after the last notice is dismissed', async () => {
    await seed();
    vi.setSystemTime(END);
    await door.wipeExpiredDoorData();
    expect(readDoorSyncNotices()).toHaveLength(1);
    expect((await raw<{ owner?: string }>('meta'))[0]?.owner).toBe(A);
    const { dismissDoorSyncNotices } = await import('./door-sync-notice');
    dismissDoorSyncNotices(readDoorSyncNotices().map((row) => row.id));
    await door.wipeExpiredDoorData();
    const meta = (await raw<{ owner?: string; identityUser?: string }>('meta'))[0];
    expect(meta?.owner).toBeUndefined();
    expect(meta?.identityUser).toBeUndefined();
  });
});
