import { HttpStatus, Injectable } from '@nestjs/common';
import type { PricingBreakdown } from '@onetickets/shared';
import type pg from 'pg';
import { ApiError } from '../identity/index.js';

export interface OrderRow {
  id: string;
  organisation_id: string;
  event_id: string;
  buyer_email: string;
  currency?: 'AUD';
  ticket_price_cents?: string;
  buyer_fees_cents?: string;
  buyer_pays_cents?: string;
  requires_payment?: boolean;
}

export interface NewOrder {
  id: string;
  organisationId: string;
  eventId: string;
  buyerName: string;
  buyerEmail: string;
  marketingOptIn: boolean;
  pricing: PricingBreakdown;
  /** Waits for Stripe's webhook before it is a booking (S4-3). */
  requiresPayment: boolean;
}

export interface NewOrderLine {
  holdId: string;
  ticketTypeId: string;
  priceCents: number;
  absorbFees: boolean;
  quantity: number;
  pricing: PricingBreakdown;
}

@Injectable()
export class OrdersRepository {
  /**
   * Claims an idempotency key for a new order id. Returns false when the key is already taken; a
   * concurrent claim of the same key waits here until the first one commits or rolls back.
   */
  async claimRequest(
    tx: pg.PoolClient,
    idempotencyKey: string,
    orderId: string,
    holdsDigest: Buffer,
  ): Promise<boolean> {
    const { rowCount } = await tx.query(
      `insert into checkout.order_requests (idempotency_key, order_id, holds_digest)
       values ($1, $2, $3)
       on conflict (idempotency_key) do nothing`,
      [idempotencyKey, orderId, holdsDigest],
    );
    return rowCount === 1;
  }

  async findRequest(
    tx: pg.PoolClient,
    idempotencyKey: string,
  ): Promise<{ order_id: string; holds_digest: Buffer } | null> {
    const { rows } = await tx.query<{ order_id: string; holds_digest: Buffer }>(
      'select order_id, holds_digest from checkout.order_requests where idempotency_key = $1',
      [idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /** Inserts the order, which must be the order in scope (row-level security checks). */
  async insert(tx: pg.PoolClient, order: NewOrder): Promise<void> {
    await tx.query(
      `insert into checkout.orders
         (id, organisation_id, event_id, buyer_name, buyer_email, marketing_opt_in,
          currency, ticket_price_cents, buyer_fees_cents, buyer_pays_cents, booking_fee_cents,
          processing_fee_cents, added_gst_cents, platform_revenue_cents, organiser_net_cents,
          ticket_gst_cents, requires_payment)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        order.id,
        order.organisationId,
        order.eventId,
        order.buyerName,
        order.buyerEmail,
        order.marketingOptIn,
        order.pricing.currency,
        order.pricing.ticketPriceCents,
        order.pricing.buyerFeesCents,
        order.pricing.buyerPaysCents,
        order.pricing.bookingFeeCents,
        order.pricing.processingFeeCents,
        order.pricing.addedGstCents,
        order.pricing.platformRevenueCents,
        order.pricing.organiserNetCents,
        order.pricing.ticketGstCents,
        order.requiresPayment,
      ],
    );
  }

  async insertLine(
    tx: pg.PoolClient,
    orderId: string,
    organisationId: string,
    line: NewOrderLine,
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `insert into checkout.order_lines
         (order_id, hold_id, organisation_id, ticket_type_id, quantity, price_cents, absorb_fees,
          ticket_price_cents, booking_fee_cents, processing_fee_cents, added_gst_cents,
          buyer_fees_cents, buyer_pays_cents, platform_revenue_cents, organiser_net_cents,
          ticket_gst_cents)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       on conflict (hold_id) do nothing`,
      [
        orderId,
        line.holdId,
        organisationId,
        line.ticketTypeId,
        line.quantity,
        line.priceCents,
        line.absorbFees,
        line.pricing.ticketPriceCents,
        line.pricing.bookingFeeCents,
        line.pricing.processingFeeCents,
        line.pricing.addedGstCents,
        line.pricing.buyerFeesCents,
        line.pricing.buyerPaysCents,
        line.pricing.platformRevenueCents,
        line.pricing.organiserNetCents,
        line.pricing.ticketGstCents,
      ],
    );
    // One hold can't pay for two orders, even with two idempotency keys.
    if (rowCount !== 1) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'hold_in_use',
        'Those tickets are already in another payment. Start again.',
      );
    }
  }

  async holdIds(tx: pg.PoolClient, orderId: string): Promise<string[]> {
    const { rows } = await tx.query<{ hold_id: string }>(
      'select hold_id from checkout.order_lines where order_id = $1',
      [orderId],
    );
    return rows.map((row) => row.hold_id);
  }

  /** Tickets in an order that waits for payment. They aren't issued yet, so count its lines. */
  async lineQuantity(tx: pg.PoolClient, orderId: string): Promise<number> {
    const { rows } = await tx.query<{ n: number }>(
      'select coalesce(sum(quantity), 0)::int as n from checkout.order_lines where order_id = $1',
      [orderId],
    );
    return rows[0]!.n;
  }

  async find(tx: pg.PoolClient, orderId: string): Promise<OrderRow | null> {
    const { rows } = await tx.query<OrderRow>(
      `select id, organisation_id, event_id, buyer_email, currency, ticket_price_cents,
              buyer_fees_cents, buyer_pays_cents, requires_payment
         from checkout.orders where id = $1`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  async insertKey(
    tx: pg.PoolClient,
    orderId: string,
    keyHash: Buffer,
    expiresAt: Date,
  ): Promise<void> {
    await tx.query(
      'insert into checkout.order_keys (key_hash, order_id, expires_at) values ($1, $2, $3)',
      [keyHash, orderId, expiresAt],
    );
  }

  /** The order a key opens, if the key exists and has not expired. */
  async orderForKey(tx: pg.PoolClient, keyHash: Buffer, now: Date): Promise<string | null> {
    const { rows } = await tx.query<{ order_id: string }>(
      'select order_id from checkout.order_keys where key_hash = $1 and expires_at > $2',
      [keyHash, now],
    );
    return rows[0]?.order_id ?? null;
  }
}
