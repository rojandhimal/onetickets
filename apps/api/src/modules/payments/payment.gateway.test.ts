import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import {
  declineReason,
  type NewPaymentIntent,
  paymentIntentParams,
  PaymentOutcomeUnknown,
  resultFromIntent,
  StripePaymentGateway,
} from './payment.gateway.js';
import { loadPaymentsConfig, type PaymentsConfig, useFakeStripe } from './payments.config.js';

const order: NewPaymentIntent = {
  orderId: 'order-1',
  organisationId: 'org-1',
  eventId: 'event-1',
  accountId: 'acct_test_1',
  amountCents: 10670,
  applicationFeeCents: 670,
};
const config: PaymentsConfig = {
  paidTickets: true,
  stripeSecretKey: null,
  stripePublishableKey: 'pk_test_example',
  stripeWebhookSecret: null,
  webUrl: 'http://localhost:3000',
};

function gateway() {
  const paymentIntents = { create: vi.fn(), confirm: vi.fn(), retrieve: vi.fn() };
  const confirmationTokens = { retrieve: vi.fn() };
  const stripe = { paymentIntents, confirmationTokens } as unknown as Stripe;
  return { paymentIntents, confirmationTokens, api: new StripePaymentGateway(config, stripe) };
}

describe('PaymentIntent parameters (ADR 0010, ARCH-1)', () => {
  it('makes a destination charge on behalf of the organiser, with our fee', () => {
    expect(paymentIntentParams(order)).toEqual({
      amount: 10670,
      currency: 'aud',
      payment_method_types: ['card'],
      confirmation_method: 'manual',
      on_behalf_of: 'acct_test_1',
      transfer_data: { destination: 'acct_test_1' },
      application_fee_amount: 670,
      metadata: { orderId: 'order-1', organisationId: 'org-1', eventId: 'event-1' },
    });
  });

  it('creates once per order and confirms once per attempt', async () => {
    const { api, paymentIntents } = gateway();
    paymentIntents.create.mockResolvedValue({ id: 'pi_1' });
    paymentIntents.confirm.mockResolvedValue({ status: 'succeeded' });
    expect(await api.createIntent(order)).toBe('pi_1');
    expect(paymentIntents.create.mock.calls[0]![1]).toEqual({ idempotencyKey: 'order-order-1' });

    expect(await api.confirm('pi_1', 'attempt-1', 'ctoken_1')).toEqual({ status: 'submitted' });
    expect(paymentIntents.confirm).toHaveBeenCalledWith(
      'pi_1',
      { use_stripe_sdk: true, confirmation_token: 'ctoken_1' },
      { idempotencyKey: 'attempt-1' },
    );
    await api.confirm('pi_1', 'continue-1');
    expect(paymentIntents.confirm).toHaveBeenLastCalledWith(
      'pi_1',
      { use_stripe_sdk: true },
      { idempotencyKey: 'continue-1' },
    );
  });
});

describe('what Stripe said', () => {
  it.each([
    ['succeeded', { status: 'submitted' }],
    ['processing', { status: 'submitted' }],
    ['requires_confirmation', { status: 'requires_confirmation' }],
    ['canceled', { status: 'closed' }],
    ['requires_payment_method', { status: 'failed' }],
    ['requires_action', { status: 'requires_action', clientSecret: 'pi_1_secret_1' }],
  ] as const)('reads %s', (status, expected) => {
    expect(
      resultFromIntent({ status, client_secret: 'pi_1_secret_1', last_payment_error: null }),
    ).toEqual(expected);
  });

  it.each([
    ['card_declined', 'insufficient_funds', 'insufficient_funds'],
    ['card_declined', 'stolen_card', 'card_declined'],
    ['card_declined', 'fraudulent', 'card_declined'],
    ['expired_card', null, 'expired_card'],
    ['incorrect_cvc', null, 'incorrect_cvc'],
    ['processing_error', null, 'processing_error'],
    ['payment_intent_authentication_failure', null, 'authentication_failed'],
    ['something_new', null, 'card_declined'],
  ])('turns %s / %s into %s', (code, declineCode, reason) => {
    expect(declineReason(code, declineCode)).toBe(reason);
  });

  it('never calls a timeout or a server error a decline', async () => {
    const { api, paymentIntents } = gateway();
    for (const error of [
      new Stripe.errors.StripeConnectionError({ message: 'timeout', type: 'api_error' }),
      new Stripe.errors.StripeAPIError({ message: '500', type: 'api_error' }),
    ]) {
      paymentIntents.confirm.mockRejectedValueOnce(error);
      await expect(api.confirm('pi_1', 'a', 'ctoken_1')).rejects.toBeInstanceOf(
        PaymentOutcomeUnknown,
      );
    }
    paymentIntents.confirm.mockRejectedValueOnce(
      new Stripe.errors.StripeCardError({
        message: 'declined',
        type: 'card_error',
        code: 'card_declined',
        decline_code: 'insufficient_funds',
      }),
    );
    expect(await api.confirm('pi_1', 'a', 'ctoken_1')).toEqual({
      status: 'declined',
      reason: 'insufficient_funds',
    });
  });

  it('asks Stripe for the state when a confirm is refused', async () => {
    const { api, paymentIntents } = gateway();
    paymentIntents.confirm.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        message: 'already succeeded',
        type: 'invalid_request_error',
      }),
    );
    paymentIntents.retrieve.mockResolvedValue({ status: 'succeeded' });
    expect(await api.confirm('pi_1', 'a')).toEqual({ status: 'submitted' });
  });

  it('takes the card from Stripe, and only cards', async () => {
    const { api, confirmationTokens } = gateway();
    confirmationTokens.retrieve.mockResolvedValueOnce({
      payment_method_preview: { type: 'card', card: { fingerprint: 'fp_1' } },
    });
    expect(await api.cardFingerprint('ctoken_1')).toBe('fp_1');
    confirmationTokens.retrieve.mockResolvedValueOnce({
      payment_method_preview: { type: 'au_becs_debit' },
    });
    expect(await api.cardFingerprint('ctoken_2')).toBeNull();
  });
});

describe('payment settings', () => {
  it('only gives browsers a publishable key, in the same mode as the secret key', () => {
    const load = (env: Record<string, string>) => loadPaymentsConfig(env as NodeJS.ProcessEnv);
    expect(() => load({ STRIPE_PUBLISHABLE_KEY: 'sk_test_example' })).toThrow(/publishable/);
    expect(() =>
      load({ STRIPE_PUBLISHABLE_KEY: 'pk_live_example', STRIPE_SECRET_KEY: 'sk_test_example' }),
    ).toThrow(/both/);
    expect(load({ STRIPE_PUBLISHABLE_KEY: 'pk_test_example' }).stripePublishableKey).toBe(
      'pk_test_example',
    );
    expect(new StripePaymentGateway(config).configured).toBe(false);
  });

  it('refuses the in-memory Stripe in production', () => {
    const env = (nodeEnv: string) =>
      ({ STRIPE_CONNECT_FAKE: 'true', NODE_ENV: nodeEnv }) as NodeJS.ProcessEnv;
    expect(useFakeStripe(env('test'))).toBe(true);
    expect(() => useFakeStripe(env('production'))).toThrow(/production/);
  });
});
