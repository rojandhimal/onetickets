import { z } from 'zod';
import type { Cents } from '../money.js';
import type { BuyerPricingDto } from '../pricing.js';
import { createOrderBody } from './orders.js';

/**
 * API contract for paid checkout (S4-3). The card goes from the browser straight to Stripe; the
 * api only ever sees Stripe's single-use confirmation token. Nothing here says an order is paid:
 * that comes from Stripe's verified webhook (S4-4).
 */

/** Pay for a checkout's holds. Strict, so a stray card field is refused rather than ignored. */
export const payOrderBody = z.strictObject({
  /** One per checkout. The same key with other holds or buyer details is refused (INV-5). */
  idempotencyKey: createOrderBody.shape.idempotencyKey,
  holds: createOrderBody.shape.holds,
  name: createOrderBody.shape.name,
  email: createOrderBody.shape.email,
  marketingOptIn: createOrderBody.shape.marketingOptIn,
  /** The total the buyer saw. Only compared with the server's own total, never charged. */
  expectedTotalCents: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /** From Stripe.js `createConfirmationToken`. */
  confirmationTokenId: z.string().regex(/^ctoken_[A-Za-z0-9_]{1,200}$/),
  turnstileToken: z.string().min(1).max(2048).optional(),
});
export type PayOrderBody = z.infer<typeof payOrderBody>;

/** Whether an event can take card payments now, and what the browser needs to do it. */
export type PaymentOptionsDto =
  | { available: false }
  | {
      available: true;
      /** Stripe's publishable key: safe in a browser. */
      publishableKey: string;
      /** The connected account that is the seller (ADR 0010). Stripe.js needs it. */
      stripeAccountId: string;
      sellerName: string;
      /** What the card statement will show, once Stripe has told us. */
      statementDescriptor: string | null;
    };

export const PAYMENT_DECLINE_REASONS = [
  'card_declined',
  'insufficient_funds',
  'expired_card',
  'incorrect_cvc',
  'authentication_failed',
  'processing_error',
] as const;
export type PaymentDeclineReason = (typeof PAYMENT_DECLINE_REASONS)[number];

export type OrderPaymentStatus =
  /** Stripe has the payment. Tickets follow once its webhook confirms it. */
  | 'processing'
  /** The bank wants the buyer to confirm: run Stripe.js `handleNextAction`, then continue. */
  | 'requires_action'
  /** Not charged. The buyer can try again. */
  | 'declined'
  /** Not charged, because something went wrong on our side or Stripe's. */
  | 'failed'
  /** We don't know yet whether the card was charged. Ask again; never offer another payment. */
  | 'checking';

export interface OrderPaymentDto {
  orderId: string;
  status: OrderPaymentStatus;
  totalCents: Cents;
  /** With `declined`. */
  reason?: PaymentDeclineReason;
  /** With `requires_action`. */
  clientSecret?: string;
}

export interface CreatedPaymentDto extends OrderPaymentDto {
  /** Opens this order (see CreatedOrderDto.ticketKey). Shown once. */
  ticketKey: string;
}

/** 409 `price_changed`: nothing was charged. The buyer must agree to `pricing` first. */
export interface PriceChangedBody {
  statusCode: 409;
  code: 'price_changed';
  message: string;
  pricing: BuyerPricingDto;
}

/** 429 `too_many_payment_attempts`: nothing was charged, and the holds are kept. */
export interface TooManyPaymentAttemptsBody {
  statusCode: 429;
  code: 'too_many_payment_attempts';
  message: string;
  retryAfterSeconds: number;
}
