import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CheckInCountDto } from '@onetickets/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveCount } from './LiveCount';

const ORG = '22222222-2222-4222-8222-222222222222';
const EVENT = '33333333-3333-4333-8333-333333333333';
const USER = '11111111-1111-4111-8111-111111111111';
const TICKET_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TICKET_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function countDto(overrides: Partial<CheckInCountDto> = {}): CheckInCountDto {
  return {
    checkedIn: 2,
    issued: 40,
    lastAt: '2026-12-14T09:00:00.000Z',
    doors: [
      {
        doorName: 'Main door',
        admitted: 2,
        lastAt: '2026-12-14T09:00:00.000Z',
        staffEmails: ['door@example.test'],
        presence: 'idle',
        pendingSync: 0,
      },
    ],
    conflicts: [
      {
        ticketId: TICKET_A,
        ticketRef: 'AB12',
        holderName: 'Ada Example',
        doors: [
          { doorName: 'Main door', scannedAt: '2026-12-14T08:50:00.000Z' },
          { doorName: 'Side gate', scannedAt: '2026-12-14T08:55:00.000Z' },
        ],
      },
      {
        ticketId: TICKET_B,
        ticketRef: 'CD34',
        holderName: 'Ben Example',
        doors: [
          { doorName: 'Main door', scannedAt: '2026-12-14T08:40:00.000Z' },
          { doorName: 'Box office', scannedAt: '2026-12-14T08:42:00.000Z' },
        ],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LiveCount conflict Mark as checked', () => {
  it('shows marigold conflicts and dismisses one row on Mark as checked', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/check-ins') && (!init || !init.method || init.method === 'GET')) {
        return Response.json(countDto());
      }
      if (url.includes('/conflicts/') && init?.method === 'POST') {
        return new Response(null, { status: 404 });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveCount organisationId={ORG} eventId={EVENT} userId={USER} />);

    expect(await screen.findByRole('heading', { name: /2 tickets let in twice/i })).toBeVisible();
    expect(screen.getByText(/Ada Example/)).toBeVisible();
    expect(screen.getByText(/Ben Example/)).toBeVisible();

    const buttons = screen.getAllByRole('button', { name: 'Mark as checked' });
    expect(buttons).toHaveLength(2);

    await userEvent.click(buttons[0]!);

    expect(await screen.findByRole('heading', { name: /1 ticket let in twice/i })).toBeVisible();
    expect(screen.queryByText(/Ada Example/)).not.toBeInTheDocument();
    expect(screen.getByText(/Ben Example/)).toBeVisible();
    expect(screen.getByText(/Marked as checked/)).toBeInTheDocument();
  });

  it('removes the marigold section after the last dismiss', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/check-ins') && (!init || !init.method || init.method === 'GET')) {
        return Response.json(
          countDto({
            conflicts: [
              {
                ticketId: TICKET_A,
                ticketRef: 'AB12',
                holderName: 'Ada Example',
                doors: [
                  { doorName: 'Main door', scannedAt: '2026-12-14T08:50:00.000Z' },
                  { doorName: 'Side gate', scannedAt: '2026-12-14T08:55:00.000Z' },
                ],
              },
            ],
          }),
        );
      }
      if (url.includes('/conflicts/') && init?.method === 'POST') {
        return new Response(null, { status: 204 });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveCount organisationId={ORG} eventId={EVENT} userId={USER} />);
    expect(await screen.findByRole('heading', { name: /1 ticket let in twice/i })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Mark as checked' }));

    await vi.waitFor(() => {
      expect(screen.queryByRole('heading', { name: /let in twice/i })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Mark as checked' })).not.toBeInTheDocument();
  });

  it('keeps the row and shows an alert when save fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/check-ins') && (!init || !init.method || init.method === 'GET')) {
        return Response.json(
          countDto({
            conflicts: [
              {
                ticketId: TICKET_A,
                ticketRef: 'AB12',
                holderName: 'Ada Example',
                doors: [
                  { doorName: 'Main door', scannedAt: '2026-12-14T08:50:00.000Z' },
                  { doorName: 'Side gate', scannedAt: '2026-12-14T08:55:00.000Z' },
                ],
              },
            ],
          }),
        );
      }
      if (url.includes('/conflicts/') && init?.method === 'POST') {
        return new Response('nope', { status: 500 });
      }
      return new Response('unexpected', { status: 418 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveCount organisationId={ORG} eventId={EVENT} userId={USER} />);
    const section = await screen.findByRole('heading', { name: /1 ticket let in twice/i });
    await userEvent.click(screen.getByRole('button', { name: 'Mark as checked' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.");
    expect(section).toBeVisible();
    expect(within(section.closest('div')!).getByText(/Ada Example/)).toBeVisible();
  });

  it('omits the conflict section when the API returns none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(countDto({ conflicts: [] }))),
    );
    render(<LiveCount organisationId={ORG} eventId={EVENT} userId={USER} />);
    expect(await screen.findByText(/2 of 40/)).toBeVisible();
    expect(screen.queryByRole('heading', { name: /let in twice/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark as checked' })).not.toBeInTheDocument();
  });

  it('lets a second row dismiss while the first is still Saving…', async () => {
    let releaseFirst!: (value: Response) => void;
    const firstAck = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/check-ins') && (!init || !init.method || init.method === 'GET')) {
        return Response.json(countDto());
      }
      if (url.includes('/conflicts/') && init?.method === 'POST') {
        if (url.includes(TICKET_A)) {
          return firstAck;
        }
        return new Response(null, { status: 204 });
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveCount organisationId={ORG} eventId={EVENT} userId={USER} />);
    expect(await screen.findByRole('heading', { name: /2 tickets let in twice/i })).toBeVisible();

    const [first, second] = screen.getAllByRole('button', { name: 'Mark as checked' });
    await userEvent.click(first!);

    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mark as checked' })).toBeEnabled();

    await userEvent.click(second!);

    await vi.waitFor(() => {
      expect(screen.queryByText(/Ben Example/)).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Ada Example/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    releaseFirst(new Response(null, { status: 204 }));

    await vi.waitFor(() => {
      expect(screen.queryByRole('heading', { name: /let in twice/i })).not.toBeInTheDocument();
    });
  });
});
