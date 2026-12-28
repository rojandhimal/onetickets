import type { EventDraftDto, PricingBreakdown, TicketTypeInput } from '@onetickets/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketEditStore, TicketEdits } from '@/lib/ticket-edit';
import { generalAdmission, readyEvent } from '@/test/event-fixture';
import { TicketsStep } from './TicketsStep';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const passed: PricingBreakdown = {
  currency: 'AUD',
  quantity: 1,
  ticketPriceCents: 5000,
  bookingFeeCents: 200,
  processingFeeCents: 115,
  addedGstCents: 20,
  feesCents: 335,
  buyerFeesCents: 335,
  buyerPaysCents: 5335,
  organiserNetCents: 5000,
  platformRevenueCents: 335,
  ticketGstCents: 455,
  feesGstCents: 20,
};
const absorbed: PricingBreakdown = {
  ...passed,
  buyerFeesCents: 0,
  buyerPaysCents: 5000,
  organiserNetCents: 4665,
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

describe('Tickets step paid pricing (S4-2)', () => {
  let current: EventDraftDto;
  let saves: TicketTypeInput[];
  let failPreview: boolean;

  beforeEach(() => {
    current = readyEvent({ paidTicketsEnabled: true, priceFromAllInCents: 0 });
    saves = [];
    failPreview = false;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost:3000');
        if (url.pathname.endsWith('/connect')) {
          return json({ featureEnabled: true, state: 'not_started' });
        }
        if (url.pathname.endsWith('/pricing')) {
          if (failPreview) return json({ code: 'unavailable' }, 503);
          return json(url.searchParams.get('absorbFees') === 'true' ? absorbed : passed);
        }
        if (url.pathname.includes('/ticket-types/') && init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as TicketTypeInput;
          saves.push(body);
          if (body.priceCents === 10 && body.absorbFees) {
            return json(
              {
                code: 'fees_exceed_price',
                field: 'priceCents',
                message:
                  'The fees are more than this price. Raise the price or pass the fees on to buyers.',
              },
              422,
            );
          }
          const pricing = body.absorbFees ? absorbed : passed;
          current = {
            ...current,
            version: current.version + 1,
            ticketTypes: [{ ...generalAdmission, ...body, pricing }],
          };
          return json(current);
        }
        return Promise.reject(new Error(`Unhandled fetch: ${url}`));
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function show() {
    const data = new Map<string, TicketEdits>();
    const store: TicketEditStore = {
      get: async (key) => data.get(key) ?? null,
      put: async (key, value) => {
        data.set(key, value);
      },
      remove: async (key) => {
        data.delete(key);
      },
    };
    function Harness() {
      const [event, setEvent] = useState(current);
      return (
        <TicketsStep
          event={event}
          headingRef={createRef<HTMLHeadingElement>()}
          store={store}
          onTicketChanged={setEvent}
        />
      );
    }
    return render(<Harness />);
  }

  it('keeps paid pricing hidden while paid tickets are off', () => {
    current = readyEvent();
    show();
    expect(screen.queryByRole('button', { name: 'Paid' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Price')).not.toBeInTheDocument();
    expect(screen.getByText('Free ticket. No fees for you or your guests.')).toBeVisible();
  });

  it('shows server prices, saves paid tickets and switches to absorbed fees', async () => {
    const user = userEvent.setup();
    show();
    expect(screen.queryByRole('region', { name: 'Set up payouts' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    expect(await screen.findByRole('region', { name: 'Set up payouts' })).toBeVisible();

    const price = screen.getByLabelText('Price');
    expect(price).toHaveAccessibleDescription('In Australian dollars, before fees.');
    expect(screen.getByText('A$')).toBeVisible();
    await user.type(price, '50');
    const calculator = screen.getByRole('region', { name: 'Fee calculator' });
    expect(await within(calculator).findByText('A$53.35')).toBeVisible();
    expect(within(calculator).getByText('A$3.35')).toBeVisible();
    expect(within(calculator).getByText('A$50.00')).toBeVisible();

    await user.tab();
    await waitFor(() =>
      expect(saves.at(-1)).toMatchObject({ priceCents: 5000, absorbFees: false }),
    );

    const absorb = screen.getByRole('checkbox', { name: "I'll absorb the fees" });
    expect(absorb).not.toBeChecked();
    await user.click(absorb);
    expect(await within(calculator).findByText('A$46.65')).toBeVisible();
    await waitFor(() => expect(saves.at(-1)).toMatchObject({ priceCents: 5000, absorbFees: true }));

    await user.click(screen.getByRole('button', { name: 'Free' }));
    await waitFor(() => expect(saves.at(-1)).toMatchObject({ priceCents: 0, absorbFees: false }));
    expect(screen.queryByLabelText('Price')).not.toBeInTheDocument();
  });

  it('does not save an invalid price and shows a refused price on the field', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    const price = screen.getByLabelText('Price');
    await user.type(price, '1.234');
    await user.tab();
    expect(price).toHaveAttribute('aria-invalid', 'true');
    expect(saves).toEqual([]);

    await user.click(screen.getByRole('checkbox', { name: "I'll absorb the fees" }));
    await user.clear(price);
    await user.type(price, '0.10');
    await user.tab();
    await waitFor(() =>
      expect(price).toHaveAccessibleDescription(/The fees are more than this price/),
    );
  });

  it('accepts a pasted price with a currency prefix and thousands separator', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    await user.click(screen.getByLabelText('Price'));
    await user.paste('A$1,000.50');
    await user.tab();
    await waitFor(() => expect(saves.at(-1)).toMatchObject({ priceCents: 100_050 }));
  });

  it('lets a saved paid ticket switch to free while paid tickets are off', async () => {
    const user = userEvent.setup();
    current = readyEvent({ ticketTypes: [{ ...generalAdmission, priceCents: 5000 }] });
    show();
    expect(screen.getByText('Paid tickets are not available yet.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Switch to free ticket' }));
    await waitFor(() => expect(saves.at(-1)).toMatchObject({ priceCents: 0 }));
    expect(screen.getByText('Free ticket. No fees for you or your guests.')).toBeVisible();
  });

  it('lets the organiser retry when the calculator cannot load', async () => {
    const user = userEvent.setup();
    failPreview = true;
    show();
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    await user.type(screen.getByLabelText('Price'), '50');
    expect(await screen.findByText("Couldn't load the fee calculator.")).toBeVisible();
    failPreview = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('region', { name: 'Fee calculator' })).toHaveFocus();
    expect(await screen.findByText('A$53.35')).toBeVisible();
  });
});
