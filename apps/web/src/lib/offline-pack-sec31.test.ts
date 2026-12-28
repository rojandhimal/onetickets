import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoorSyncNotice, readDoorSyncNotices } from './door-sync-notice';
import { loadDoorPick, saveDoorPick } from './door';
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

function noSession() {
  const mock = vi.fn(async () => json({ code: 'not_signed_in' }, 401));
  vi.stubGlobal('fetch', mock);
  return mock;
}

function savePick() {
  saveDoorPick({
    organisationId: ORG,
    organisationName: 'Door Club',
    eventId: 'event-a',
    eventName: 'Door night',
    doorName: 'Main door',
    savedAt: new Date(Date.now()).toISOString(),
  });
}

describe('revoked sessions and removed access (SEC-31)', () => {
  it('deletes all door data but keeps a count when the server reports no session', async () => {
    await seed();
    await seed('event-b', OTHER_ORG);
    const existing = createDoorSyncNotice(1, false);
    savePick();
    const changes: unknown[] = [];
    const unsubscribe = door.subscribeDoorChanges((change) => changes.push(change));
    online(true);
    const fetchMock = noSession();
    try {
      await door.refreshStoredDoorData();
      expect(await raw('packs')).toEqual([]);
      expect(await raw('queue')).toEqual([]);
      const notices = readDoorSyncNotices();
      expect(notices).toHaveLength(2);
      expect(notices.map((row) => row.id)).toContain(existing);
      expect(notices.find((row) => row.id !== existing)).toMatchObject({
        missing: 2,
        pending: 0,
        cause: 'session_ended',
      });
      expect(JSON.stringify({ ...localStorage })).not.toMatch(
        /Alex|Blair|example\.test|22222222|11111111|33333333|event-a|client-|Main door/,
      );
      expect((await raw<{ owner?: string }>('meta'))[0]?.owner).toBe(A);
      expect(loadDoorPick()).toBeNull();
      expect(changes).toContainEqual(
        expect.objectContaining({ cleared: true, sessionEnded: true }),
      );
      expect(
        fetchMock.mock.calls.some(
          (call) => (call as unknown as [string, RequestInit?])[1]?.method === 'POST',
        ),
      ).toBe(false);

      // Later checks on the signed-out phone don't clear again or add notices.
      const clearing = (await raw<{ clearing: string }>('meta'))[0]?.clearing;
      await door.refreshStoredDoorData();
      expect((await raw<{ clearing: string }>('meta'))[0]?.clearing).toBe(clearing);
      expect(readDoorSyncNotices()).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });

  it('keeps no user id or notice when nothing was waiting to sync', async () => {
    await door.saveOfflinePack(pack());
    online(true);
    noSession();
    await door.refreshStoredDoorData();
    expect(await raw('packs')).toEqual([]);
    expect(readDoorSyncNotices()).toEqual([]);
    expect((await raw<{ owner?: string }>('meta'))[0]?.owner).toBeUndefined();
  });

  it('keeps the count for the same user and removes it for anyone else', async () => {
    await seed();
    online(true);
    noSession();
    await door.refreshStoredDoorData();
    await door.ensureDoorUser(A);
    expect(readDoorSyncNotices()).toHaveLength(1);
    await door.saveOfflinePack(pack());
    expect(readDoorSyncNotices()).toHaveLength(1);
    await door.ensureDoorUser(B);
    expect(readDoorSyncNotices()).toEqual([]);
    expect(await raw('packs')).toEqual([]);
  });

  it.each([
    ['a proxy page', () => new Response('<h1>Log in to Wi-Fi</h1>', { status: 401 })],
    ['another JSON body', () => json({ code: 'unauthorized' }, 401)],
    ['a network error', () => Promise.reject(new Error('blocked'))],
    ['a page with status 200', () => new Response('<h1>Log in to Wi-Fi</h1>')],
  ])('keeps door data when a 401 is not confirmed by the API: %s', async (_name, me) => {
    await seed();
    savePick();
    online(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === '/api/me' ? me() : json({ code: 'not_signed_in' }, 401),
      ),
    );
    await door.refreshStoredDoorData();
    expect(await door.fetchOfflinePack(ORG, 'event-a', A)).toBeNull();
    expect(await door.uploadQueuedScan((await door.listQueuedScans('event-a'))[0]!)).toBeNull();
    expect(await raw('packs')).toHaveLength(1);
    expect(await raw('queue')).toHaveLength(1);
    expect(readDoorSyncNotices()).toEqual([]);
    expect(loadDoorPick()).not.toBeNull();
  });

  it('keeps door data when a proxy answers 403 forbidden but the session is fine', async () => {
    await seed();
    online(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === '/api/me'
          ? json({ user: { id: A }, organisations: [{ id: ORG, role: 'door_staff' }] })
          : json({ code: 'forbidden' }, 403),
      ),
    );
    await door.refreshStoredDoorData();
    expect(await raw('packs')).toHaveLength(1);
  });

  it('counts check-ins lost with access to one organisation, and forgets its door choice', async () => {
    await seed('event-a');
    await seed('event-c', OTHER_ORG);
    savePick();
    online(true);
    const changes: unknown[] = [];
    const unsubscribe = door.subscribeDoorChanges((change) => changes.push(change));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes(OTHER_ORG) ? count(END) : json({ code: 'not_a_member' }, 404),
      ),
    );
    await door.refreshStoredDoorData();
    unsubscribe();
    expect(readDoorSyncNotices()).toMatchObject([{ missing: 1, cause: 'access_removed' }]);
    expect(changes).toContainEqual(expect.objectContaining({ accessRemoved: ORG }));
    expect(loadDoorPick()).toBeNull();
    expect((await raw<OfflinePackDto>('packs')).map((p) => p.eventId)).toEqual(['event-c']);
  });

  it('leaves the count when the final upload at the event end finds no session', async () => {
    await seed();
    online(true);
    noSession();
    vi.setSystemTime(END);
    await door.wipeExpiredDoorData();
    await vi.waitFor(() =>
      expect(readDoorSyncNotices()).toMatchObject([{ missing: 1, pending: 0, uploaded: 0 }]),
    );
    expect((await raw<{ owner?: string }>('meta'))[0]?.owner).toBe(A);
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ user: { id: A }, organisations: [{ id: ORG, role: 'door_staff' }] }),
      ),
    );
    await door.handleDoorAccessFailure(json({ code: 'not_signed_in' }, 401), ORG, old, 'event-a');
    expect(await raw('packs')).toHaveLength(1);
  });

  it('ignores a session check that a newer successful response overtook', async () => {
    await seed();
    const me = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => me.promise),
    );
    const handling = door.handleDoorAccessFailure(json({}, 401), ORG, null, 'event-a');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    const newer = (await door.beginDoorRequest())!;
    await door.updateDoorEventEnd(ORG, 'event-a', new Date(END).toISOString(), 0, newer, {
      userId: A,
    });
    me.resolve(json({ code: 'not_signed_in' }, 401));
    await handling;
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

describe('downloads that overlap an extension (SEC-31)', () => {
  /** Starts a download, applies a newer extended end time, then answers it as already ended. */
  async function endedDownload(again: () => Response) {
    await seed();
    const delayed = deferred<Response>();
    let downloads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        downloads += 1;
        return downloads === 1 ? delayed.promise : again();
      }),
    );
    const downloading = door.fetchOfflinePack(ORG, 'event-a', A);
    await vi.waitFor(() => expect(downloads).toBe(1));
    const newer = (await door.beginDoorRequest())!;
    await door.updateDoorEventEnd(ORG, 'event-a', new Date(END).toISOString(), 0, newer, {
      userId: A,
    });
    delayed.resolve(json({ ...pack('event-a', A, START), tickets: [], keys: [] }));
    return { result: await downloading, downloads: () => downloads };
  }

  it('downloads again instead of saving an ended, empty pack', async () => {
    const { result, downloads } = await endedDownload(() => json(pack()));
    expect(result?.tickets).toHaveLength(2);
    expect(downloads()).toBe(2);
    expect(await door.listQueuedScans('event-a')).toHaveLength(1);
  });

  it('keeps the good pack when the second download fails', async () => {
    const { result } = await endedDownload(() => json({}, 503));
    expect(result).toBeNull();
    expect((await door.loadOfflinePack('event-a'))?.tickets).toHaveLength(2);
    expect(await door.listQueuedScans('event-a')).toHaveLength(1);
  });

  it('refuses to save an overtaken pack that has ended or is empty', async () => {
    await seed();
    const older = (await door.beginDoorRequest())!;
    const newer = (await door.beginDoorRequest())!;
    await door.updateDoorEventEnd(ORG, 'event-a', new Date(END).toISOString(), 0, newer, {
      userId: A,
    });
    expect(await door.saveOfflinePack(pack('event-a', A, START), older)).toBe(false);
    expect(await door.saveOfflinePack({ ...pack(), tickets: [], keys: [] }, older)).toBe(false);
    expect((await door.loadOfflinePack('event-a'))?.tickets).toHaveLength(2);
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
