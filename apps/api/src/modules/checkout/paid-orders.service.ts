import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  calculatePricing,
  type CreatedPaymentDto,
  type OrderPaymentDto,
  type PaymentOptionsDto,
  type PayOrderBody,
  type PricingBreakdown,
} from '@onetickets/shared';
import type pg from 'pg';
import { setScope, UnitOfWork } from '../../database/unit-of-work.js';
import { EventsService } from '../catalogue/index.js';
import { ApiError, challengeFailed, challengeUnavailable, Turnstile } from '../identity/index.js';
import {
  BANK_CHECK_SECONDS,
  HoldsService,
  PAYMENT_SETTLE_SECONDS,
  PAYMENT_WINDOW_SECONDS,
  type PaymentHold,
} from '../inventory/index.js';
import {
  type AttemptRow,
  ConnectService,
  PAYMENT_GATEWAY,
  type PaymentGateway,
  PaymentOutcomeUnknown,
  type PaymentResult,
  PaymentsRepository,
  type Seller,
} from '../payments/index.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';
import {
  MAX_ATTEMPTS_PER_ORDER,
  PAYMENT_WINDOW_LIMIT_SECONDS,
  PaymentLimits,
  tooManyAttempts,
} from './payment-limits.js';
import { paidRequestDigest } from './secrets.js';

/** Stripe's smallest AUD charge. */
const MIN_CHARGE_CENTS = 50;
/** An attempt still open after this has no request running, so Stripe is asked what happened. */
const STALE_ATTEMPT_SECONDS = 60;

const paymentsUnavailable = () =>
  new ApiError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'payments_unavailable',
    "This organiser can't take card payments right now. You haven't been charged.",
  );

const paymentClosed = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'payment_closed',
    "This payment can't be finished. You haven't been charged. Start again.",
  );

const inProgress = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'payment_in_progress',
    'A payment for this order is already being made.',
  );

interface Started {
  orderId: string;
  ticketKey: string;
  attempt: AttemptRow;
  paymentIntentId: string | null;
  intent: {
    orderId: string;
    organisationId: string;
    eventId: string;
    accountId: string;
    amountCents: number;
    applicationFeeCents: number;
  };
}

/**
 * Paid checkout (S4-3, ADR 0022). Takes a card payment for a checkout's holds. It never issues a
 * ticket and never decides that an order is paid: Stripe's verified webhook does (S4-4).
 *
 * Every step is: a short transaction, then Stripe with no transaction open, then a short
 * transaction to record the answer.
 */
@Injectable()
export class PaidOrdersService {
  private readonly logger = new Logger(PaidOrdersService.name);

  constructor(
    private readonly uow: UnitOfWork,
    private readonly orders: OrdersRepository,
    private readonly freeOrders: OrdersService,
    private readonly holds: HoldsService,
    private readonly catalogue: EventsService,
    private readonly connect: ConnectService,
    private readonly payments: PaymentsRepository,
    private readonly turnstile: Turnstile,
    private readonly limits: PaymentLimits,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
  ) {}

  /** What the browser needs to show the card form, or that this event can't take payments now. */
  async options(slug: string, ip: string): Promise<PaymentOptionsDto> {
    await this.limits.reads('options', ip);
    if (!this.catalogue.paidTicketsEnabled() || !this.ready()) return { available: false };
    const organisationId = await this.catalogue.publishedOrganisationId(slug);
    const seller = organisationId ? await this.connect.seller(organisationId) : null;
    if (!seller) return { available: false };
    return {
      available: true,
      publishableKey: this.gateway.publishableKey!,
      stripeAccountId: seller.accountId,
      sellerName: seller.name,
      statementDescriptor: seller.statementDescriptor,
    };
  }

  async pay(body: PayOrderBody, ip: string): Promise<CreatedPaymentDto> {
    if (!this.catalogue.paidTicketsEnabled()) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'paid_tickets_disabled',
        'Paid tickets are not available yet.',
      );
    }
    const digest = paidRequestDigest(body);
    const tokenHash = createHash('sha256').update(body.confirmationTokenId).digest();

    // A repeat of a request we've already acted on gets its answer, before any limit: the first
    // answer may have been lost on the way back.
    const repeated = await this.repeat(body.idempotencyKey, digest, tokenHash);
    if (repeated) return repeated;

    await this.limits.address(ip);
    await this.passChallenge(body.turnstileToken);
    await this.limits.email(body.email);

    const organisationId = await this.uow.run({}, async (tx) => {
      const holds = [];
      for (const hold of body.holds) {
        holds.push(await this.holds.verifyToken(tx, hold.id, hold.token));
      }
      return holds[0]!.organisationId;
    });
    if (!this.gateway.configured) throw paymentsUnavailable();
    const seller = await this.connect.seller(organisationId);
    if (!seller) throw paymentsUnavailable();

    // Stripe tells us which card is behind the token, so the browser can't lie about it.
    const card = await this.fingerprint(body.confirmationTokenId);
    await this.limits.card(card);

    const started = await this.start(body, digest, tokenHash, seller);
    const payment = await this.charge(started, body.confirmationTokenId);
    return { ...payment, ticketKey: started.ticketKey };
  }

  /**
   * After the bank's check. The server charges the card here, not the browser, and only while the
   * tickets are still held. The price isn't compared again: the buyer already agreed to this one.
   */
  async continue(orderId: string, ticketKey: string, ip: string): Promise<OrderPaymentDto> {
    await this.limits.reads('status', ip);
    if (!this.catalogue.paidTicketsEnabled()) throw paymentsUnavailable();
    const open = await this.uow.run({}, async (tx) => {
      await this.freeOrders.authorise(tx, orderId, ticketKey);
      const payment = await this.payments.lock(tx, orderId);
      const attempt = await this.payments.latestAttempt(tx, orderId);
      if (!payment?.payment_intent_id || !attempt) throw paymentClosed();
      if (attempt.status !== 'requires_action') return null;
      await this.holds.keepForPayment(
        tx,
        await this.orders.holdIds(tx, orderId),
        PAYMENT_WINDOW_SECONDS,
      );
      await this.payments.moveAttempt(tx, attempt.id, 'requires_action', 'started');
      return { attempt, paymentIntentId: payment.payment_intent_id };
    });
    if (!open) return this.current(orderId);

    const result = await this.ask(async () => {
      const now = await this.gateway.retrieve(open.paymentIntentId);
      if (now.status !== 'requires_confirmation') return now;
      // A fresh key each time: `started` already keeps two of these from running at once.
      return this.gateway.confirm(open.paymentIntentId, `continue-${randomUUID()}`);
    });
    return this.settle(orderId, open.attempt, result);
  }

  /** What is known about the order's payment. Asks Stripe if an attempt was left unfinished. */
  async status(orderId: string, ticketKey: string, ip: string): Promise<OrderPaymentDto> {
    await this.limits.reads('status', ip);
    await this.uow.run({}, (tx) => this.freeOrders.authorise(tx, orderId, ticketKey));
    return this.current(orderId);
  }

  // ---------- steps ----------

  private ready(): boolean {
    return this.gateway.configured && (this.turnstile.enabled || this.gateway.fake);
  }

  /** Fails closed: no Turnstile, no payment. Only the in-memory Stripe may run without it. */
  private async passChallenge(token: string | undefined): Promise<void> {
    if (!this.turnstile.enabled) {
      if (this.gateway.fake) return;
      this.logger.error('Refusing payments: FEATURE_PAID_TICKETS needs TURNSTILE_ENABLED=true');
      throw challengeUnavailable();
    }
    const outcome = await this.turnstile.verify(token);
    if (outcome === 'unavailable') throw challengeUnavailable();
    if (outcome === 'failed') throw challengeFailed();
  }

  private async fingerprint(confirmationTokenId: string): Promise<string> {
    let card: string | null;
    try {
      card = await this.gateway.cardFingerprint(confirmationTokenId);
    } catch {
      this.logger.error('Stripe could not read a confirmation token; nothing was charged');
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'payment_service_unavailable',
        "We couldn't reach our payment provider. You haven't been charged.",
      );
    }
    if (!card) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'invalid_payment_method',
        'Use a card, Apple Pay or Google Pay.',
      );
    }
    return card;
  }

  /** The answer to a request we've seen before, or null for a new one. */
  private async repeat(
    idempotencyKey: string,
    digest: Buffer,
    tokenHash: Buffer,
  ): Promise<CreatedPaymentDto | null> {
    const found = await this.uow.run({}, async (tx) => {
      const request = await this.orders.findRequest(tx, idempotencyKey);
      if (!request) return null;
      assertSameRequest(request.holds_digest, digest);
      const orderId = request.order_id;
      await setScope(tx, { orderId });
      const attempt = await this.payments.attemptForToken(tx, orderId, tokenHash);
      if (!attempt) return { orderId, ticketKey: null };
      const order = (await this.orders.find(tx, orderId))!;
      return { orderId, ticketKey: await this.freeOrders.issueKey(tx, orderId, order.event_id) };
    });
    if (!found) return null;
    // Also closes off an attempt a crashed request left open, so a new one can start.
    const payment = await this.current(found.orderId);
    return found.ticketKey ? { ...payment, ticketKey: found.ticketKey } : null;
  }

  /** Makes the order (or finds it, on another try) and opens an attempt. */
  private async start(
    body: PayOrderBody,
    digest: Buffer,
    tokenHash: Buffer,
    seller: Seller,
  ): Promise<Started> {
    return this.uow.run({}, async (tx) => {
      const newId: string = randomUUID();
      const isNew = await this.orders.claimRequest(tx, body.idempotencyKey, newId, digest);
      let orderId = newId;
      if (!isNew) {
        const earlier = await this.orders.findRequest(tx, body.idempotencyKey);
        if (!earlier) throw paymentClosed();
        assertSameRequest(earlier.holds_digest, digest);
        orderId = earlier.order_id;
      }
      await setScope(tx, { orderId });
      const payment = isNew ? null : await this.payments.lock(tx, orderId);
      if (!isNew && !payment) throw paymentClosed();

      const latest = isNew ? null : await this.payments.latestAttempt(tx, orderId);
      if (latest?.status === 'started' || latest?.status === 'submitted') throw inProgress();
      if (
        !isNew &&
        (await this.payments.attemptsWithin(tx, orderId, PAYMENT_WINDOW_LIMIT_SECONDS)) >=
          MAX_ATTEMPTS_PER_ORDER
      ) {
        throw tooManyAttempts();
      }

      // Locks each ticket's price until the order is saved.
      const holds = await this.holds.keepForPayment(
        tx,
        body.holds.map((hold) => hold.id),
        PAYMENT_WINDOW_SECONDS,
      );
      const { lines, total } = await this.price(tx, holds, body.expectedTotalCents);
      const { organisationId, eventId } = holds[0]!;

      if (isNew) {
        await this.orders.insert(tx, {
          id: orderId,
          organisationId,
          eventId,
          buyerName: body.name,
          buyerEmail: body.email,
          marketingOptIn: body.marketingOptIn,
          pricing: total,
          requiresPayment: true,
        });
        for (const line of lines) await this.orders.insertLine(tx, orderId, organisationId, line);
        await this.payments.insert(tx, {
          orderId,
          organisationId,
          stripeAccountId: seller.accountId,
          amountCents: total.buyerPaysCents,
          applicationFeeCents: total.platformRevenueCents,
        });
      } else if (
        Number(payment!.amount_cents) !== total.buyerPaysCents ||
        Number(payment!.application_fee_cents) !== total.platformRevenueCents ||
        payment!.stripe_account_id !== seller.accountId
      ) {
        // The PaymentIntent was made for other amounts or another seller. Start a new order.
        throw paymentClosed();
      }

      // The buyer closed the bank's check and is paying another way. It was never confirmed again,
      // so it can't charge them.
      if (latest?.status === 'requires_action') {
        await this.payments.moveAttempt(tx, latest.id, 'requires_action', 'abandoned');
      }
      const attempt = await this.payments.startAttempt(
        tx,
        orderId,
        (latest?.number ?? 0) + 1,
        tokenHash,
      );
      return {
        orderId,
        ticketKey: await this.freeOrders.issueKey(tx, orderId, eventId),
        attempt,
        paymentIntentId: payment?.payment_intent_id ?? null,
        intent: {
          orderId,
          organisationId,
          eventId,
          accountId: seller.accountId,
          amountCents: total.buyerPaysCents,
          applicationFeeCents: total.platformRevenueCents,
        },
      };
    });
  }

  /** The server's own price for the holds. The buyer's total must match it, to the cent. */
  private async price(tx: pg.PoolClient, holds: PaymentHold[], expectedTotalCents: number) {
    const { eventId } = holds[0]!;
    if (holds.some((hold) => hold.eventId !== eventId)) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'holds_mixed_events',
        'An order is for one event.',
        'holds',
      );
    }
    const lines = [];
    for (const hold of holds) {
      const type = await this.catalogue.ticketTypeSummary(tx, hold.ticketTypeId);
      if (!type || type.eventStatus !== 'published') {
        throw new ApiError(HttpStatus.NOT_FOUND, 'event_not_found', 'Event not found.');
      }
      const line = {
        priceCents: type.priceCents,
        absorbFees: type.absorbFees ?? false,
        quantity: hold.quantity,
      };
      lines.push({
        holdId: hold.id,
        ticketTypeId: hold.ticketTypeId,
        ...line,
        pricing: calculatePricing(line),
      });
    }
    const total: PricingBreakdown = calculatePricing(lines);
    if (total.buyerPaysCents !== expectedTotalCents) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'price_changed',
        "The price has changed. You haven't been charged.",
        undefined,
        {
          pricing: {
            currency: total.currency,
            quantity: total.quantity,
            ticketPriceCents: total.ticketPriceCents,
            buyerFeesCents: total.buyerFeesCents,
            buyerPaysCents: total.buyerPaysCents,
          },
        },
      );
    }
    if (total.buyerPaysCents < MIN_CHARGE_CENTS) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'amount_too_small',
        'Card payments start at A$0.50.',
      );
    }
    return { lines, total };
  }

  /** Talks to Stripe with no transaction open. */
  private async charge(started: Started, confirmationTokenId: string): Promise<OrderPaymentDto> {
    const { orderId, attempt } = started;
    let paymentIntentId = started.paymentIntentId;
    if (!paymentIntentId) {
      try {
        const created = await this.gateway.createIntent(started.intent);
        await this.uow.run({ orderId }, (tx) => this.payments.setIntentId(tx, orderId, created));
        paymentIntentId = created;
      } catch (error) {
        // Not confirmed, so not charged. The error can carry request details, so only its type.
        const kind = error instanceof Error ? error.constructor.name : 'unknown error';
        this.logger.error(`Could not create a payment for order ${orderId} (${kind})`);
        return this.settle(orderId, attempt, { status: 'failed' });
      }
    }
    const intentId = paymentIntentId;
    const result = await this.ask(() =>
      this.gateway.confirm(intentId, `attempt-${attempt.id}`, confirmationTokenId),
    );
    return this.settle(orderId, attempt, result);
  }

  private async ask(work: () => Promise<PaymentResult>): Promise<PaymentResult | null> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof PaymentOutcomeUnknown) return null;
      throw error;
    }
  }

  /** Records Stripe's answer. Null leaves the attempt open for `current` to look up later. */
  private async settle(
    orderId: string,
    attempt: AttemptRow,
    result: PaymentResult | null,
  ): Promise<OrderPaymentDto> {
    if (!result) return this.describe(orderId, { ...attempt, status: 'started' });
    // Still waiting for our second confirmation means it wasn't charged.
    const status =
      result.status === 'closed' || result.status === 'requires_confirmation'
        ? 'failed'
        : result.status;
    const reason = status === 'declined' ? (result.reason ?? 'card_declined') : null;

    const { moved, organisationId } = await this.uow.run({ orderId }, async (tx) => {
      const payment = (await this.payments.lock(tx, orderId))!;
      const moved = await this.payments.moveAttempt(tx, attempt.id, 'started', status, reason);
      if (moved && status === 'submitted') {
        await this.holds.keepIfHeld(
          tx,
          await this.orders.holdIds(tx, orderId),
          PAYMENT_SETTLE_SECONDS,
          { paid: true },
        );
      }
      if (moved && status === 'requires_action' && !payment.hold_extended_at) {
        await this.payments.markHoldExtended(tx, orderId);
        await this.holds.keepIfHeld(
          tx,
          await this.orders.holdIds(tx, orderId),
          BANK_CHECK_SECONDS,
          { paid: false },
        );
      }
      return { moved, organisationId: payment.organisation_id };
    });
    if (moved && status === 'declined') await this.limits.countDecline(organisationId);
    if (result.status === 'closed') throw paymentClosed();
    if (!moved) return this.current(orderId);
    return this.describe(orderId, { ...attempt, status, reason }, result.clientSecret);
  }

  /** The latest attempt, first asking Stripe about one that nobody is working on any more. */
  private async current(orderId: string): Promise<OrderPaymentDto> {
    const { attempt, paymentIntentId } = await this.uow.run({ orderId }, async (tx) => {
      const payment = await this.payments.lock(tx, orderId);
      const attempt = await this.payments.latestAttempt(tx, orderId);
      if (!payment || !attempt) throw paymentClosed();
      return { attempt, paymentIntentId: payment.payment_intent_id };
    });
    if (attempt.status === 'started' && attempt.age > STALE_ATTEMPT_SECONDS) {
      const result = paymentIntentId
        ? await this.ask(() => this.gateway.retrieve(paymentIntentId))
        : ({ status: 'failed' } as const);
      return this.settle(orderId, attempt, result);
    }
    if (attempt.status === 'requires_action' && paymentIntentId) {
      // The client secret isn't stored. Without one, the bank's check is already done.
      const result = await this.ask(() => this.gateway.retrieve(paymentIntentId));
      return this.describe(orderId, attempt, result?.clientSecret);
    }
    return this.describe(orderId, attempt);
  }

  private async describe(
    orderId: string,
    attempt: Pick<AttemptRow, 'status' | 'reason'>,
    clientSecret?: string,
  ): Promise<OrderPaymentDto> {
    const order = await this.uow.run({ orderId }, (tx) => this.orders.find(tx, orderId));
    const totalCents = Number(order!.buyer_pays_cents);
    switch (attempt.status) {
      case 'submitted':
        return { orderId, totalCents, status: 'processing' };
      case 'started':
        return { orderId, totalCents, status: 'checking' };
      case 'requires_action':
        return {
          orderId,
          totalCents,
          status: 'requires_action',
          ...(clientSecret ? { clientSecret } : {}),
        };
      case 'declined':
        return {
          orderId,
          totalCents,
          status: 'declined',
          reason: attempt.reason ?? 'card_declined',
        };
      default:
        return { orderId, totalCents, status: 'failed' };
    }
  }
}

function assertSameRequest(stored: Buffer, digest: Buffer): void {
  if (!timingSafeEqual(stored, digest)) {
    throw new ApiError(
      HttpStatus.CONFLICT,
      'idempotency_conflict',
      'That checkout was already used for other tickets or details. Start again.',
    );
  }
}
