import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../identity/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../identity/index.js')>();
  return {
    ...actual,
    recordAudit: vi.fn().mockResolvedValue(undefined),
  };
});

import { ConnectService } from './connect.service.js';
import { FakeStripeConnectGateway } from './stripe-connect.gateway.js';

const ORG = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';

describe('ConnectService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns featureEnabled false when paid tickets are off', async () => {
    const service = new ConnectService(
      {} as never,
      {} as never,
      {
        paidTickets: false,
        stripeSecretKey: null,
        stripePublishableKey: null,
        stripeWebhookSecret: null,
        webUrl: 'http://localhost:3000',
      },
      new FakeStripeConnectGateway(),
    );
    await expect(service.status(ORG, USER)).resolves.toMatchObject({
      featureEnabled: false,
      state: 'not_started',
    });
  });

  it('creates an Express account then an Account Link when none exists', async () => {
    const fake = new FakeStripeConnectGateway();
    const setStripeAccount = vi.fn().mockResolvedValue(undefined);
    const getOrganisation = vi.fn().mockResolvedValue({
      id: ORG,
      stripe_account_id: null,
      stripe_charges_enabled: false,
      stripe_payouts_enabled: false,
      stripe_details_submitted: false,
      stripe_bank_last4: null,
      stripe_bank_name: null,
    });
    const uow = {
      run: (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({}),
    };
    const service = new ConnectService(
      uow as never,
      { getOrganisation, setStripeAccount } as never,
      {
        paidTickets: true,
        stripeSecretKey: 'sk_test_x',
        stripePublishableKey: null,
        stripeWebhookSecret: null,
        webUrl: 'http://localhost:3000',
      },
      fake,
    );

    const result = await service.createAccountLink(ORG, USER, {
      returnPath: '/organiser/events/new/tickets?draft=1',
    });
    expect(setStripeAccount).toHaveBeenCalled();
    expect(result.url).toContain('https://connect.stripe.test/setup/');
  });

  it('refuses account links when Stripe is not configured', async () => {
    const gateway = {
      configured: false,
      createExpressAccount: vi.fn(),
      createAccountLink: vi.fn(),
      retrieveAccount: vi.fn(),
      constructEvent: vi.fn(),
    };
    const service = new ConnectService(
      {} as never,
      {} as never,
      {
        paidTickets: true,
        stripeSecretKey: null,
        stripePublishableKey: null,
        stripeWebhookSecret: null,
        webUrl: 'http://localhost:3000',
      },
      gateway,
    );
    await expect(
      service.createAccountLink(ORG, USER, { returnPath: '/organiser/events/new/tickets' }),
    ).rejects.toMatchObject({ response: { code: 'stripe_not_configured' } });
  });

  it('re-fetches the Account before applying account.updated (not event payload)', async () => {
    const retrieveAccount = vi.fn().mockResolvedValue({
      accountId: 'acct_live',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      bankLast4: '4821',
      bankName: 'ANZ',
      businessName: 'Example Events Pty Ltd',
      statementDescriptor: 'EXAMPLE EVENTS',
    });
    const constructEvent = vi.fn().mockReturnValue({
      type: 'account.updated',
      data: {
        object: {
          id: 'acct_live',
          // Stale / forged payload flags — must be ignored after re-fetch.
          charges_enabled: false,
          payouts_enabled: false,
        },
      },
    });
    const query = vi.fn().mockResolvedValue({ rows: [{ id: ORG }] });
    const uow = {
      run: (_ctx: unknown, fn: (tx: { query: typeof query }) => Promise<unknown>) => fn({ query }),
    };
    const setSellerDetails = vi.fn();
    const service = new ConnectService(
      uow as never,
      { setSellerDetails } as never,
      {
        paidTickets: true,
        stripeSecretKey: 'sk_test_x',
        stripePublishableKey: null,
        stripeWebhookSecret: 'whsec_x',
        webUrl: 'http://localhost:3000',
      },
      {
        configured: true,
        createExpressAccount: vi.fn(),
        createAccountLink: vi.fn(),
        retrieveAccount,
        constructEvent,
      },
    );

    const result = await service.handleAccountUpdated(Buffer.from('{}'), 't=1,v1=x');
    expect(retrieveAccount).toHaveBeenCalledWith('acct_live');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('apply_stripe_connect_snapshot'), [
      'acct_live',
      true,
      true,
      true,
      '4821',
      'ANZ',
    ]);
    expect(setSellerDetails).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      expect.objectContaining({
        businessName: 'Example Events Pty Ltd',
        statementDescriptor: 'EXAMPLE EVENTS',
      }),
    );
    expect(result).toEqual({ ok: true, organisationId: ORG });
  });
});

describe('FakeStripeConnectGateway', () => {
  it('marks an account charge-ready after completeOnboarding', async () => {
    const fake = new FakeStripeConnectGateway();
    const id = await fake.createExpressAccount({ organisationId: ORG });
    fake.completeOnboarding(id);
    await expect(fake.retrieveAccount(id)).resolves.toMatchObject({
      chargesEnabled: true,
      bankLast4: '4821',
      bankName: 'ANZ',
    });
  });
});
