import type { EventDraftDto, TicketTypeInput } from '@onetickets/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDraftStore } from '@/lib/draft-store';
import type { TicketEdits } from '@/lib/ticket-edit';
import { generalAdmission, readyEvent } from '@/test/event-fixture';
import { PAID_PRICE_ERROR } from './TicketPricingFields';
import { Wizard } from './Wizard';

vi.mock('next/navigation', () => ({
  usePathname: () => '/organiser/events/new/tickets',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

describe('wizard with an incomplete paid ticket (S4-2)', () => {
  let current: EventDraftDto;
  let saves: TicketTypeInput[];
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    current = readyEvent({
      lastStep: 'tickets',
      paidTicketsEnabled: true,
      ticketTypes: [generalAdmission, { ...generalAdmission, id: 'tt_2', name: 'Second ticket' }],
    });
    saves = [];
    navigate = vi.spyOn(window.history, 'pushState');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(String(input), 'http://localhost:3000').pathname;
        if (path.endsWith('/connect')) {
          return Response.json({ featureEnabled: false, state: 'not_started' });
        }
        if (path.endsWith('/pricing')) {
          return Response.json({
            buyerPaysCents: 5335,
            feesCents: 335,
            organiserNetCents: 5000,
          });
        }
        if (path.includes('/ticket-types/') && init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as TicketTypeInput;
          const id = path.split('/').at(-1);
          saves.push(body);
          current = {
            ...current,
            version: current.version + 1,
            ticketTypes: current.ticketTypes.map((t) => (t.id === id ? { ...t, ...body } : t)),
          };
          return Response.json(current);
        }
        if (path.endsWith('/ticket-types') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as TicketTypeInput;
          saves.push(body);
          current = {
            ...current,
            version: current.version + 1,
            ticketTypes: [...current.ticketTypes, { ...generalAdmission, ...body, id: 'tt_3' }],
          };
          return Response.json(current);
        }
        if (init?.method === 'PATCH') return Response.json(current);
        return Response.json({});
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function show() {
    render(
      <Wizard initialEvent={current} userId="u_1" ticketStore={memoryDraftStore<TicketEdits>()} />,
    );
  }

  function expectBlocked() {
    expect(screen.getByText(PAID_PRICE_ERROR)).toBeVisible();
    expect(screen.getByLabelText('Price')).toHaveFocus();
    expect(screen.getByLabelText('Price')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    expect(saves).toEqual([]);
  }

  it.each(['Next: details', 'Back to basics', '4 Review'])(
    'stays on the ticket and focuses Price when leaving through %s',
    async (name) => {
      const user = userEvent.setup();
      show();
      await user.click(screen.getByRole('button', { name: 'Paid' }));
      expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();
      expect(screen.queryByText(PAID_PRICE_ERROR)).not.toBeInTheDocument();

      const link = screen.getByRole('link', {
        name: (accessible) => accessible.replace(/\s+/g, ' ').includes(name),
      });
      fireEvent.click(link);
      expectBlocked();
    },
  );

  it('does not switch to another ticket or start a new one until the price is resolved', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Paid' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Second ticket ticket' }));
    expectBlocked();
    expect(screen.getByLabelText('Ticket name')).toHaveValue('General admission');

    fireEvent.click(screen.getByRole('button', { name: 'Add another ticket type' }));
    expectBlocked();
    expect(screen.getByLabelText('Ticket name')).toHaveValue('General admission');

    await user.type(screen.getByLabelText('Price'), '50');
    await user.click(screen.getByRole('link', { name: /Next: details/ }));
    await waitFor(() => expect(saves.at(-1)).toMatchObject({ priceCents: 5000 }));
    expect(navigate).toHaveBeenCalledWith(null, '', '/organiser/events/new/details?draft=evt_1');
  });

  it('keeps a new paid ticket and allows leaving after choosing Free again', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Add another ticket type' }));
    await user.type(screen.getByLabelText('Ticket name'), 'Late entry');
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    expect(screen.queryByText('Draft saved')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: /Next: details/ }));
    expectBlocked();
    fireEvent.click(screen.getByRole('button', { name: 'Edit General admission ticket' }));
    expectBlocked();
    expect(screen.getByRole('button', { name: 'Paid' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Edit Second ticket ticket' }));
    expectBlocked();
    await user.click(screen.getByRole('button', { name: 'Free' }));
    await user.click(screen.getByRole('link', { name: /Next: details/ }));
    expect(navigate).toHaveBeenCalledWith(null, '', '/organiser/events/new/details?draft=evt_1');
  });

  it('allows switching tickets after switching back to Free', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    await user.click(screen.getByRole('button', { name: 'Free' }));
    await waitFor(() => expect(screen.getByText('Draft saved')).toBeVisible());
    await user.click(screen.getByRole('button', { name: 'Edit Second ticket ticket' }));
    await waitFor(() => expect(screen.getByLabelText('Ticket name')).toHaveValue('Second ticket'));
  });
});
