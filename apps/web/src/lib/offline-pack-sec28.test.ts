import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signOut } from './auth-client';
import {
  createDoorSyncNotice,
  dismissDoorSyncNotices,
  finishDoorSyncNotice,
  readDoorSyncNotices,
} from './door-sync-notice';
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

describe('door data bound to the downloading user (SEC-28)', () => {
  it('stores the original user with queued scans and sends it with final uploads', async () => {
    const p = pack();
    await door.saveOfflinePack(p);
    await door.recordOfflineScan(withCheckIn(p, T1), scan());
    expect((await door.listQueuedScans('event-a'))[0]?.userId).toBe(A);

    online(true);
    const fetchMock = vi.fn(async () => json({ code: 'door_user_changed' }, 409));
    vi.stubGlobal('fetch', fetchMock);
    vi.setSystemTime(END);
    await door.wipeExpiredDoorData();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toMatchObject({ ownerUserId: A });
    await vi.waitFor(() => expect(readDoorSyncNotices()).toEqual([]));
  });

  it('clears another user’s packs, queue and notices when a different user signs in', async () => {
    await door.saveOfflinePack(pack('event-a'));
    const p = pack('event-b', A, END + 60_000);
    await door.saveOfflinePack(p);
    await door.recordOfflineScan(withCheckIn(p, T1), scan('event-b'));
    createDoorSyncNotice(2, false);

    expect(await door.ensureDoorUser(A)).toBe(false);
    expect(await door.loadOfflinePack('event-a')).not.toBeNull();

    expect(await door.loadOfflinePack('event-b', B)).toBeNull();
    expect(await door.loadOfflinePack('event-a')).toBeNull();
    expect(await door.listQueuedScans('event-b')).toEqual([]);
    expect(readDoorSyncNotices()).toEqual([]);
  });

  it('replaces the previous user’s data when another user downloads a pack', async () => {
    await door.saveOfflinePack(pack('event-a'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(pack('event-b', B))),
    );
    const downloaded = await door.fetchOfflinePack(ORG, 'event-b', B);
    expect(downloaded?.userId).toBe(B);
    expect(await door.loadOfflinePack('event-a')).toBeNull();
    expect(await door.recordOfflineScan(withCheckIn(downloaded!, T1), scan('event-b'))).toBe(true);
  });

  it('does not upload scans saved without an original user', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await door.uploadQueuedScan(scan())).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clears remaining notices when a different user is detected outside the door screens', async () => {
    const p = pack();
    await door.saveOfflinePack(p);
    await door.recordOfflineScan(withCheckIn(p, T1), scan());
    vi.setSystemTime(END);
    await door.wipeExpiredDoorData();
    expect(readDoorSyncNotices()).toHaveLength(1);

    online(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ user: { id: B } })),
    );
    await door.refreshStoredDoorData();
    expect(readDoorSyncNotices()).toEqual([]);
  });
});

describe('shared sign-out and cross-tab clearing (SEC-28)', () => {
  it('aborts final uploads and broadcasts when the shared sign-out runs', async () => {
    const p = pack();
    await door.saveOfflinePack(p);
    await door.recordOfflineScan(withCheckIn(p, T1), scan());
    await door.saveOfflinePack(pack('event-b', A, END + 60_000));
    online(true);

    let uploadSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/auth/sign-out')) return new Response(null, { status: 204 });
        uploadSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          uploadSignal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }),
    );
    vi.setSystemTime(END);
    await door.wipeExpiredDoorData();
    await vi.waitFor(() => expect(uploadSignal).toBeDefined());

    const otherTab = new BroadcastChannel('onetickets-door');
    const messages: unknown[] = [];
    otherTab.onmessage = (event) => messages.push(event.data);
    try {
      await expect(signOut()).resolves.toBe(true);
      expect(uploadSignal?.aborted).toBe(true);
      expect(await door.loadOfflinePack('event-b')).toBeNull();
      expect(readDoorSyncNotices()).toEqual([]);
      await vi.waitFor(() =>
        expect(messages).toContainEqual(expect.objectContaining({ cleared: true })),
      );
    } finally {
      otherTab.close();
    }
  });

  it('discards a download after another tab clears data even if the broadcast is missed', async () => {
    const response = deferred<Response>();
    const fetchMock = vi.fn(() => response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const downloading = door.fetchOfflinePack(ORG, 'event-a');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // A separate module instance represents another tab; suppress its broadcast.
    vi.resetModules();
    const other = await import('./offline-pack');
    const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(() => {});
    await other.clearOfflinePacks();
    post.mockRestore();

    response.resolve(json(pack()));
    expect(await downloading).toBeNull();
    expect(await door.loadOfflinePack('event-a')).toBeNull();
  });

  it('opens the broadcast channel before downloading', async () => {
    vi.resetModules();
    const fresh = await import('./offline-pack');
    const created = vi.spyOn(globalThis, 'BroadcastChannel');
    let channelsAtFetch = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        channelsAtFetch = created.mock.calls.length;
        return json(pack());
      }),
    );
    await fresh.fetchOfflinePack(ORG, 'event-a');
    expect(channelsAtFetch).toBeGreaterThan(0);
  });

  it('refuses an offline scan from a pack held before sign-out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(pack())),
    );
    const old = (await door.fetchOfflinePack(ORG, 'event-a'))!;
    await door.clearOfflinePacks();
    await door.saveOfflinePack(pack());
    expect(await door.recordOfflineScan(withCheckIn(old, T1), scan())).toBe(false);
    expect(await door.listQueuedScans('event-a')).toEqual([]);
  });

  it('merges an offline check-in into a newer pack downloaded by another tab', async () => {
    const old = pack();
    await door.saveOfflinePack(old);
    const held = (await door.loadOfflinePack('event-a'))!;
    const newer = pack();
    newer.tickets[1] = { ...newer.tickets[1]!, revoked: true };
    newer.keys = [{ keyId: 'new-key', publicKey: 'new-public-key' }];
    await door.saveOfflinePack(newer);

    expect(await door.recordOfflineScan(withCheckIn(held, T1), scan())).toBe(true);
    const stored = (await door.loadOfflinePack('event-a'))!;
    expect(stored.keys).toEqual(newer.keys);
    expect(stored.tickets[1]?.revoked).toBe(true);
    expect(stored.checkIns.map((row) => row.ticketId)).toEqual([T1]);

    // A second tab still holding the old pack cannot record the same ticket again.
    expect(
      await door.recordOfflineScan(withCheckIn(held, T1), { ...scan(), id: 'duplicate' }),
    ).toBe(false);
  });
});

describe('refreshing event ends outside the scanner (SEC-28)', () => {
  it('deletes data for an event shortened while another page is open', async () => {
    await door.saveOfflinePack(pack('event-a'));
    await door.saveOfflinePack(pack('event-b'));
    online(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('event-a') ? count(START) : count(END + 60_000),
      ),
    );
    await door.refreshStoredDoorData();
    expect(await door.loadOfflinePack('event-a')).toBeNull();
    expect((await door.loadOfflinePack('event-b'))?.endsAt).toBe(
      new Date(END + 60_000).toISOString(),
    );
  });

  it('ignores a delayed download that arrives after a newer shortened end', async () => {
    await door.saveOfflinePack(pack());
    const delayed = deferred<Response>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/pack')) return delayed.promise;
      return count(START);
    });
    vi.stubGlobal('fetch', fetchMock);
    const downloading = door.fetchOfflinePack(ORG, 'event-a');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    online(true);
    await door.refreshStoredDoorData();
    expect(await door.loadOfflinePack('event-a')).toBeNull();

    delayed.resolve(json(pack()));
    expect(await downloading).toBeNull();
    expect(await door.loadOfflinePack('event-a')).toBeNull();
  });

  it('ignores an older end-time response after a newer one', async () => {
    await door.saveOfflinePack(pack());
    const first = (await door.beginDoorRequest())!;
    const second = (await door.beginDoorRequest())!;
    await door.updateDoorEventEnd(ORG, 'event-a', new Date(START + 1000).toISOString(), 0, second);
    expect(
      await door.updateDoorEventEnd(ORG, 'event-a', new Date(END).toISOString(), 0, first),
    ).toBe('stale');
    expect((await door.loadOfflinePack('event-a'))?.endsAt).toBe(
      new Date(START + 1000).toISOString(),
    );
  });

  it('makes no requests on pages where no door data is stored', async () => {
    online(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await door.refreshStoredDoorData();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('confirms deletion only when that event’s pack and queue are absent', async () => {
    const p = pack();
    await door.saveOfflinePack(p);
    await door.recordOfflineScan(withCheckIn(p, T1), scan());
    expect(await door.confirmDoorDataDeleted('event-a')).toBe(false);
    expect(await door.checkEndedDoorData('event-a')).toBe('extended');

    const known = { endsAt: new Date(END).toISOString(), clockOffsetMs: 2000 };
    vi.setSystemTime(END - 1000);
    expect(await door.checkEndedDoorData('event-a', ORG, known)).toBe('deleted');
    expect(await door.confirmDoorDataDeleted('event-a')).toBe(true);
  });
});

describe('concurrent count-only notices (SEC-28)', () => {
  it('keeps notices created by interleaved writes from two tabs', async () => {
    vi.resetModules();
    const other = await import('./door-sync-notice');
    const first = createDoorSyncNotice(1, true);
    const second = other.createDoorSyncNotice(3, false);
    other.finishDoorSyncNotice(first, 1);
    expect(readDoorSyncNotices()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: first, uploaded: 1, pending: 0 }),
        expect.objectContaining({ id: second, missing: 3 }),
      ]),
    );
    dismissDoorSyncNotices([first]);
    finishDoorSyncNotice(first, 1);
    expect(readDoorSyncNotices().map((row) => row.id)).toEqual([second]);
  });

  it('removes ownerless notices saved by SEC-27 and keeps current notices', () => {
    window.localStorage.setItem(
      'ot_door_sync_notice_v1',
      JSON.stringify([
        {
          id: 'legacy',
          uploaded: 0,
          missing: 2,
          pending: 0,
          pendingUntil: 0,
          expiresAt: START + 1000,
        },
      ]),
    );
    const added = createDoorSyncNotice(1, false);
    expect(readDoorSyncNotices().map((row) => row.id)).toEqual([added]);
    expect(window.localStorage.getItem('ot_door_sync_notice_v1')).toBeNull();
    dismissDoorSyncNotices([added]);
    expect(readDoorSyncNotices()).toEqual([]);
  });
});
