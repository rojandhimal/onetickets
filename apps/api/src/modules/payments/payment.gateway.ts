import type { PaymentDeclineReason } from '@onetickets/shared';
import Stripe from 'stripe';
import type { PaymentsConfig } from './payments.config.js';

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** Stripe's limit for one request, twice (one retry), stays well under STALE_ATTEMPT_SECONDS. */
const STRIPE_TIMEOUT_MS = 15_000;

export interface NewPaymentIntent {
  orderId: string;
  organisationId: string;
  eventId: string;
  /** The seller's connected account. */
  accountId: string;
  amountCents: number;
  applicationFeeCents: number;
}

export interface PaymentResult {
  status:
    | 'submitted'
    | 'requires_action'
    /** The bank's check passed; the server must confirm once more to charge. */
    | 'requires_confirmation'
    | 'declined'
    | 'failed'
    /** This PaymentIntent can never be paid now. */
    | 'closed';
  reason?: PaymentDeclineReason;
  clientSecret?: string;
}

/** Stripe didn't answer clearly, so the card may or may not have been charged. */
export class PaymentOutcomeUnknown extends Error {
  constructor() {
    // No cause: Stripe's errors can carry request details.
    super('Stripe did not say whether the payment went through');
  }
}

export interface PaymentGateway {
  /** True once payments can be made. */
  readonly configured: boolean;
  /** True for the in-memory stand-in, which is refused in production. */
  readonly fake: boolean;
  readonly publishableKey: string | null;
  /** The card behind a confirmation token, or null if it isn't a usable card. */
  cardFingerprint(confirmationTokenId: string): Promise<string | null>;
  createIntent(params: NewPaymentIntent): Promise<string>;
  /** Charges, or asks for the bank's check. `attemptKey` makes a repeat harmless. */
  confirm(
    paymentIntentId: string,
    attemptKey: string,
    confirmationTokenId?: string,
  ): Promise<PaymentResult>;
  retrieve(paymentIntentId: string): Promise<PaymentResult>;
}

/** The PaymentIntent for an order: ADR 0010's destination charge, with the organiser as seller. */
export function paymentIntentParams(params: NewPaymentIntent): Stripe.PaymentIntentCreateParams {
  return {
    amount: params.amountCents,
    currency: 'aud',
    // Cards, including Apple Pay and Google Pay. Nothing slower: tickets are held for minutes.
    payment_method_types: ['card'],
    // Only our secret key can start an attempt, so every one passes our limits, and a payment
    // that needed the bank's check is charged only after we've checked the holds again.
    confirmation_method: 'manual',
    on_behalf_of: params.accountId,
    transfer_data: { destination: params.accountId },
    application_fee_amount: params.applicationFeeCents,
    // Ids only: no names or emails.
    metadata: {
      orderId: params.orderId,
      organisationId: params.organisationId,
      eventId: params.eventId,
    },
  };
}

/** What we tell the buyer. The bank's exact code (lost card, suspected fraud) stays in Stripe. */
export function declineReason(
  code: string | undefined | null,
  declineCode?: string | null,
): PaymentDeclineReason {
  if (declineCode === 'insufficient_funds') return 'insufficient_funds';
  switch (code) {
    case 'expired_card':
    case 'invalid_expiry_month':
    case 'invalid_expiry_year':
      return 'expired_card';
    case 'incorrect_cvc':
    case 'invalid_cvc':
      return 'incorrect_cvc';
    case 'payment_intent_authentication_failure':
    case 'authentication_required':
      return 'authentication_failed';
    case 'processing_error':
      return 'processing_error';
    default:
      return 'card_declined';
  }
}

export function resultFromIntent(
  intent: Pick<Stripe.PaymentIntent, 'status' | 'client_secret' | 'last_payment_error'>,
): PaymentResult {
  switch (intent.status) {
    case 'succeeded':
    case 'processing':
    case 'requires_capture':
      return { status: 'submitted' };
    case 'requires_action':
      return intent.client_secret
        ? { status: 'requires_action', clientSecret: intent.client_secret }
        : { status: 'failed' };
    case 'requires_confirmation':
      return { status: 'requires_confirmation' };
    case 'canceled':
      return { status: 'closed' };
    default: {
      const error = intent.last_payment_error;
      return error
        ? { status: 'declined', reason: declineReason(error.code, error.decline_code) }
        : { status: 'failed' };
    }
  }
}

export class StripePaymentGateway implements PaymentGateway {
  readonly fake = false;
  readonly publishableKey: string | null;
  private readonly stripe: Stripe | null;

  constructor(config: PaymentsConfig, stripe?: Stripe) {
    this.publishableKey = config.stripePublishableKey;
    this.stripe =
      stripe ??
      (config.stripeSecretKey
        ? new Stripe(config.stripeSecretKey, {
            apiVersion: '2025-02-24.acacia',
            timeout: STRIPE_TIMEOUT_MS,
            maxNetworkRetries: 1,
          })
        : null);
  }

  get configured(): boolean {
    return this.stripe !== null && this.publishableKey !== null;
  }

  async cardFingerprint(confirmationTokenId: string): Promise<string | null> {
    try {
      const token = await this.client().confirmationTokens.retrieve(confirmationTokenId);
      const preview = token.payment_method_preview;
      return preview?.type === 'card' ? (preview.card?.fingerprint ?? null) : null;
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError) return null;
      throw error;
    }
  }

  async createIntent(params: NewPaymentIntent): Promise<string> {
    const intent = await this.client().paymentIntents.create(paymentIntentParams(params), {
      idempotencyKey: `order-${params.orderId}`,
    });
    return intent.id;
  }

  async confirm(
    paymentIntentId: string,
    attemptKey: string,
    confirmationTokenId?: string,
  ): Promise<PaymentResult> {
    try {
      const intent = await this.client().paymentIntents.confirm(
        paymentIntentId,
        {
          use_stripe_sdk: true,
          ...(confirmationTokenId ? { confirmation_token: confirmationTokenId } : {}),
        },
        { idempotencyKey: attemptKey },
      );
      return resultFromIntent(intent);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeCardError) {
        return { status: 'declined', reason: declineReason(error.code, error.decline_code) };
      }
      if (error instanceof Stripe.errors.StripeInvalidRequestError) {
        // Refused before any charge, or the PaymentIntent has moved on: ask which.
        return this.retrieve(paymentIntentId);
      }
      throw new PaymentOutcomeUnknown();
    }
  }

  async retrieve(paymentIntentId: string): Promise<PaymentResult> {
    try {
      return resultFromIntent(await this.client().paymentIntents.retrieve(paymentIntentId));
    } catch {
      throw new PaymentOutcomeUnknown();
    }
  }

  private client(): Stripe {
    if (!this.stripe) throw new Error('STRIPE_SECRET_KEY is not set');
    return this.stripe;
  }
}

type FakeIntent = {
  params: NewPaymentIntent;
  result: PaymentResult;
  charges: number;
  /** Set while the bank's check is open: what the next confirm does. */
  afterAction?: PaymentResult;
};

/**
 * In-memory Stripe for tests, CI and local demos (STRIPE_CONNECT_FAKE=true): no network. The
 * confirmation token's name picks the outcome, like Stripe's documented test cards:
 * ctoken_fake_ok_1, ctoken_fake_insufficient_funds_2, ctoken_fake_3ds_ok_3 and so on.
 */
export class FakePaymentGateway implements PaymentGateway {
  readonly configured = true;
  readonly fake = true;
  readonly publishableKey = 'pk_test_fake';
  readonly intents = new Map<string, FakeIntent>();
  private readonly byOrder = new Map<string, string>();
  private readonly answered = new Map<string, PaymentResult>();

  async cardFingerprint(confirmationTokenId: string): Promise<string | null> {
    const match = /^ctoken_fake_([a-z0-9_]+)_(\w+)$/.exec(confirmationTokenId);
    if (!match || match[1] === 'not_a_card') return null;
    // ctoken_fake_…_cardA1 and ctoken_fake_…_cardA2 are the same card.
    const card = /^card([A-Z]+)/.exec(match[2]!);
    return `fake_${card ? card[1] : match[2]}`;
  }

  async createIntent(params: NewPaymentIntent): Promise<string> {
    const existing = this.byOrder.get(params.orderId);
    if (existing) return existing;
    const id = `pi_fake_${params.orderId.replace(/-/g, '')}`;
    this.intents.set(id, { params, result: { status: 'failed' }, charges: 0 });
    this.byOrder.set(params.orderId, id);
    return id;
  }

  async confirm(
    paymentIntentId: string,
    attemptKey: string,
    confirmationTokenId?: string,
  ): Promise<PaymentResult> {
    const answered = this.answered.get(attemptKey);
    if (answered) return answered;
    const intent = this.intents.get(paymentIntentId);
    if (!intent) throw new PaymentOutcomeUnknown();
    if (intent.result.status === 'submitted') return intent.result;

    let result: PaymentResult;
    if (confirmationTokenId) {
      const outcome = /^ctoken_fake_([a-z0-9_]+)_\w+$/.exec(confirmationTokenId)?.[1] ?? 'ok';
      if (outcome === 'timeout_ok') {
        // Stripe took the money but the answer was lost.
        intent.result = { status: 'submitted' };
        intent.charges += 1;
        throw new PaymentOutcomeUnknown();
      }
      if (outcome.startsWith('3ds_')) {
        intent.afterAction = fakeOutcome(outcome.slice(4));
        result = {
          status: 'requires_action',
          clientSecret: `${paymentIntentId}_secret_fake`,
        };
      } else {
        result = fakeOutcome(outcome);
      }
    } else {
      result = intent.afterAction ?? { status: 'failed' };
      intent.afterAction = undefined;
    }
    if (result.status === 'submitted') intent.charges += 1;
    intent.result = result;
    this.answered.set(attemptKey, result);
    return result;
  }

  async retrieve(paymentIntentId: string): Promise<PaymentResult> {
    const intent = this.intents.get(paymentIntentId);
    if (!intent) throw new PaymentOutcomeUnknown();
    // In the fake, the bank's check is done as soon as the browser asks us to continue.
    return intent.afterAction ? { status: 'requires_confirmation' } : intent.result;
  }
}

function fakeOutcome(name: string): PaymentResult {
  switch (name) {
    case 'ok':
      return { status: 'submitted' };
    case 'closed':
      return { status: 'closed' };
    case 'failed':
      return { status: 'failed' };
    case 'insufficient_funds':
      return { status: 'declined', reason: 'insufficient_funds' };
    case 'expired_card':
      return { status: 'declined', reason: 'expired_card' };
    case 'incorrect_cvc':
      return { status: 'declined', reason: 'incorrect_cvc' };
    case 'authentication_failed':
      return { status: 'declined', reason: 'authentication_failed' };
    default:
      return { status: 'declined', reason: 'card_declined' };
  }
}
