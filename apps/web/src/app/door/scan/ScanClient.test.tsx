import 'fake-indexeddb/auto';
import type { OfflinePackDto } from '@onetickets/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoorDataCleanup } from '@/components/DoorDataCleanup';
import {
  clearOfflinePacks,
  loadOfflinePack,
  recordOfflineScan,
  saveOfflinePack,
  subscribeDoorChanges,
} from '@/lib/offline-pack';
import { ScanClient } from './ScanClient';

const ORG = '33333333-3333-4333-8333-333333333333';
const EVENT = '11111111-1111-4111-8111-111111111111';

let endsAt: number;

function pack(): OfflinePackDto {
  return {
    organisationId: ORG,
    userId: '44444444-4444-4444-8444-444444444444',
    eventId: EVENT,
    downloadedAt: new Date().toISOString(),
    endsAt: new Date(endsAt).toISOString(),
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

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

beforeEach(async () => {
  await clearOfflinePacks();
  endsAt = Date.now() + 60_000;
  setOnline(false);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (!navigator.onLine) throw new Error('offline');
      return new Response(
        JSON.stringify({
          checkedIn: 0,
          issued: 1,
          lastAt: null,
          doors: [],
          conflicts: [],
          pendingSync: 0,
          endsAt: new Date(endsAt).toISOString(),
          serverTime: new Date().toISOString(),
        }),
        { status: 200 },
      );
    }),
  );
});

afterEach(async () => {
  vi.useRealTimers();
  await clearOfflinePacks();
  vi.unstubAllGlobals();
  setOnline(true);
});

function renderScanner() {
  return render(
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
}

describe('ScanClient at event end (SEC-27)', () => {
  it('checks in offline before the end and clears the screen when the event ends', async () => {
    await saveOfflinePack(pack());
    renderScanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Find guest by name' }));
    const input = screen.getByLabelText('Name or stub code');

    await waitFor(async () => {
      fireEvent.change(input, { target: { value: '' } });
      fireEvent.change(input, { target: { value: 'Al' } });
      expect(screen.getByText('Alex Example')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Admit 1')).toBeInTheDocument();
    expect((await loadOfflinePack(EVENT))?.checkIns).toHaveLength(1);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(endsAt);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const heading = await screen.findByRole('heading', { name: 'This event has ended' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    expect(
      await screen.findByText(/1 check-in hadn't synced and was deleted from this phone/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Connect to Wi‑Fi or mobile data to choose another event.'),
    ).toBeInTheDocument();
    expect(await loadOfflinePack(EVENT)).toBeNull();
  });

  it('wipes data automatically when the timer reaches the event end', async () => {
    endsAt = Date.now() + 400;
    await saveOfflinePack(pack());
    const wiped = vi.fn();
    const unsubscribe = subscribeDoorChanges((change) => {
      if (change.wipes.length > 0) wiped(change.wipes);
    });
    render(
      <>
        <DoorDataCleanup />
        <p>Another page</p>
      </>,
    );
    try {
      await waitFor(
        () =>
          expect(wiped).toHaveBeenCalledWith([
            { eventId: EVENT, reason: 'ended', unsyncedScans: 0 },
          ]),
        { timeout: 3000 },
      );
    } finally {
      unsubscribe();
    }
  });

  it('shows the ended screen when the server reports an ended event and no pack remains', async () => {
    setOnline(true);
    endsAt = Date.now() - 1000;
    renderScanner();
    expect(
      await screen.findByRole('heading', { name: 'This event has ended' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Ticket token')).not.toBeInTheDocument();
  });

  it('syncs queued scans normally before the event ends', async () => {
    const saved = pack();
    await saveOfflinePack(saved);
    await recordOfflineScan(saved, {
      id: 'scan-1',
      organisationId: ORG,
      userId: '44444444-4444-4444-8444-444444444444',
      eventId: EVENT,
      doorName: 'Main door',
      clientCheckInId: '66666666-6666-4666-8666-666666666666',
      queuedAt: new Date().toISOString(),
      kind: 'name_search',
      ticketId: '22222222-2222-4222-8222-222222222222',
    });
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              result: 'admit',
              ticketId: '22222222-2222-4222-8222-222222222222',
              holderName: 'Alex Example',
              ticketTypeName: 'General',
              doorName: 'Main door',
              scannedAt: new Date().toISOString(),
            }),
            { status: 200 },
          );
        }
        return original(input, init);
      }),
    );
    setOnline(true);
    renderScanner();
    expect(await screen.findByText('Synced 1 scan.')).toBeInTheDocument();
    expect(await loadOfflinePack(EVENT)).not.toBeNull();
  });
});
