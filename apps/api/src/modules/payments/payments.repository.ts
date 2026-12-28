import { Injectable } from '@nestjs/common';
import type { PaymentDeclineReason } from '@onetickets/shared';
import type pg from 'pg';

export type AttemptStatus =
  'started' | 'requires_action' | 'submitted' | 'declined' | 'failed' | 'abandoned';

export interface AttemptRow {
  id: string;
  number: number;
  status: AttemptStatus;
  reason: PaymentDeclineReason | null;
  /** Seconds since the row last changed, by the database's clock. */
  age: number;
}

export interface PaymentRow {
  order_id: string;
  organisation_id: string;
  stripe_account_id: string;
  amount_cents: string;
  application_fee_cents: string;
  payment_intent_id: string | null;
  hold_extended_at: Date | null;
}

const ATTEMPT = `id, number, status, reason,
  extract(epoch from now() - updated_at)::double precision as age`;

/** Payment rows for the order in scope (`app.order_id`); row-level security hides all others. */
@Injectable()
export class PaymentsRepository {
  async insert(
    tx: pg.PoolClient,
    payment: {
      orderId: string;
      organisationId: string;
      stripeAccountId: string;
      amountCents: number;
      applicationFeeCents: number;
    },
  ): Promise<void> {
    await tx.query(
      `insert into payments.payment_intents
         (order_id, organisation_id, stripe_account_id, amount_cents, application_fee_cents)
       values ($1, $2, $3, $4, $5)`,
      [
        payment.orderId,
        payment.organisationId,
        payment.stripeAccountId,
        payment.amountCents,
        payment.applicationFeeCents,
      ],
    );
  }

  /** Locks the order's payment, so its attempts run one at a time. */
  async lock(tx: pg.PoolClient, orderId: string): Promise<PaymentRow | null> {
    const { rows } = await tx.query<PaymentRow>(
      `select order_id, organisation_id, stripe_account_id, amount_cents, application_fee_cents,
              payment_intent_id, hold_extended_at
         from payments.payment_intents where order_id = $1 for update`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  async setIntentId(tx: pg.PoolClient, orderId: string, paymentIntentId: string): Promise<void> {
    await tx.query(
      `update payments.payment_intents set payment_intent_id = $2
        where order_id = $1 and payment_intent_id is null`,
      [orderId, paymentIntentId],
    );
  }

  async markHoldExtended(tx: pg.PoolClient, orderId: string): Promise<void> {
    await tx.query(
      'update payments.payment_intents set hold_extended_at = now() where order_id = $1',
      [orderId],
    );
  }

  async latestAttempt(tx: pg.PoolClient, orderId: string): Promise<AttemptRow | null> {
    const { rows } = await tx.query<AttemptRow>(
      `select ${ATTEMPT} from payments.attempts where order_id = $1 order by number desc limit 1`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  async attemptForToken(
    tx: pg.PoolClient,
    orderId: string,
    tokenHash: Buffer,
  ): Promise<AttemptRow | null> {
    const { rows } = await tx.query<AttemptRow>(
      `select ${ATTEMPT} from payments.attempts where order_id = $1 and token_hash = $2`,
      [orderId, tokenHash],
    );
    return rows[0] ?? null;
  }

  async attemptsWithin(tx: pg.PoolClient, orderId: string, seconds: number): Promise<number> {
    const { rows } = await tx.query<{ n: number }>(
      `select count(*)::int as n from payments.attempts
        where order_id = $1 and created_at > now() - make_interval(secs => $2)`,
      [orderId, seconds],
    );
    return rows[0]!.n;
  }

  async startAttempt(
    tx: pg.PoolClient,
    orderId: string,
    number: number,
    tokenHash: Buffer,
  ): Promise<AttemptRow> {
    const { rows } = await tx.query<AttemptRow>(
      `insert into payments.attempts (order_id, number, token_hash) values ($1, $2, $3)
       returning ${ATTEMPT}`,
      [orderId, number, tokenHash],
    );
    return rows[0]!;
  }

  /** Moves an attempt on, unless another request already moved it from `from`. */
  async moveAttempt(
    tx: pg.PoolClient,
    attemptId: string,
    from: AttemptStatus,
    to: AttemptStatus,
    reason: PaymentDeclineReason | null = null,
  ): Promise<boolean> {
    const { rowCount } = await tx.query(
      `update payments.attempts set status = $3, reason = $4, updated_at = now()
        where id = $1 and status = $2`,
      [attemptId, from, to, reason],
    );
    return rowCount === 1;
  }
}
