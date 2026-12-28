import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoorDataCleanup } from '@/components/DoorDataCleanup';
import { signOut } from '@/lib/auth-client';
import { FINAL_UPLOAD_NOTICE_MS, readDoorSyncNotices } from '@/lib/door-sync-notice';
import {
  clearOfflinePacks,
  recordOfflineScan,
  saveOfflinePack,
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
const USER = '44444444-4444-4444-8444-444444444444';
const KEY = 'ot_door_sync_notice_v1';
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

function putLegacy() {
  return new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('onetickets-door', 2);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['packs', 'queue'], 'readwrite');
      const pack = makePack();
      delete pack.endsAt;
      tx.objectStore('packs').put(pack);
      tx.objectStore('queue').put(makeScan(1));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

const missingTwo = /2 check-ins hadn't synced and were deleted from this phone/;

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

describe('notices for deleted unsynced check-ins (SEC-27)', () => {
  it('keeps only a count after cleanup on another page and shows it until dismissed', async () => {
    await seed();
    const other = render(
      <>
        <DoorDataCleanup />
        <p>Public page</p>
      </>,
    );
    vi.setSystemTime(END);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(readDoorSyncNotices()).toHaveLength(1));
    expect(screen.queryByText(missingTwo)).not.toBeInTheDocument();
    other.unmount();

    const noticeKeys = Object.keys(window.localStorage).filter((key) => key.startsWith(`${KEY}:`));
    expect(noticeKeys).toHaveLength(1);
    const stored = JSON.stringify([JSON.parse(window.localStorage.getItem(noticeKeys[0]!)!)]);
    expect(stored).not.toMatch(/Alex Example|private-ticket-token|22222222|11111111|33333333/);
    expect(Object.keys(JSON.parse(stored)[0]).sort()).toEqual([
      'cause',
      'expiresAt',
      'id',
      'missing',
      'pending',
      'pendingUntil',
      'uploaded',
    ]);

    // Reopening the door page later still shows the notice.
    const door = render(
      <DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />,
    );
    const warning = await screen.findByText(missingTwo);
    expect(warning).toHaveTextContent(
      "Reconnecting won't upload them. Tell the organiser these check-ins are missing.",
    );
    door.unmount();

    const again = render(
      <DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />,
    );
    expect(await screen.findByText(missingTwo)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText(missingTwo)).not.toBeInTheDocument());
    again.unmount();

    render(<DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />);
    await screen.findByText(/No upcoming published events/);
    expect(screen.queryByText(missingTwo)).not.toBeInTheDocument();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('shows the notice when the scanner is reopened after the event ended', async () => {
    await seed();
    vi.setSystemTime(END + 1000);
    render(
      <ScanClient
        organisationId={ORG}
        eventId={EVENT}
        doorName="Main door"
        eventName="Event"
        userId="44444444-4444-4444-8444-444444444444"
      />,
    );
    expect(await screen.findByText(missingTwo)).toBeInTheDocument();
  });

  it('shows the notice when a legacy pack is deleted during an active event', async () => {
    await putLegacy();
    render(
      <>
        <DoorDataCleanup />
        <ScanClient
          organisationId={ORG}
          eventId={EVENT}
          doorName="Main door"
          eventName="Event"
          userId="44444444-4444-4444-8444-444444444444"
        />
      </>,
    );
    expect(
      await screen.findByText(/1 check-in hadn't synced and was deleted from this phone/),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Door scanner' })).toBeInTheDocument();
  });

  it('shows final upload progress and separates uploaded and missing check-ins', async () => {
    await seed(2);
    setOnline(true);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    upload = async () => {
      calls += 1;
      await gate;
      return calls === 1
        ? json({ result: 'admit' })
        : json({ result: 'invalid', reason: 'revoked' });
    };
    render(<DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />);
    await act(async () => {
      vi.setSystemTime(END);
      await wipeExpiredDoorData();
    });
    expect(await screen.findByText('Uploading check-ins')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
    await act(async () => {
      release();
    });
    expect(await screen.findByText('1 check-in was uploaded successfully.')).toBeInTheDocument();
    expect(
      screen.getByText(/1 check-in hadn't synced and was deleted from this phone/),
    ).toBeInTheDocument();
  });

  it('reports a successful final upload', async () => {
    await seed(1);
    setOnline(true);
    upload = async () => json({ result: 'already_in' });
    vi.setSystemTime(END);
    await wipeExpiredDoorData();
    render(<DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />);
    expect(await screen.findByText('Check-ins uploaded')).toBeInTheDocument();
    expect(screen.queryByText('Check-ins missing')).not.toBeInTheDocument();
  });

  it('treats an interrupted final upload as missing', async () => {
    await seed(1);
    setOnline(true);
    upload = () => new Promise<Response>(() => undefined);
    vi.setSystemTime(END);
    await wipeExpiredDoorData();
    expect(readDoorSyncNotices()[0]).toMatchObject({ pending: 1, missing: 0 });
    vi.setSystemTime(END + FINAL_UPLOAD_NOTICE_MS);
    expect(readDoorSyncNotices()[0]).toMatchObject({ pending: 0, missing: 1 });
  });

  it.each(['door', 'shared'] as const)(
    'clears notices on %s sign-out and does not restore them after an upload',
    async (kind) => {
      await seed(1);
      setOnline(true);
      let release: () => void = () => undefined;
      upload = () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json({ result: 'admit' }));
        });
      vi.setSystemTime(END);
      await wipeExpiredDoorData();
      expect(readDoorSyncNotices()).toHaveLength(1);
      if (kind === 'door') await clearOfflinePacks();
      else await signOut();
      expect(window.localStorage.getItem(KEY)).toBeNull();
      await act(async () => {
        release();
      });
      expect(readDoorSyncNotices()).toEqual([]);
    },
  );

  it('expires old notices and creates none when every check-in was synced', async () => {
    await seed(0);
    vi.setSystemTime(END);
    await wipeExpiredDoorData();
    expect(readDoorSyncNotices()).toEqual([]);

    vi.setSystemTime(START);
    await seed(1);
    vi.setSystemTime(END);
    await wipeExpiredDoorData();
    expect(readDoorSyncNotices()).toHaveLength(1);
    vi.setSystemTime(END + 7 * 24 * 60 * 60 * 1000);
    expect(readDoorSyncNotices()).toEqual([]);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('warns before the end and replaces the ready screen when the event ends', async () => {
    vi.setSystemTime(END - 16 * 60 * 1000);
    render(<DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />);
    fireEvent.click(await screen.findByRole('radio', { name: /Door night/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const start = await screen.findByRole('link', { name: 'Start scanning' });
    expect(screen.getByText(/This phone deletes this event's offline data/)).toBeInTheDocument();

    await act(async () => {
      await recordOfflineScan(makePack(), makeScan(1));
    });
    // Saving a pack notifies the ready screen to recount queued scans.
    await act(async () => {
      await saveOfflinePack(makePack());
    });
    expect(screen.queryByText('Sync check-ins before the event ends')).not.toBeInTheDocument();

    vi.setSystemTime(END - 15 * 60 * 1000);
    // Remounting the warning is covered by the timer; use a fresh ready screen below.
    fireEvent.click(screen.getByRole('button', { name: 'Change event or door' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Sync check-ins before the event ends')).toBeInTheDocument();
    expect(screen.getByText(/This event ends at 8:00 pm/)).toHaveTextContent(
      'Connect to Wi‑Fi to sync 1 scan before then.',
    );

    const ready = await screen.findByRole('link', { name: 'Start scanning' });
    expect(start).not.toBeInTheDocument();
    ready.focus();
    vi.setSystemTime(END);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const heading = await screen.findByRole('heading', { name: 'This event has ended' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole('link', { name: 'Start scanning' })).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText('Do this on Wi‑Fi before doors.')).not.toBeInTheDocument();
    expect(
      await screen.findByText(/1 check-in hadn't synced and was deleted from this phone/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        'This event has ended. Its offline data has been removed from this phone.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change event or door' }));
    expect(await screen.findByRole('heading', { name: /Pick tonight/ })).toBeInTheDocument();
    expect(
      await screen.findByText(/1 check-in hadn't synced and was deleted from this phone/),
    ).toBeInTheDocument();
  });

  it('offers a retry when deleting expired data fails', async () => {
    await seed(1);
    vi.setSystemTime(END);
    const open = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new Error('storage unavailable');
    });
    render(<DoorDeletionStatus eventId={EVENT} />);
    expect(await screen.findByText('Offline data not removed')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'This event has ended. Its offline data has been removed from this phone.',
      ),
    ).not.toBeInTheDocument();
    open.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText(
        'This event has ended. Its offline data has been removed from this phone.',
      ),
    ).toBeInTheDocument();
    expect(readDoorSyncNotices()[0]).toMatchObject({ missing: 1 });
  });
});
