import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoorDataCleanup } from '@/components/DoorDataCleanup';
import { readDoorSyncNotices } from '@/lib/door-sync-notice';
import {
  clearOfflinePacks,
  recordOfflineScan,
  removeQueuedScan,
  saveOfflinePack,
  updateDoorEventEnd,
  wipeExpiredDoorData,
  type QueuedScan,
} from '@/lib/offline-pack';
import { DoorClient } from './DoorClient';
import { DoorDeletionStatus } from './DoorNotices';
import { ScanClient } from './scan/ScanClient';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/door',
}));

const ORG = '33333333-3333-4333-8333-333333333333';
const EVENT = '11111111-1111-4111-8111-111111111111';
const START = Date.parse('2027-01-10T08:00:00.000Z');
const END = START + 60 * 60 * 1000;

function makePack(): OfflinePackDto {
  return {
    organisationId: ORG,
    userId: '44444444-4444-4444-8444-444444444444',
    eventId: EVENT,
    downloadedAt: new Date(Date.now()).toISOString(),
    endsAt: new Date(END).toISOString(),
    keys: [{ keyId: 'key-1', publicKey: 'test-public-key' }],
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

function makeScan(n: number): QueuedScan {
  return {
    id: `scan-${n}`,
    organisationId: ORG,
    userId: '44444444-4444-4444-8444-444444444444',
    eventId: EVENT,
    doorName: 'Main door',
    clientCheckInId: `client-${n}`,
    queuedAt: new Date(Date.now()).toISOString(),
    kind: 'scan',
    token: `private-ticket-token-${n}`,
  };
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

let upload: () => Promise<Response>;

async function seed(count = 2) {
  const pack = makePack();
  await saveOfflinePack(pack);
  for (let n = 1; n <= count; n += 1) await recordOfflineScan(pack, makeScan(n));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  setOnline(false);
  await clearOfflinePacks();
  upload = async () => {
    throw new Error('offline');
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/door/events')) {
        return json({
          items:
            Date.now() < END
              ? [
                  {
                    id: EVENT,
                    name: 'Door night',
                    startsAt: new Date(START).toISOString(),
                    endsAt: new Date(END).toISOString(),
                    timeZone: 'Australia/Sydney',
                    venueLabel: null,
                  },
                ]
              : [],
        });
      }
      if (url.endsWith('/check-ins/pack')) return json(makePack());
      if (url.endsWith('/auth/sign-out')) return json({});
      if (init?.method === 'POST') return upload();
      if (!navigator.onLine) throw new Error('offline');
      return json({
        checkedIn: 0,
        issued: 1,
        lastAt: null,
        doors: [],
        conflicts: [],
        pendingSync: 0,
        endsAt: new Date(END).toISOString(),
        serverTime: new Date().toISOString(),
      });
    }),
  );
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await clearOfflinePacks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setOnline(true);
});

const USER = '44444444-4444-4444-8444-444444444444';

function rawPacks(): Promise<OfflinePackDto[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('onetickets-door');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('packs', 'readonly');
      const request = tx.objectStore('packs').getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(request.result as OfflinePackDto[]);
      };
    };
  });
}

function scanner(userId = USER) {
  return (
    <ScanClient
      organisationId={ORG}
      eventId={EVENT}
      doorName="Main door"
      eventName="Event"
      userId={userId}
    />
  );
}

const removed = 'This event has ended. Its offline data has been removed from this phone.';

describe('door cleanup follow-ups on screen (SEC-28)', () => {
  it('retries saving a shortened end time and confirms deletion only after it is removed', async () => {
    await seed(0);
    setOnline(true);
    const pollsToRun: (() => void)[] = [];
    const setIntervalOriginal = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, delay?: number) => {
      if (delay === 10_000 && typeof handler === 'function') {
        pollsToRun.push(handler as () => void);
      }
      return setIntervalOriginal(handler, delay);
    }) as typeof window.setInterval);
    render(scanner());
    await screen.findByText('0 of 1 checked in');

    let shortened = true;
    const original = globalThis.fetch;
    let polls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (shortened && String(input).endsWith('/check-ins') && !init?.method) {
          polls += 1;
          return json({
            userId: USER,
            checkedIn: 0,
            issued: 1,
            lastAt: null,
            doors: [],
            conflicts: [],
            endsAt: new Date(START).toISOString(),
            serverTime: new Date(START).toISOString(),
          });
        }
        return original(input, init);
      }),
    );

    const put = IDBObjectStore.prototype.put;
    let fail = true;
    let failedWrites = 0;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (fail && this.name === 'packs') {
        failedWrites += 1;
        throw new Error('storage unavailable');
      }
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    });

    act(() => {
      pollsToRun[pollsToRun.length - 1]!();
    });
    expect(
      await screen.findByRole('heading', { name: 'This event has ended' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Offline data not removed')).toBeInTheDocument();
    expect(await rawPacks()).toHaveLength(1);
    expect(screen.queryByText(removed)).not.toBeInTheDocument();

    // The next poll tries to save the same end time again.
    const before = failedWrites;
    act(() => {
      pollsToRun[pollsToRun.length - 1]!();
    });
    await waitFor(() => expect(polls).toBe(2));
    await waitFor(() => expect(failedWrites).toBeGreaterThan(before));
    expect(screen.queryByText(removed)).not.toBeInTheDocument();

    fail = false;
    shortened = false;
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('heading', { name: 'This event has ended' })).toHaveFocus();
    expect(await screen.findByText(removed)).toBeInTheDocument();
    expect(await rawPacks()).toHaveLength(0);
  });

  it('moves focus to the heading on retry and updates after background deletion', async () => {
    await seed(0);
    vi.setSystemTime(END);
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    render(
      <>
        <h1>This event has ended</h1>
        <DoorDeletionStatus eventId={EVENT} organisationId={ORG} />
      </>,
    );
    expect(await screen.findByText('Offline data not removed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('heading', { name: 'This event has ended' })).toHaveFocus();
    expect(await screen.findByText('Offline data not removed')).toBeInTheDocument();

    open.mockRestore();
    await act(async () => {
      await wipeExpiredDoorData();
    });
    expect(await screen.findByText(removed)).toBeInTheDocument();
  });

  it('follows an extended end time stored by another tab', async () => {
    await seed(0);
    await saveOfflinePack(makePack());
    render(scanner());
    fireEvent.click(await screen.findByRole('button', { name: 'Find guest by name' }));
    fireEvent.change(screen.getByLabelText('Name or stub code'), { target: { value: 'Al' } });
    expect(await screen.findByText('Alex Example')).toBeInTheDocument();

    await act(async () => {
      await updateDoorEventEnd(ORG, EVENT, new Date(END + 60 * 60_000).toISOString(), 0);
    });
    vi.setSystemTime(END);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await wipeExpiredDoorData();
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'This event has ended' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('heading', { name: 'Door scanner' })).toBeInTheDocument();
    expect(await rawPacks()).toHaveLength(1);
  });

  it('shows the advance warning in the event time zone', async () => {
    vi.setSystemTime(END - 10 * 60_000);
    await saveOfflinePack({ ...makePack(), timeZone: 'Australia/Perth' });
    await recordOfflineScan(makePack(), makeScan(1));
    render(scanner());
    // 09:00 UTC is 17:00 in Perth and 20:00 in Sydney.
    expect(await screen.findByText(/This event ends at 5:00 pm/)).toBeInTheDocument();
  });

  it('does not restore a pack into the scanner when loading finishes after sign-out', async () => {
    await seed(0);
    render(scanner());
    await act(async () => {
      await clearOfflinePacks();
    });
    expect(await screen.findByRole('heading', { name: 'Door data cleared' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Ticket token')).not.toBeInTheDocument();
  });

  it('clears the previous user’s data before showing the scanner to another user', async () => {
    await seed(1);
    render(scanner('55555555-5555-4555-8555-555555555555'));
    await waitFor(async () => expect(await rawPacks()).toHaveLength(0));
    fireEvent.click(await screen.findByRole('button', { name: 'Find guest by name' }));
    fireEvent.change(screen.getByLabelText('Name or stub code'), { target: { value: 'Al' } });
    await act(async () => undefined);
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    expect(readDoorSyncNotices()).toEqual([]);
  });

  it('updates the ready screen warning when queued scans are uploaded', async () => {
    vi.setSystemTime(END - 10 * 60_000);
    render(<DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />);
    fireEvent.click(await screen.findByRole('radio', { name: /Door night/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('link', { name: 'Start scanning' });

    await act(async () => {
      await recordOfflineScan(makePack(), makeScan(1));
    });
    expect(await screen.findByText('Sync check-ins before the event ends')).toBeInTheDocument();

    await act(async () => {
      await removeQueuedScan('scan-1');
    });
    await waitFor(() =>
      expect(screen.queryByText('Sync check-ins before the event ends')).not.toBeInTheDocument(),
    );
  });

  it('refreshes stored end times when a non-door page reconnects', async () => {
    await seed(0);
    render(
      <>
        <DoorDataCleanup />
        <p>Another page</p>
      </>,
    );
    const fetchMock = vi.fn(async () =>
      json({
        userId: USER,
        endsAt: new Date(START).toISOString(),
        serverTime: new Date(START).toISOString(),
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(async () => expect(await rawPacks()).toHaveLength(0));
    expect(fetchMock).toHaveBeenCalled();
  });
});
