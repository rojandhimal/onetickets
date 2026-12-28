import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  calculatePricing,
  type CreatedPaymentDto,
  type EventDraftDto,
  type HoldDto,
  type OrderPaymentDto,
  type PayOrderBody,
} from '@onetickets/shared';
import type { NextFunction, Response } from 'express';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { type AppRequest, Turnstile } from '../src/modules/identity/index.js';
import { HoldsService } from '../src/modules/inventory/index.js';
import { Mailer, OutboxMailer } from '../src/modules/notifications/index.js';
import {
  FakePaymentGateway,
  PAYMENT_GATEWAY,
  PaymentOutcomeUnknown,
} from '../src/modules/payments/index.js';
import {
  appDatabaseUrl,
  migrationDatabaseUrl,
  seedOrganisation,
  seedUser,
  uniqueEmail,
  withMigrator,
  withOwner,
} from './db.js';

const HOUR = 60 * 60 * 1000;
const PAYMENTS_ROLE = 'ot_payments_test';

/** S4-3, SEC-1 and ARCH-1, with the in-memory Stripe. Nothing here reaches the network. */
describe('paid checkout (S4-3)', () => {
  let app: INestApplication;
  let owner: string;
  let org: string;
  let stripe: FakePaymentGateway;
  let mailer: OutboxMailer;
  let token = 0;

  const server = () => app.getHttpServer();
  const send = (method: 'get' | 'post' | 'patch' | 'delete', path: string, user?: string) => {
    const agent = request(server());
    return agent[method](path).set({
      origin: 'http://localhost:3000',
      ...(user ? { 'x-test-user': user } : {}),
    });
  };
  const post = (path: string, body: object = {}, user?: string) =>
    send('post', path, user).send(body);
  const bearer = (payment: { ticketKey: string }) => ({
    authorization: `Bearer ${payment.ticketKey}`,
  });
  const sql = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
    (await withOwner((c) => c.query<T>(text, values))).rows;

  /** A fresh card and a fresh single-use token whose name says what Stripe will answer. */
  const ctoken = (outcome: string) => `ctoken_fake_${outcome}_${(token += 1)}`;

  async function live(
    types: { priceCents: number; absorbFees?: boolean }[] = [{ priceCents: 5000 }],
  ): Promise<EventDraftDto> {
    const base = `/organisations/${org}/events`;
    const created = (await post(base, { template: 'workshop' }, owner).expect(201)).body;
    const startsAt = new Date(Date.now() + 72 * HOUR);
    let event = (
      await send('patch', `${base}/${created.id}`, owner)
        .send({
          version: created.version,
          name: 'Paid print night',
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 3 * HOUR).toISOString(),
          venue: { kind: 'online', url: 'https://meet.example.test/room' },
          contactEmail: 'hello@example.test',
        })
        .expect(200)
    ).body as EventDraftDto;
    for (const [index, type] of types.entries()) {
      const input = {
        name: `Ticket ${index + 1}`,
        capacity: 20,
        maxPerOrder: 5,
        salesStart: { kind: 'on_publish' },
        salesEnd: { kind: 'event_start' },
        ...type,
      };
      const path = `${base}/${event.id}/ticket-types`;
      event =
        index === 0
          ? (
              await send('patch', `${path}/${event.ticketTypes[0]!.id}`, owner)
                .send(input)
                .expect(200)
            ).body
          : (await post(path, input, owner).expect(201)).body;
    }
    return (await post(`${base}/${event.id}/publish`, {}, owner).expect(200)).body;
  }

  const reprice = (event: EventDraftDto, priceCents: number) =>
    send(
      'patch',
      `/organisations/${org}/events/${event.id}/ticket-types/${event.ticketTypes[0]!.id}`,
      owner,
    )
      .send({
        name: 'Ticket 1',
        capacity: 20,
        maxPerOrder: 5,
        salesStart: { kind: 'on_publish' },
        salesEnd: { kind: 'event_start' },
        priceCents,
      })
      .expect(200);

  const hold = async (ticketTypeId: string, quantity = 1) =>
    (await post('/public/holds', { ticketTypeId, quantity }).expect(201)).body as HoldDto;

  function checkout(holds: HoldDto[], expectedTotalCents: number, outcome = 'ok'): PayOrderBody {
    return {
      idempotencyKey: randomUUID(),
      holds: holds.map((h) => ({ id: h.id, token: h.token })),
      name: 'Alex Example',
      email: uniqueEmail('payer'),
      marketingOptIn: false,
      expectedTotalCents,
      confirmationTokenId: ctoken(outcome),
    };
  }
  const pay = (body: PayOrderBody) => post('/public/orders/pay', body);
  const paid = async (body: PayOrderBody) =>
    (await pay(body).expect(200)).body as CreatedPaymentDto;
  const intentFor = (orderId: string) =>
    [...stripe.intents.values()].find((i) => i.params.orderId === orderId);
  const issued = async (event: EventDraftDto) =>
    (
      await sql<{ n: number }>(
        'select count(*)::int as n from ticketing.tickets where event_id = $1',
        [event.id],
      )
    )[0]!.n;

  beforeAll(async () => {
    vi.stubEnv('STRIPE_CONNECT_FAKE', 'true');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: AppRequest, _res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (userId) req.auth = { userId, mfaVerified: false };
      next();
    });
    await app.init();
    stripe = app.get(PAYMENT_GATEWAY);
    mailer = app.get(Mailer);
    owner = await seedUser(uniqueEmail('paid-owner'));
    await withMigrator(async (c) => {
      const { rowCount } = await c.query('select from pg_roles where rolname = $1', [
        PAYMENTS_ROLE,
      ]);
      if (!rowCount)
        await c.query(`create role ${PAYMENTS_ROLE} login password '${PAYMENTS_ROLE}'`);
      await c.query(`grant ot_payments to ${PAYMENTS_ROLE}`);
    });
  });

  beforeEach(async () => {
    vi.stubEnv('FEATURE_PAID_TICKETS', 'on');
    await sql("delete from identity.rate_limits where key like 'payment%'");
    org = await seedOrganisation('Paid Checkout Org', [{ userId: owner, role: 'owner' }]);
    await sql(
      `update identity.organisations
          set stripe_account_id = $2, stripe_charges_enabled = true,
              stripe_business_name = 'Example Events Pty Ltd',
              stripe_statement_descriptor = 'EXAMPLE EVENTS'
        where id = $1`,
      [org, `acct_test_${org.replace(/-/g, '')}`],
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await app.close();
  });

  it('charges the server total for the organiser and stores the whole breakdown (ARCH-1)', async () => {
    const event = await live([{ priceCents: 5000 }, { priceCents: 3000, absorbFees: true }]);
    const holds = [
      await hold(event.ticketTypes[0]!.id, 2),
      await hold(event.ticketTypes[1]!.id, 1),
    ];
    const lines = [
      { priceCents: 5000, absorbFees: false, quantity: 2 },
      { priceCents: 3000, absorbFees: true, quantity: 1 },
    ];
    const total = calculatePricing(lines);
    const payment = await paid(checkout(holds, total.buyerPaysCents));
    expect(payment).toMatchObject({ status: 'processing', totalCents: total.buyerPaysCents });

    const intent = intentFor(payment.orderId)!;
    expect(intent.charges).toBe(1);
    expect(intent.params).toEqual({
      orderId: payment.orderId,
      organisationId: org,
      eventId: event.id,
      accountId: `acct_test_${org.replace(/-/g, '')}`,
      amountCents: total.buyerPaysCents,
      applicationFeeCents: total.platformRevenueCents,
    });

    const [order] = await sql(
      `select currency, requires_payment, ticket_price_cents::int, booking_fee_cents::int,
              processing_fee_cents::int, added_gst_cents::int, buyer_fees_cents::int,
              buyer_pays_cents::int, platform_revenue_cents::int, organiser_net_cents::int,
              ticket_gst_cents::int
         from checkout.orders where id = $1`,
      [payment.orderId],
    );
    expect(order).toEqual({
      currency: 'AUD',
      requires_payment: true,
      ticket_price_cents: total.ticketPriceCents,
      booking_fee_cents: total.bookingFeeCents,
      processing_fee_cents: total.processingFeeCents,
      added_gst_cents: total.addedGstCents,
      buyer_fees_cents: total.buyerFeesCents,
      buyer_pays_cents: total.buyerPaysCents,
      platform_revenue_cents: total.platformRevenueCents,
      organiser_net_cents: total.organiserNetCents,
      ticket_gst_cents: total.ticketGstCents,
    });
    // INV-10: the lines add up to the order.
    const [sums] = await sql(
      `select count(*)::int as lines, sum(buyer_pays_cents)::int as pays,
              sum(platform_revenue_cents)::int as fees, sum(organiser_net_cents)::int as net,
              sum(ticket_gst_cents)::int as gst
         from checkout.order_lines where order_id = $1`,
      [payment.orderId],
    );
    expect(sums).toEqual({
      lines: 2,
      pays: total.buyerPaysCents,
      fees: total.platformRevenueCents,
      net: total.organiserNetCents,
      gst: total.ticketGstCents,
    });
  });

  it('never issues a ticket, email or proof of payment, and shows the order as processing', async () => {
    const event = await live();
    const held = await hold(event.ticketTypes[0]!.id, 2);
    const body = checkout([held], 10670);
    const payment = await paid(body);

    expect(await issued(event)).toBe(0);
    expect(mailer.sent.some((m) => m.to === body.email)).toBe(false);
    expect(
      await sql('select 1 from payments.confirmations where order_id = $1', [payment.orderId]),
    ).toEqual([]);
    const view = await send('get', `/public/orders/${payment.orderId}/tickets`)
      .set(bearer(payment))
      .expect(200);
    expect(view.body).toMatchObject({
      payment: 'processing',
      tickets: [],
      pricing: { quantity: 2, buyerPaysCents: 10670 },
    });
    // The stock stays held for the webhook, not sold.
    const [stock] = await sql(
      `select i.held, i.sold, h.converted_at, h.expires_at > now() + interval '14 minutes' as kept
         from inventory.holds h join inventory.ticket_inventory i using (ticket_type_id)
        where h.id = $1`,
      [held.id],
    );
    expect(stock).toEqual({ held: 2, sold: 0, converted_at: null, kept: true });

    // The free route can't be used to finish it, with the same key or another.
    const free = {
      idempotencyKey: body.idempotencyKey,
      holds: body.holds,
      name: body.name,
      email: body.email,
      marketingOptIn: body.marketingOptIn,
    };
    expect((await post('/public/orders', free).expect(409)).body.code).toBe('idempotency_conflict');
    expect(
      (await post('/public/orders', { ...free, idempotencyKey: randomUUID() }).expect(422)).body
        .code,
    ).toBe('payment_required');
    expect(await issued(event)).toBe(0);
  });

  it('refuses a total that is not its own, before Stripe hears about it', async () => {
    const event = await live();
    const held = await hold(event.ticketTypes[0]!.id);
    const create = vi.spyOn(stripe, 'createIntent');
    const refused = await pay(checkout([held], 1)).expect(409);
    expect(refused.body).toMatchObject({
      code: 'price_changed',
      pricing: { buyerPaysCents: 5335, ticketPriceCents: 5000, buyerFeesCents: 335, quantity: 1 },
    });

    // The organiser raises the price while the buyer types their card number.
    await reprice(event, 6000);
    const changed = await pay(checkout([held], 5335)).expect(409);
    expect(changed.body.pricing.buyerPaysCents).toBe(
      calculatePricing({ priceCents: 6000 }).buyerPaysCents,
    );
    expect(create).not.toHaveBeenCalled();
    expect(await sql('select 1 from checkout.orders where event_id = $1', [event.id])).toEqual([]);
    // Agreeing to the new total works with the same hold.
    expect((await paid(checkout([held], changed.body.pricing.buyerPaysCents))).status).toBe(
      'processing',
    );
  });

  it('starts again when the price changes between a decline and the next try', async () => {
    const event = await live();
    const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335, 'card_declined');
    const first = await paid(body);
    await reprice(event, 6000);
    const again = { ...body, confirmationTokenId: ctoken('ok') };
    expect((await pay(again).expect(409)).body.code).toBe('price_changed');
    expect((await pay({ ...again, expectedTotalCents: 6396 }).expect(409)).body.code).toMatch(
      /payment_closed|price_changed/,
    );
    expect(intentFor(first.orderId)!.charges).toBe(0);
  });

  it.each([
    ['card_declined', 'card_declined'],
    ['insufficient_funds', 'insufficient_funds'],
    ['expired_card', 'expired_card'],
    ['incorrect_cvc', 'incorrect_cvc'],
  ])(
    'reports %s and lets the buyer try another card on the same order',
    async (outcome, reason) => {
      const event = await live();
      const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335, outcome);
      const declined = await paid(body);
      expect(declined).toMatchObject({ status: 'declined', reason });
      const view = await send('get', `/public/orders/${declined.orderId}/tickets`)
        .set(bearer(declined))
        .expect(200);
      expect(view.body.payment).toBe('incomplete');

      const second = await paid({ ...body, confirmationTokenId: ctoken('ok') });
      expect(second).toMatchObject({ status: 'processing', orderId: declined.orderId });
      expect(intentFor(second.orderId)!.charges).toBe(1);
      // Once Stripe has the money there is no third attempt.
      expect(
        (await pay({ ...body, confirmationTokenId: ctoken('ok') }).expect(409)).body.code,
      ).toBe('payment_in_progress');
      expect(intentFor(second.orderId)!.charges).toBe(1);
    },
  );

  it('charges once for repeated and parallel requests (INV-5, INV-7)', async () => {
    const event = await live();
    const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335);
    const replies = await Promise.all([pay(body), pay(body), pay(body)]);
    const repeat = await paid(body);
    expect(repeat.status).toBe('processing');
    for (const reply of replies) {
      expect([200, 409]).toContain(reply.status);
      if (reply.status === 200) expect(reply.body.orderId).toBe(repeat.orderId);
      else expect(reply.body.code).toBe('payment_in_progress');
    }
    expect(intentFor(repeat.orderId)!.charges).toBe(1);
    expect(await sql('select 1 from checkout.orders where event_id = $1', [event.id])).toHaveLength(
      1,
    );

    // The same key with a corrected email isn't quietly the old order.
    const other = await pay({ ...body, email: uniqueEmail('typo') }).expect(409);
    expect(other.body.code).toBe('idempotency_conflict');
    // The same holds under a new key can't be paid for twice.
    const twice = await pay({
      ...body,
      idempotencyKey: randomUUID(),
      confirmationTokenId: ctoken('ok'),
    }).expect(409);
    expect(twice.body.code).toBe('hold_in_use');
  });

  it('charges on the server after the bank check, while the tickets are still held', async () => {
    const event = await live();
    const held = await hold(event.ticketTypes[0]!.id);
    await sql("update inventory.holds set expires_at = now() + interval '1 minute' where id = $1", [
      held.id,
    ]);
    const payment = await paid(checkout([held], 5335, '3ds_ok'));
    expect(payment).toMatchObject({ status: 'requires_action' });
    expect(payment.clientSecret).toMatch(/_secret_/);
    const intent = intentFor(payment.orderId)!;
    expect(intent.charges).toBe(0);
    const left = async () =>
      (
        await sql<{ s: number }>(
          'select extract(epoch from expires_at - now())::int as s from inventory.holds where id = $1',
          [held.id],
        )
      )[0]!.s;
    expect(await left()).toBeGreaterThan(280);
    expect(await left()).toBeLessThanOrEqual(300);

    const path = `/public/orders/${payment.orderId}/payment`;
    await post(`${path}/continue`).expect(404);
    await post(`${path}/continue`)
      .set({ authorization: `Bearer ${'x'.repeat(43)}` })
      .expect(404);
    expect(intent.charges).toBe(0);

    const done = await post(`${path}/continue`).set(bearer(payment)).expect(200);
    expect(done.body.status).toBe('processing');
    await post(`${path}/continue`).set(bearer(payment)).expect(200);
    expect(intent.charges).toBe(1);
  });

  it('does not charge after the bank check if the hold has gone', async () => {
    const event = await live();
    const held = await hold(event.ticketTypes[0]!.id);
    const payment = await paid(checkout([held], 5335, '3ds_ok'));
    await sql("update inventory.holds set expires_at = now() - interval '1 second' where id = $1", [
      held.id,
    ]);
    await app.get(HoldsService).sweepExpired();
    const late = await post(`/public/orders/${payment.orderId}/payment/continue`)
      .set(bearer(payment))
      .expect(410);
    expect(late.body.code).toBe('hold_expired');
    expect(intentFor(payment.orderId)!.charges).toBe(0);
  });

  it('extends for the bank check once, and never keeps a hold past 30 minutes', async () => {
    const event = await live();
    const held = await hold(event.ticketTypes[0]!.id);
    const body = checkout([held], 5335, '3ds_ok');
    const first = await paid(body);
    const [before] = await sql(
      'select hold_extended_at from payments.payment_intents where order_id = $1',
      [first.orderId],
    );
    expect(before!.hold_extended_at).not.toBeNull();
    await sql("update inventory.holds set expires_at = now() + interval '1 minute' where id = $1", [
      held.id,
    ]);
    // Closed the bank's sheet and tried another card that also needs a check.
    await paid({ ...body, confirmationTokenId: ctoken('3ds_ok') });
    const [again] = await sql<{ s: number }>(
      'select extract(epoch from expires_at - now())::int as s from inventory.holds where id = $1',
      [held.id],
    );
    expect(again!.s).toBeLessThanOrEqual(120);

    await sql(
      `update inventory.holds set created_at = now() - interval '29 minutes 40 seconds',
              expires_at = now() + interval '10 seconds' where id = $1`,
      [held.id],
    );
    const old = await pay({ ...body, confirmationTokenId: ctoken('ok') }).expect(410);
    expect(old.body.code).toBe('hold_expired');
    expect(intentFor(first.orderId)!.charges).toBe(0);
  });

  it('treats a lost answer as unknown, then asks Stripe instead of charging again', async () => {
    const event = await live();
    const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335, 'timeout_ok');
    const unknown = await paid(body);
    expect(unknown.status).toBe('checking');
    // Another card can't be tried while the first may have been charged.
    expect((await pay({ ...body, confirmationTokenId: ctoken('ok') }).expect(409)).body.code).toBe(
      'payment_in_progress',
    );

    await sql(
      "update payments.attempts set updated_at = now() - interval '2 minutes' where order_id = $1",
      [unknown.orderId],
    );
    const status = await send('get', `/public/orders/${unknown.orderId}/payment`)
      .set(bearer(unknown))
      .expect(200);
    expect((status.body as OrderPaymentDto).status).toBe('processing');
    expect(intentFor(unknown.orderId)!.charges).toBe(1);
  });

  it('keeps no transaction open while it waits for Stripe', async () => {
    const event = await live();
    const typeId = event.ticketTypes[0]!.id;
    const body = checkout([await hold(typeId)], 5335);
    const open: number[] = [];
    const watch = async () => {
      const [row] = await sql<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where usename = 'ot_app_test' and state like 'idle in transaction%'`,
      );
      open.push(row!.n);
      // Someone else can still take a ticket of the same type.
      await hold(typeId);
    };
    for (const method of ['cardFingerprint', 'createIntent', 'confirm'] as const) {
      const real = stripe[method].bind(stripe) as (...args: unknown[]) => Promise<never>;
      vi.spyOn(stripe, method).mockImplementation(async (...args: unknown[]) => {
        await watch();
        return real(...args);
      });
    }
    await paid(body);
    expect(open).toEqual([0, 0, 0]);
  });

  it('says so when Stripe cannot make the payment, and lets the buyer retry', async () => {
    const event = await live();
    const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335);
    vi.spyOn(stripe, 'createIntent').mockRejectedValueOnce(new Error('sk_test_leak'));
    expect((await paid(body)).status).toBe('failed');
    vi.spyOn(stripe, 'cardFingerprint').mockRejectedValueOnce(new PaymentOutcomeUnknown());
    await pay({ ...body, confirmationTokenId: ctoken('ok') }).expect(503);
    expect((await paid({ ...body, confirmationTokenId: ctoken('ok') })).status).toBe('processing');
  });

  describe('card testing (SEC-1)', () => {
    it('stops at 5 attempts for an order, and keeps the hold', async () => {
      const event = await live();
      const held = await hold(event.ticketTypes[0]!.id);
      const body = checkout([held], 5335, 'card_declined');
      for (let i = 0; i < 5; i += 1) {
        await paid({ ...body, confirmationTokenId: ctoken('card_declined') });
        await sql("delete from identity.rate_limits where key like 'payment:%'");
      }
      const limited = await pay({ ...body, confirmationTokenId: ctoken('ok') }).expect(429);
      expect(limited.body).toMatchObject({
        code: 'too_many_payment_attempts',
        retryAfterSeconds: 600,
      });
      const status = await send('get', `/public/holds/${held.id}`).set('x-hold-token', held.token);
      expect(status.body.status).toBe('active');
    });

    it('limits one email, one card and one address across orders', async () => {
      const event = await live();
      const typeId = event.ticketTypes[0]!.id;
      const email = uniqueEmail('tester');
      const attempt = async (extra: Partial<PayOrderBody>) =>
        (await pay({ ...checkout([await hold(typeId)], 5335, 'card_declined'), ...extra })).status;

      const byEmail = [];
      for (let i = 0; i < 6; i += 1) byEmail.push(await attempt({ email }));
      expect(byEmail).toEqual([200, 200, 200, 200, 200, 429]);

      await sql("delete from identity.rate_limits where key like 'payment:%'");
      const byCard = [];
      for (let i = 0; i < 6; i += 1) {
        byCard.push(await attempt({ confirmationTokenId: `ctoken_fake_card_declined_cardA${i}` }));
      }
      expect(byCard).toEqual([200, 200, 200, 200, 200, 429]);

      await sql("delete from identity.rate_limits where key like 'payment:%'");
      const byAddress = [];
      const held = await hold(typeId);
      for (let i = 0; i < 21; i += 1) {
        byAddress.push((await pay(checkout([held], 1))).status);
      }
      expect(byAddress.slice(0, 20)).toEqual(Array(20).fill(409));
      expect(byAddress[20]).toBe(429);

      // Nothing readable is kept.
      const keys = await sql<{ key: string }>(
        "select key from identity.rate_limits where key like 'payment:%'",
      );
      expect(keys.length).toBeGreaterThan(0);
      expect(JSON.stringify(keys)).not.toMatch(/@|127\.0\.0\.1|fake_/);
    });

    it('fails closed when Turnstile refuses, is down or is off with a real Stripe', async () => {
      const event = await live();
      const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335);
      const turnstile = app.get(Turnstile, { strict: false });
      const card = vi.spyOn(stripe, 'cardFingerprint');
      vi.spyOn(turnstile, 'enabled', 'get').mockReturnValue(true);
      const verify = vi.spyOn(turnstile, 'verify');

      verify.mockResolvedValue('failed');
      expect((await pay(body).expect(403)).body.code).toBe('challenge_failed');
      verify.mockResolvedValue('unavailable');
      expect((await pay(body).expect(503)).body.code).toBe('challenge_unavailable');

      vi.spyOn(turnstile, 'enabled', 'get').mockReturnValue(false);
      Object.defineProperty(stripe, 'fake', { value: false, configurable: true });
      try {
        expect((await pay(body).expect(503)).body.code).toBe('challenge_unavailable');
        const options = await send('get', `/public/events/${event.slug}/payment-options`);
        expect(options.body).toEqual({ available: false });
      } finally {
        Object.defineProperty(stripe, 'fake', { value: true, configurable: true });
      }
      expect(card).not.toHaveBeenCalled();
      // Failed checks never count against the email, so nobody can be locked out by a script.
      const counted = await sql(
        "select 1 from identity.rate_limits where key like 'payment:email:%'",
      );
      expect(counted).toEqual([]);

      vi.spyOn(turnstile, 'enabled', 'get').mockReturnValue(true);
      verify.mockResolvedValue('passed');
      expect((await paid({ ...body, turnstileToken: 'tok' })).status).toBe('processing');
      expect(verify).toHaveBeenLastCalledWith('tok');
    });

    it('raises one alert when declines spike for an organiser', async () => {
      const event = await live();
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const alerts = () => warn.mock.calls.filter(([m]) => String(m).startsWith('Card decline'));
      const decline = async () =>
        paid(checkout([await hold(event.ticketTypes[0]!.id)], 5335, 'card_declined'));
      await decline();
      expect(alerts()).toEqual([]);
      await sql('update identity.rate_limits set count = 14 where key = $1', [
        `payment-declines:${org}`,
      ]);
      await decline();
      await decline();
      expect(alerts()).toEqual([
        [`Card decline spike: 15 declined payments in 10 minutes for organisation ${org}`],
      ]);
    });

    it('refuses card details in the request and keeps none', async () => {
      const event = await live();
      const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335);
      for (const extra of [
        { cardNumber: '4242424242424242' },
        { card: { number: '4242424242424242', cvc: '123' } },
        { confirmationTokenId: '4242424242424242' },
      ]) {
        await pay({ ...body, ...extra } as PayOrderBody).expect(422);
      }
      const [found] = await sql<{ n: number }>(
        `select (select count(*) from checkout.orders o where o::text like '%4242424242424242%')::int
              + (select count(*) from payments.attempts a where a::text like '%4242424242424242%')::int
              as n`,
      );
      expect(found!.n).toBe(0);
    });
  });

  describe('when payment is not possible', () => {
    it('refuses an organiser whose Stripe account cannot take charges', async () => {
      const event = await live();
      const held = await hold(event.ticketTypes[0]!.id);
      const path = `/public/events/${event.slug}/payment-options`;
      expect((await send('get', path).expect(200)).body).toEqual({
        available: true,
        publishableKey: 'pk_test_fake',
        stripeAccountId: `acct_test_${org.replace(/-/g, '')}`,
        sellerName: 'Example Events Pty Ltd',
        statementDescriptor: 'EXAMPLE EVENTS',
      });
      await sql('update identity.organisations set stripe_charges_enabled = false where id = $1', [
        org,
      ]);
      expect((await send('get', path).expect(200)).body).toEqual({ available: false });
      const refused = await pay(checkout([held], 5335)).expect(422);
      expect(refused.body.code).toBe('payments_unavailable');
      expect(await sql('select 1 from checkout.orders where event_id = $1', [event.id])).toEqual(
        [],
      );
    });

    it('does nothing with the flag off', async () => {
      const event = await live();
      const held = await hold(event.ticketTypes[0]!.id);
      const waiting = await paid(checkout([await hold(event.ticketTypes[0]!.id)], 5335, '3ds_ok'));
      vi.stubEnv('FEATURE_PAID_TICKETS', '');
      const options = await send('get', `/public/events/${event.slug}/payment-options`);
      expect(options.body).toEqual({ available: false });
      expect((await pay(checkout([held], 5335)).expect(422)).body.code).toBe(
        'paid_tickets_disabled',
      );
      await post(`/public/orders/${waiting.orderId}/payment/continue`)
        .set(bearer(waiting))
        .expect(422);
      expect(intentFor(waiting.orderId)!.charges).toBe(0);
    });

    it("refuses a total under Stripe's minimum", async () => {
      const event = await live([{ priceCents: 5 }]);
      const body = checkout(
        [await hold(event.ticketTypes[0]!.id)],
        calculatePricing({ priceCents: 5 }).buyerPaysCents,
      );
      expect((await pay(body).expect(422)).body.code).toBe('amount_too_small');
    });
  });

  describe('in the database', () => {
    const asRole = async <T>(user: string, work: (c: pg.Client) => Promise<T>): Promise<T> => {
      const url = new URL(migrationDatabaseUrl());
      url.username = user;
      url.password = user;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      try {
        return await work(client);
      } finally {
        await client.end();
      }
    };

    it("keeps proof of payment out of checkout's reach", async () => {
      const event = await live();
      const payment = await paid(checkout([await hold(event.ticketTypes[0]!.id)], 5335));
      const intentId = `pi_fake_${payment.orderId.replace(/-/g, '')}`;
      const insert = `insert into payments.confirmations
          (payment_intent_id, order_id, stripe_event_id, currency, amount_cents)
        values ('${intentId}', '${payment.orderId}', 'evt_${randomUUID().replace(/-/g, '')}', 'AUD', 5335)`;

      const app = new URL(appDatabaseUrl()).username;
      await asRole(app, async (c) => {
        await c.query("select set_config('app.order_id', $1, false)", [payment.orderId]);
        for (const statement of [
          insert,
          'update payments.confirmations set amount_cents = 1',
          'delete from payments.confirmations',
          'set role ot_payments',
          `update checkout.orders set requires_payment = false where id = '${payment.orderId}'`,
          'update payments.payment_intents set amount_cents = 1',
          'update inventory.holds set accepted_price_cents = 0',
        ]) {
          await expect(c.query(statement)).rejects.toMatchObject({ code: '42501' });
        }
      });

      await asRole(PAYMENTS_ROLE, async (c) => {
        await expect(c.query('select 1 from checkout.orders')).rejects.toMatchObject({
          code: '42501',
        });
        await c.query(insert);
        // INV-7: once per order.
        await expect(c.query(insert.replace('evt_', 'evt_again'))).rejects.toMatchObject({
          code: '23505',
        });
      });
      // Even with proof, tickets stay refused until S4-4 replaces the trigger.
      await asRole(app, async (c) => {
        await c.query("select set_config('app.order_id', $1, false)", [payment.orderId]);
        await expect(
          c.query(
            `insert into ticketing.tickets (ref, organisation_id, event_id, ticket_type_id, order_id)
             values ('AAAAAAAA', $1, $2, $3, $4)`,
            [org, event.id, event.ticketTypes[0]!.id, payment.orderId],
          ),
        ).rejects.toMatchObject({ constraint: 'paid_tickets_require_payment' });
      });
    });

    it("hides a waiting order from the organiser, the attendee portal and other orders' keys", async () => {
      const event = await live();
      const body = checkout([await hold(event.ticketTypes[0]!.id)], 5335);
      const payment = await paid(body);
      const count = (scope: string, value: string, table: string) =>
        asRole(new URL(appDatabaseUrl()).username, async (c) => {
          await c.query('select set_config($1, $2, false)', [scope, value]);
          return (await c.query(`select count(*)::int as n from ${table}`)).rows[0].n as number;
        });
      expect(await count('app.organisation_id', org, 'checkout.orders')).toBe(0);
      expect(await count('app.attendee_email', body.email, 'checkout.orders')).toBe(0);
      for (const table of [
        'checkout.orders',
        'checkout.order_lines',
        'payments.payment_intents',
        'payments.attempts',
      ]) {
        expect(await count('app.order_id', payment.orderId, table)).toBe(1);
        expect(await count('app.order_id', randomUUID(), table)).toBe(0);
        expect(await count('app.organisation_id', randomUUID(), table)).toBe(0);
      }
      const other = await paid(checkout([await hold(event.ticketTypes[0]!.id)], 5335));
      await send('get', `/public/orders/${payment.orderId}/payment`).set(bearer(other)).expect(404);
    });

    it('refuses paid holds from an api that does not know about them (rollback)', async () => {
      const event = await live();
      const typeId = event.ticketTypes[0]!.id;
      const insert = (columns: string, values: string) =>
        asRole(new URL(appDatabaseUrl()).username, (c) =>
          c.query(
            `insert into inventory.holds
               (ticket_type_id, organisation_id, event_id, quantity, token_hash, expires_at${columns})
             values ($1, $2, $3, 1, sha256($4::bytea), now() + interval '10 minutes'${values})`,
            [typeId, org, event.id, randomUUID()],
          ),
        );
      await expect(insert('', '')).rejects.toMatchObject({
        constraint: 'paid_tickets_require_payment',
      });
      await expect(insert(', accepted_price_cents', ', 4000')).rejects.toMatchObject({
        constraint: 'hold_price_changed',
      });
      await insert(', accepted_price_cents', ', 5000');
    });

    it('fails a repeatable-read hold that raced a price change instead of using the old price', async () => {
      const event = await live();
      const typeId = event.ticketTypes[0]!.id;
      await asRole(new URL(appDatabaseUrl()).username, async (c) => {
        await c.query('begin isolation level repeatable read');
        await c.query('select 1 from inventory.ticket_inventory');
        await reprice(event, 9000);
        await expect(
          c.query(
            `insert into inventory.holds
               (ticket_type_id, organisation_id, event_id, quantity, token_hash, expires_at,
                accepted_price_cents)
             values ($1, $2, $3, 1, sha256($4::bytea), now() + interval '10 minutes', 5000)`,
            [typeId, org, event.id, randomUUID()],
          ),
        ).rejects.toMatchObject({ code: '40001' });
        await c.query('rollback');
      });
    });
  });

  it('will not let the organiser remove a ticket type someone is paying for', async () => {
    const event = await live([{ priceCents: 5000 }, { priceCents: 3000 }]);
    const typeId = event.ticketTypes[0]!.id;
    const held = await hold(typeId);
    await paid(checkout([held], 5335));
    const remove = () =>
      send('delete', `/organisations/${org}/events/${event.id}/ticket-types/${typeId}`, owner);
    expect((await remove().expect(409)).body.code).toBe('tickets_sold_or_held');
    // The order stays on record after its hold lapses, so the ticket type does too.
    await sql("update inventory.holds set expires_at = now() - interval '1 second' where id = $1", [
      held.id,
    ]);
    await app.get(HoldsService).sweepExpired();
    expect((await remove().expect(409)).body.code).toBe('tickets_sold_or_held');
  });

  it('limits public price quotes for one address', async () => {
    const event = await live();
    await sql("delete from identity.rate_limits where key like 'pricing:%'");
    const quote = () =>
      post(`/public/events/${event.slug}/pricing`, {
        items: [{ ticketTypeId: event.ticketTypes[0]!.id, quantity: 1 }],
      });
    await quote().expect(200);
    await sql("update identity.rate_limits set count = 120 where key like 'pricing:%'");
    expect((await quote().expect(429)).body.code).toBe('rate_limited');
    await sql("delete from identity.rate_limits where key like 'pricing:%'");
  });
});
