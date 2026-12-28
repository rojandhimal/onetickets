import { Inject, Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { PAYMENTS_CONFIG, type PaymentsConfig } from './payments.config.js';

export type StripeAccountSnapshot = {
  accountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  bankLast4: string | null;
  bankName: string | null;
  /** Trading or company name, for the seller line. Never a sole trader's own name. */
  businessName: string | null;
  statementDescriptor: string | null;
};

export const STRIPE_CONNECT_GATEWAY = Symbol('STRIPE_CONNECT_GATEWAY');

export interface StripeConnectGateway {
  /** True when a real or test Stripe client is configured. */
  configured: boolean;
  createExpressAccount(params: { organisationId: string; email?: string }): Promise<string>;
  createAccountLink(params: {
    accountId: string;
    returnUrl: string;
    refreshUrl: string;
  }): Promise<string>;
  retrieveAccount(accountId: string): Promise<StripeAccountSnapshot>;
  constructEvent(rawBody: Buffer, signature: string): Stripe.Event;
}

@Injectable()
export class LiveStripeConnectGateway implements StripeConnectGateway {
  private readonly stripe: Stripe | null;

  constructor(@Inject(PAYMENTS_CONFIG) private readonly config: PaymentsConfig) {
    this.stripe = config.stripeSecretKey
      ? new Stripe(config.stripeSecretKey, { apiVersion: '2025-02-24.acacia' })
      : null;
  }

  get configured(): boolean {
    return this.stripe !== null;
  }

  async createExpressAccount(params: { organisationId: string; email?: string }): Promise<string> {
    const stripe = this.requireStripe();
    const account = await stripe.accounts.create({
      type: 'express',
      country: 'AU',
      email: params.email,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      business_type: 'individual',
      metadata: { organisationId: params.organisationId },
    });
    return account.id;
  }

  async createAccountLink(params: {
    accountId: string;
    returnUrl: string;
    refreshUrl: string;
  }): Promise<string> {
    const stripe = this.requireStripe();
    const link = await stripe.accountLinks.create({
      account: params.accountId,
      type: 'account_onboarding',
      return_url: params.returnUrl,
      refresh_url: params.refreshUrl,
    });
    return link.url;
  }

  async retrieveAccount(accountId: string): Promise<StripeAccountSnapshot> {
    const stripe = this.requireStripe();
    const account = await stripe.accounts.retrieve(accountId);
    return snapshotFromAccount(account);
  }

  constructEvent(rawBody: Buffer, signature: string): Stripe.Event {
    const stripe = this.requireStripe();
    const secret = this.config.stripeWebhookSecret;
    if (!secret) {
      throw new Error('STRIPE_WEBHOOK_SECRET is not set');
    }
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  }

  private requireStripe(): Stripe {
    if (!this.stripe) throw new Error('STRIPE_SECRET_KEY is not set');
    return this.stripe;
  }
}

/** In-memory Stripe stand-in for unit and integration tests (no network). */
export class FakeStripeConnectGateway implements StripeConnectGateway {
  readonly configured = true;
  private readonly accounts = new Map<string, StripeAccountSnapshot>();
  private seq = 0;

  async createExpressAccount(params: { organisationId: string }): Promise<string> {
    this.seq += 1;
    const accountId = `acct_test_${params.organisationId.replace(/-/g, '').slice(0, 8)}_${this.seq}`;
    this.accounts.set(accountId, {
      accountId,
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      bankLast4: null,
      bankName: null,
      businessName: null,
      statementDescriptor: null,
    });
    return accountId;
  }

  async createAccountLink(params: { accountId: string; returnUrl: string }): Promise<string> {
    if (!this.accounts.has(params.accountId)) {
      throw new Error(`unknown account ${params.accountId}`);
    }
    return `https://connect.stripe.test/setup/${params.accountId}?return=${encodeURIComponent(params.returnUrl)}`;
  }

  async retrieveAccount(accountId: string): Promise<StripeAccountSnapshot> {
    const row = this.accounts.get(accountId);
    if (!row) throw new Error(`unknown account ${accountId}`);
    return { ...row };
  }

  /** Test helper: mark an account charge-ready with a fake bank. */
  completeOnboarding(accountId: string): void {
    const row = this.accounts.get(accountId);
    if (!row) throw new Error(`unknown account ${accountId}`);
    this.accounts.set(accountId, {
      ...row,
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      bankLast4: '4821',
      bankName: 'ANZ',
      businessName: 'Example Events Pty Ltd',
      statementDescriptor: 'EXAMPLE EVENTS',
    });
  }

  constructEvent(_rawBody: Buffer, _signature: string): Stripe.Event {
    throw new Error('FakeStripeConnectGateway does not verify webhooks');
  }
}

export function snapshotFromAccount(account: Stripe.Account): StripeAccountSnapshot {
  const external = account.external_accounts?.data?.[0];
  let bankLast4: string | null = null;
  let bankName: string | null = null;
  if (external && external.object === 'bank_account') {
    bankLast4 = external.last4 ?? null;
    bankName = external.bank_name ?? null;
  }
  return {
    accountId: account.id,
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
    bankLast4,
    bankName,
    businessName: clip(account.company?.name ?? account.business_profile?.name, 200),
    statementDescriptor: clip(account.settings?.payments?.statement_descriptor, 40),
  };
}

function clip(value: string | null | undefined, max: number): string | null {
  return value?.trim().slice(0, max) || null;
}
