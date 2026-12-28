import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiError, type Limit, RateLimiter } from '../identity/index.js';

/**
 * Card-testing limits (SEC-1). Starting values: see docs/backend/payments.md before changing them.
 * A refused request writes nothing, so the wait is never longer than the window.
 */
const WINDOW_MS = 10 * 60_000;
export const PAYMENT_WINDOW_LIMIT_SECONDS = WINDOW_MS / 1000;
/** Higher than the others: people at a venue or office share an address. */
export const MAX_PAYMENTS_PER_IP = 20;
export const MAX_PAYMENTS_PER_EMAIL = 5;
export const MAX_PAYMENTS_PER_CARD = 5;
export const MAX_ATTEMPTS_PER_ORDER = 5;

/** Declines in 10 minutes that raise an alert, across OneTickets and for one organiser. */
export const DECLINE_ALERT_TOTAL = 30;
export const DECLINE_ALERT_PER_ORGANISER = 15;

export const tooManyAttempts = () =>
  new ApiError(
    HttpStatus.TOO_MANY_REQUESTS,
    'too_many_payment_attempts',
    'Too many payment attempts. Wait 10 minutes and try again.',
    undefined,
    { retryAfterSeconds: PAYMENT_WINDOW_LIMIT_SECONDS },
  );

/** Emails, addresses and card fingerprints are only ever stored hashed. */
const paymentKey = (kind: 'ip' | 'email' | 'card', value: string) =>
  `payment:${kind}:${createHash('sha256').update(value).digest('base64url')}`;

@Injectable()
export class PaymentLimits {
  constructor(private readonly limiter: RateLimiter) {}

  /** Before Turnstile, so a script can't make us call Cloudflare without end. */
  async address(ip: string): Promise<void> {
    await this.hit({ key: paymentKey('ip', ip), max: MAX_PAYMENTS_PER_IP });
  }

  /** After Turnstile, so a script can't lock someone else's email out of paying. */
  async email(email: string): Promise<void> {
    await this.hit({ key: paymentKey('email', email), max: MAX_PAYMENTS_PER_EMAIL });
  }

  async card(fingerprint: string): Promise<void> {
    await this.hit({ key: paymentKey('card', fingerprint), max: MAX_PAYMENTS_PER_CARD });
  }

  /** For reads that may ask Stripe or the database for something: a polling page fits easily. */
  async reads(kind: 'options' | 'status', ip: string): Promise<void> {
    await this.limiter.hit({
      key: `payment-${kind}:${createHash('sha256').update(ip).digest('base64url')}`,
      max: 120,
      windowMs: 60_000,
      rolling: true,
      stopCountingAtLimit: true,
    });
  }

  /**
   * Counts a decline. Crossing a threshold logs one warning per window, which the
   * `card-decline-spike` alarm watches (infra/modules/alarms). Never fails the request.
   */
  async countDecline(organisationId: string): Promise<void> {
    for (const limit of [
      {
        key: 'payment-declines:all',
        max: DECLINE_ALERT_TOTAL - 1,
        warning: `Card decline spike: ${DECLINE_ALERT_TOTAL} declined payments in 10 minutes`,
      },
      {
        key: `payment-declines:${organisationId}`,
        max: DECLINE_ALERT_PER_ORGANISER - 1,
        warning: `Card decline spike: ${DECLINE_ALERT_PER_ORGANISER} declined payments in 10 minutes for organisation ${organisationId}`,
      },
    ]) {
      await this.limiter
        .hit({ ...limit, windowMs: WINDOW_MS, rolling: true })
        .catch(() => undefined);
    }
  }

  private async hit(limit: Pick<Limit, 'key' | 'max'>): Promise<void> {
    try {
      await this.limiter.hit({
        ...limit,
        windowMs: WINDOW_MS,
        rolling: true,
        stopCountingAtLimit: true,
      });
    } catch (error) {
      if (error instanceof ApiError) throw tooManyAttempts();
      throw error;
    }
  }
}
