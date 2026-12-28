import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicEventDto } from '@onetickets/shared';
import { publicEvent } from '@/test/event-fixture';
import { Checkout } from './Checkout';

// Mock useRouter
const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

describe('Checkout component (S2-2)', () => {
  let event: PublicEventDto;

  beforeEach(() => {
    vi.clearAllMocks();
    event = publicEvent({
      name: 'Pottery Workshop',
      slug: 'pottery-workshop',
      organiser: { name: 'Clay Studio' },
      ticketTypes: [
        {
          id: 'tt_1',
          name: 'General Admission',
          allInPriceCents: 0,
          spotsLeft: 5,
          onSale: true,
          maxPerOrder: 4,
          soldOut: false,
        },
        {
          id: 'tt_2',
          name: 'Early Bird',
          allInPriceCents: 0,
          spotsLeft: 0,
          onSale: true,
          maxPerOrder: 2,
          soldOut: true,
        },
      ],
    });

    // Mock fetch for API calls
    global.fetch = vi.fn().mockImplementation((input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/public/holds')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              id: 'hold_123',
              ticketTypeId: 'tt_1',
              eventId: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
              quantity: 1,
              token: 'test-token',
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              createdAt: new Date().toISOString(),
            }),
        } as Response);
      }
      if (url.includes('/api/public/orders')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              orderId: 'ord_123',
              ticketKey: 'k_abc123',
              email: 'alex@example.test',
              event: {
                slug: event.slug,
                name: event.name,
                startsAt: event.startsAt,
                endsAt: event.endsAt,
                timeZone: event.timeZone,
                venue: event.venue,
                organiser: event.organiser,
              },
              tickets: [],
            }),
        } as Response);
      }
      return Promise.reject(new Error(`Unhandled fetch: ${url}`));
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    cleanup();
  });

  it('renders heading, hold notice, ticket steppers, details inputs, and CTA (Row 2.1)', () => {
    render(<Checkout event={event} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Get your tickets' })).toBeInTheDocument();
    expect(screen.getByText('← Pottery Workshop')).toHaveAttribute('href', '/e/pottery-workshop');

    // Hold notice
    const holdNotice = screen.getByRole('status');
    expect(holdNotice).toHaveTextContent(
      "We're holding 1 ticket for you while you finish. Take your time.",
    );

    // Ticket rows
    expect(screen.getByText('General Admission')).toBeInTheDocument();
    expect(screen.getByText('Free · up to 4 per order')).toBeInTheDocument();

    // Sold out row
    expect(screen.getByText('Early Bird')).toBeInTheDocument();
    expect(screen.getByText('Free · all taken')).toBeInTheDocument();
    expect(screen.getByText('Sold out')).toBeInTheDocument();

    // Details inputs
    expect(
      screen.getByRole('heading', { level: 2, name: "Who's the ticket for?" }),
    ).toBeInTheDocument();
    expect(screen.getByText('Both fields are required.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
    expect(
      screen.getByText("We'll email your tickets here. No account or password needed."),
    ).toBeInTheDocument();

    // Opt-in
    const optIn = screen.getByRole('checkbox', {
      name: 'Send me news about future events from Clay Studio (optional)',
    });
    expect(optIn).toBeInTheDocument();
    expect(optIn).not.toBeChecked();

    // Primary CTA
    expect(screen.getByRole('button', { name: 'Get 1 free ticket' })).toBeInTheDocument();
  });

  it('preselects 1 for first available ticket type and updates stepper count on click (Row 2.2)', async () => {
    const user = userEvent.setup();
    render(<Checkout event={event} />);

    // Count is initially 1
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get 1 free ticket' })).toBeInTheDocument();

    // Increment to 2
    const plusBtn = screen.getByRole('button', { name: 'Increase quantity for General Admission' });
    await user.click(plusBtn);

    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get 2 free tickets' })).toBeInTheDocument();

    // Decrement twice to 0
    const minusBtn = screen.getByRole('button', {
      name: 'Decrease quantity for General Admission',
    });
    await user.click(minusBtn);
    await user.click(minusBtn);

    expect(screen.getByText('0')).toBeInTheDocument();
    const zeroBtn = screen.getByRole('button', { name: 'Choose at least 1 ticket' });
    expect(zeroBtn).toBeDisabled();
  });

  it('validates required fields with inline errors and focuses first invalid field (Row 2.7)', async () => {
    const user = userEvent.setup();
    render(<Checkout event={event} />);

    const submitBtn = screen.getByRole('button', { name: 'Get 1 free ticket' });
    await user.click(submitBtn);

    // Name empty error
    expect(screen.getByText('Enter the name for the ticket')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveFocus();

    // Type name
    await user.type(screen.getByLabelText('Name'), 'Morgan Lee');
    await user.click(submitBtn);

    // Email empty error
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toHaveFocus();

    // Type email without @
    await user.type(screen.getByLabelText('Email address'), 'morganexample.com');
    await user.click(submitBtn);
    expect(screen.getByText('Add an @, like jordan@example.com')).toBeInTheDocument();

    // Type email with @ but missing domain dot
    await user.clear(screen.getByLabelText('Email address'));
    await user.type(screen.getByLabelText('Email address'), 'morgan@example');
    await user.click(submitBtn);
    expect(screen.getByText('Add the part after the @, like gmail.com')).toBeInTheDocument();
  });

  it('submits order and redirects to /tickets/:orderRef (Row 2.8)', async () => {
    const user = userEvent.setup();
    render(<Checkout event={event} />);

    await user.type(screen.getByLabelText('Name'), 'Alex Example');
    await user.type(screen.getByLabelText('Email address'), 'alex@example.test');

    const submitBtn = screen.getByRole('button', { name: 'Get 1 free ticket' });
    await user.click(submitBtn);

    expect(mockPush).toHaveBeenCalledWith('/tickets/ord_123#key=k_abc123');
  });

  it('handles ran-out at submit: displays error alert and updates steppers (Row 2.5)', async () => {
    const user = userEvent.setup();

    // Mock API returning 409 insufficient_spots
    vi.mocked(global.fetch).mockImplementation((url: string | URL | Request) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('/api/public/holds')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ id: 'h_1', ticketTypeId: 'tt_1', token: 'tok_1' }),
        } as Response);
      }
      if (urlStr.includes('/api/public/orders')) {
        return Promise.resolve({
          ok: false,
          status: 409,
          json: () =>
            Promise.resolve({
              code: 'insufficient_spots',
              spotsLeft: 1,
            }),
        } as Response);
      }
      return Promise.reject(new Error(urlStr));
    });

    render(<Checkout event={event} />);

    // Select 2 tickets
    await user.click(
      screen.getByRole('button', { name: 'Increase quantity for General Admission' }),
    );
    expect(screen.getByRole('button', { name: 'Get 2 free tickets' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Name'), 'Alex Example');
    await user.type(screen.getByLabelText('Email address'), 'alex@example.test');

    await user.click(screen.getByRole('button', { name: 'Get 2 free tickets' }));

    // Alert should appear
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Only 1 General Admission ticket was left.');
    expect(alert).toHaveTextContent("We've changed your order to 1. Check it and try again.");
  });

  it.each(['holds', 'orders'])(
    'explains that a ticket became paid when the api refuses %s (S4-2)',
    async (refusedPath) => {
      const user = userEvent.setup();
      vi.mocked(global.fetch).mockImplementation(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes(`/api/public/${refusedPath}`)) {
          return new Response(JSON.stringify({ code: 'payment_required' }), { status: 422 });
        }
        return new Response(JSON.stringify({ id: 'h_1', ticketTypeId: 'tt_1', token: 'tok_1' }));
      });
      render(<Checkout event={event} />);
      await user.type(screen.getByLabelText('Name'), 'Alex Example');
      await user.type(screen.getByLabelText('Email address'), 'alex@example.test');
      await user.click(screen.getByRole('button', { name: 'Get 1 free ticket' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('These tickets now need payment.');
      expect(alert).toHaveTextContent('Nothing was booked.');
      expect(mockPush).not.toHaveBeenCalled();
    },
  );
});

describe('Checkout paid pricing (S4-2)', () => {
  let holds: string[] = [];
  const paidEvent = () =>
    publicEvent({
      slug: 'paid-night',
      priceFromAllInCents: 5335,
      ticketTypes: [
        {
          id: 'tt_paid',
          name: 'General Admission',
          allInPriceCents: 5335,
          spotsLeft: 5,
          onSale: true,
          maxPerOrder: 4,
          soldOut: false,
        },
        {
          id: 'tt_free',
          name: 'Guest',
          allInPriceCents: 0,
          spotsLeft: 5,
          onSale: true,
          maxPerOrder: 2,
          soldOut: false,
        },
      ],
    });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function mock(failFirst = false) {
    const quotes: unknown[] = [];
    holds = [];
    let fail = failFirst;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/api/public/holds')) {
          holds.push(url);
          return Promise.resolve(
            new Response(JSON.stringify({ id: 'h_1', ticketTypeId: 'tt_free', token: 'tok_1' })),
          );
        }
        if (url === '/api/public/events/paid-night/pricing') {
          const body = JSON.parse(String(init?.body)) as { items: { quantity: number }[] };
          quotes.push(body);
          if (fail) {
            fail = false;
            return Promise.resolve(new Response('{}', { status: 503 }));
          }
          const quantity = body.items[0]!.quantity;
          const two = quantity === 2;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                currency: 'AUD',
                quantity,
                ticketPriceCents: two ? 10000 : 5000,
                buyerFeesCents: two ? 670 : 335,
                buyerPaysCents: two ? 10670 : 5335,
              }),
            ),
          );
        }
        return Promise.reject(new Error(`Unhandled fetch: ${url}`));
      }),
    );
    return quotes;
  }

  it('shows all-in prices and asks the server for the total using ids and quantities', async () => {
    const user = userEvent.setup();
    const quotes = mock();
    render(<Checkout event={paidEvent()} />);
    expect(screen.getByText('A$53.35 each, all-in · up to 4 per order')).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Order summary' });
    expect(await within(summary).findByText('A$53.35')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Increase quantity for General Admission' }),
    );
    expect(await within(summary).findByText('A$106.70')).toBeInTheDocument();
    expect(quotes.at(-1)).toEqual({ items: [{ ticketTypeId: 'tt_paid', quantity: 2 }] });
    expect(screen.getByRole('button', { name: 'Paid checkout opens soon' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Increase quantity for Guest' }));
    expect(within(summary).getByText('Free')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get 1 free ticket' })).toBeEnabled();
  });

  it('retries a checkout total that failed to load', async () => {
    const user = userEvent.setup();
    mock(true);
    render(<Checkout event={paidEvent()} />);
    expect(await screen.findByText("Couldn't load the total.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const summary = screen.getByRole('region', { name: 'Order summary' });
    expect(summary).toHaveFocus();
    expect(await within(summary).findByText('A$53.35')).toBeInTheDocument();
  });

  it('never holds paid tickets, and releases a free hold when a paid one is chosen', async () => {
    const user = userEvent.setup();
    mock();
    render(<Checkout event={paidEvent()} />);
    await screen.findByText('A$53.35');
    expect(holds).toEqual([]);
    expect(screen.queryByText(/We're holding/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Increase quantity for Guest' }));
    expect(screen.getByText(/We're holding 1 ticket/)).toBeInTheDocument();
    await waitFor(() => expect(holds).toEqual(['/api/public/holds']));

    await user.click(
      screen.getByRole('button', { name: 'Increase quantity for General Admission' }),
    );
    await waitFor(() =>
      expect(holds).toEqual(['/api/public/holds', '/api/public/holds/h_1/release']),
    );
    expect(screen.queryByText(/We're holding/)).not.toBeInTheDocument();
  });

  it('says so when the price changed after the page loaded', async () => {
    mock();
    const event = paidEvent();
    event.ticketTypes[0]!.allInPriceCents = 4268;
    render(<Checkout event={event} />);
    expect(await screen.findByText(/The price has changed since/)).toBeInTheDocument();
    expect(screen.queryByText(/This is the price you saw/)).not.toBeInTheDocument();
  });
});
