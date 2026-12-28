import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginDoorRequest,
  clearOfflinePacks,
  recordOfflineScan,
  saveOfflinePack,
  updateDoorEventEnd,
  type QueuedScan,
} from '@/lib/offline-pack';
import { DoorClient } from './DoorClient';
import { SignOutButton } from '../organiser/SignOutButton';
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

const TICKET = '22222222-2222-4222-8222-222222222222';
const accessGone =
  'The offline door data for this organisation was cleared because you no longer have access.';
const userGone =
  'The offline door data on this phone was cleared because the signed-in user changed or signed out.';

function respond(pick: (url: string, init?: RequestInit) => Response | Promise<Response> | null) {
  const original = globalThis.fetch;
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    return (await pick(String(input), init)) ?? original(input, init);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function openReadyScreen() {
  render(<DoorClient organisationId={ORG} organisationName="Door Club" userId={USER} />);
  fireEvent.click(await screen.findByRole('radio', { name: /Door night/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('link', { name: 'Start scanning' });
}

describe('door data cleared by the server (SEC-31)', () => {
  it('clears the scanner when the session was revoked, and explains it', async () => {
    await seed(1);
    setOnline(true);
    respond(() => json({ code: 'not_signed_in' }, 401));
    render(scanner());

    const heading = await screen.findByRole('heading', { name: 'Door data cleared' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(await screen.findByText(userGone)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('link', { name: 'Go to door check-in' })).toHaveAttribute(
      'href',
      '/door',
    );
    expect(await rawPacks()).toHaveLength(0);

    setOnline(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(
      screen.getByText('Connect to Wi‑Fi or mobile data to go to door check-in.'),
    ).toBeInTheDocument();
  });

  it('clears the scanner when access to the organisation was removed', async () => {
    await seed(1);
    setOnline(true);
    respond(() => json({ code: 'not_a_member' }, 404));
    render(scanner());
    expect(await screen.findByText(accessGone)).toBeInTheDocument();
    expect(screen.queryByLabelText('Ticket token')).not.toBeInTheDocument();
    expect(await rawPacks()).toHaveLength(0);
  });

  it('keeps scanning when the server is failing', async () => {
    await seed(0);
    setOnline(true);
    const fetchMock = respond(() => json({ code: 'unavailable' }, 503));
    render(scanner());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.getByRole('heading', { name: 'Door scanner' })).toBeInTheDocument();
    expect(await rawPacks()).toHaveLength(1);
  });

  it('explains on the ready screen why the pack is gone, until it is downloaded again', async () => {
    await openReadyScreen();
    await act(async () => {
      await clearOfflinePacks();
    });
    expect(await screen.findByText(userGone)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry download' }));
    await screen.findByRole('link', { name: 'Start scanning' });
    expect(screen.queryByText(userGone)).not.toBeInTheDocument();
  });
});

describe('warning before sign-out deletes unsynced check-ins (SEC-31)', () => {
  function signOuts(mock: ReturnType<typeof respond>) {
    return mock.mock.calls.filter(([input]) => String(input).endsWith('/auth/sign-out')).length;
  }

  it('lets door staff stay signed in, or sign out anyway', async () => {
    await openReadyScreen();
    await recordOfflineScan(makePack(), makeScan(1));
    const fetchMock = respond(() => null);
    const button = screen.getByRole('button', { name: 'Sign out' });

    button.focus();
    fireEvent.click(button);
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Sign out and delete check-ins?',
    });
    expect(dialog).toHaveTextContent(
      "1 check-in hasn't synced. Signing out will delete it from this phone.",
    );
    const stay = screen.getByRole('button', { name: 'Stay signed in' });
    expect(stay).toHaveFocus();
    fireEvent.keyDown(stay, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Sign out anyway' })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(signOuts(fetchMock)).toBe(0);
    expect(await rawPacks()).toHaveLength(1);

    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out anyway' }));
    await waitFor(() => expect(signOuts(fetchMock)).toBe(1));
    await waitFor(async () => expect(await rawPacks()).toHaveLength(0));
  });

  it('warns from the organiser header too', async () => {
    await seed(0);
    const saved = makePack();
    await recordOfflineScan(saved, makeScan(1));
    await recordOfflineScan(saved, makeScan(2));
    const fetchMock = respond(() => null);
    render(<SignOutButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      "2 check-ins haven't synced. Signing out will delete them from this phone.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
    expect(signOuts(fetchMock)).toBe(0);
  });

  it('signs out without asking when nothing is waiting to sync', async () => {
    await openReadyScreen();
    const fetchMock = respond(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(signOuts(fetchMock)).toBe(1));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('scanner results and uploads (SEC-31)', () => {
  /** Another tab stores a pack with the ticket revoked, without this screen hearing about it. */
  function revokeQuietly(): Promise<void> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('onetickets-door');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('packs', 'readwrite');
        const store = tx.objectStore('packs');
        const request = store.get(EVENT) as IDBRequest<OfflinePackDto>;
        request.onsuccess = () => {
          const stored = request.result;
          store.put({
            ...stored,
            tickets: stored.tickets.map((ticket) => ({ ...ticket, revoked: true })),
          });
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
  }

  it('shows "Not valid" for a name check-in of a ticket revoked in another tab', async () => {
    await seed(0);
    render(scanner());
    fireEvent.click(await screen.findByRole('button', { name: 'Find guest by name' }));
    await waitFor(() => expect(screen.getByText('Offline')).toBeInTheDocument());
    await act(async () => undefined);
    fireEvent.change(screen.getByLabelText('Name or stub code'), { target: { value: 'Al' } });
    await screen.findByText('Alex Example');
    await revokeQuietly();
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByRole('heading', { name: 'Not valid' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Do not admit.');
  });

  it('shows the count when another refresh of the same event finishes first', async () => {
    await seed(0);
    setOnline(true);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const later = new Date(END + 60 * 60_000).toISOString();
    const fetchMock = respond(async (url, init) => {
      if (!url.endsWith('/check-ins') || init?.method) return null as unknown as Response;
      await held;
      return json({
        userId: USER,
        checkedIn: 0,
        issued: 1,
        endsAt: new Date(END).toISOString(),
        serverTime: new Date().toISOString(),
      });
    });
    render(scanner());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const newer = (await beginDoorRequest())!;
    await act(async () => {
      await updateDoorEventEnd(ORG, EVENT, later, 0, newer, { userId: USER });
    });
    await act(async () => release());
    expect(await screen.findByText('0 of 1 checked in')).toBeInTheDocument();
    // The older response still can't replace the newer end time.
    expect((await rawPacks())[0]?.endsAt).toBe(later);
  });

  it('uploads a queued check-in once when the phone reconnects', async () => {
    await seed(1);
    render(scanner());
    await screen.findByText(/1 to sync/);
    let posts = 0;
    respond((_url, init) => {
      if (init?.method !== 'POST') return null;
      posts += 1;
      return json({
        result: 'admit',
        ticketId: TICKET,
        holderName: 'Alex Example',
        ticketTypeName: 'General',
        doorName: 'Main door',
        scannedAt: new Date().toISOString(),
      });
    });
    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByText('Synced 1 scan.')).toBeInTheDocument();
    expect(posts).toBe(1);
  });
});
