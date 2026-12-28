import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { CreatedOrderDto, EventDraftDto, HoldDto, TicketTypeInput } from '@onetickets/shared';
import type { NextFunction, Response } from 'express';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AppRequest } from '../src/modules/identity/index.js';
import { Mailer, OutboxMailer } from '../src/modules/notifications/index.js';
import {
  appDatabaseUrl,
  seedOrganisation,
  seedUser,
  superuserDatabaseUrl,
  uniqueEmail,
  withOwner,
} from './db.js';

const HOUR = 60 * 60 * 1000;

const ticket = (overrides: Partial<TicketTypeInput> = {}): TicketTypeInput => ({
  name: 'General admission',
  capacity: 20,
  maxPerOrder: 5,
  priceCents: 5000,
  salesStart: { kind: 'on_publish' },
  salesEnd: { kind: 'event_start' },
  ...overrides,
});

describe('fee calculator and all-in pricing (S4-2, INV-10)', () => {
  let app: INestApplication;
  let owner: string;
  let finance: string;
  let stranger: string;
  let org: string;
  let otherOrg: string;
  let mailer: OutboxMailer;

  const server = () => app.getHttpServer();
  const headers = (user?: string) => ({
    origin: 'http://localhost:3000',
    ...(user ? { 'x-test-user': user, 'x-test-mfa': 'false' } : {}),
  });
  const get = (path: string, user?: string) => request(server()).get(path).set(headers(user));
  const post = (path: string, body: object = {}, user?: string) =>
    request(server()).post(path).set(headers(user)).send(body);
  const base = (event: EventDraftDto) => `/organisations/${org}/events/${event.id}`;

  async function draft(): Promise<EventDraftDto> {
    const created = await post(
      `/organisations/${org}/events`,
      { template: 'workshop' },
      owner,
    ).expect(201);
    const startsAt = new Date(Date.now() + 72 * HOUR);
    const { body } = await request(server())
      .patch(base(created.body as EventDraftDto))
      .set(headers(owner))
      .send({
        version: created.body.version,
        name: 'Pricing test night',
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 3 * HOUR).toISOString(),
        venue: { kind: 'online', url: 'https://meet.example.test/room' },
        contactEmail: 'hello@example.test',
      })
      .expect(200);
    return body as EventDraftDto;
  }

  const edit = (event: EventDraftDto, overrides: Partial<TicketTypeInput> = {}, index = 0) =>
    request(server())
      .patch(`${base(event)}/ticket-types/${event.ticketTypes[index]!.id}`)
      .set(headers(owner))
      .send(ticket(overrides));

  async function payouts(enabled: boolean) {
    await withOwner((c) =>
      c.query('update identity.organisations set stripe_charges_enabled = $2 where id = $1', [
        org,
        enabled,
      ]),
    );
  }

  async function publish(event: EventDraftDto): Promise<EventDraftDto> {
    const { body } = await post(`${base(event)}/publish`, {}, owner).expect(200);
    return body as EventDraftDto;
  }

  async function livePaid(overrides: Partial<TicketTypeInput> = {}): Promise<EventDraftDto> {
    await payouts(true);
    const event = await draft();
    await edit(event, overrides).expect(200);
    return publish(event);
  }

  const hold = (ticketTypeId: string, quantity = 1) =>
    post('/public/holds', { ticketTypeId, quantity });

  const book = (holds: HoldDto[]) =>
    post('/public/orders', {
      idempotencyKey: randomUUID(),
      holds: holds.map((h) => ({ id: h.id, token: h.token })),
      name: 'Alex Example',
      email: uniqueEmail('pricing-buyer'),
      marketingOptIn: false,
    });

  async function card(slug: string) {
    let cursor: string | null = null;
    do {
      const response: request.Response = await get('/public/events')
        .query({ limit: '50', ...(cursor ? { cursor } : {}) })
        .expect(200);
      const found = (response.body.items as { slug: string; priceFromAllInCents: number }[]).find(
        (item) => item.slug === slug,
      );
      if (found) return found;
      cursor = response.body.nextCursor as string | null;
    } while (cursor);
    return undefined;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: AppRequest, _res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (userId) req.auth = { userId, mfaVerified: false };
      next();
    });
    await app.init();
    mailer = app.get(Mailer);
    [owner, finance, stranger] = (await Promise.all(
      ['owner', 'finance', 'stranger'].map((label) => seedUser(uniqueEmail(label))),
    )) as [string, string, string];
    otherOrg = await seedOrganisation('Other Pricing Org', [{ userId: owner, role: 'owner' }]);
  });

  beforeEach(async () => {
    vi.stubEnv('FEATURE_PAID_TICKETS', 'on');
    org = await seedOrganisation('Pricing Org', [
      { userId: owner, role: 'owner' },
      { userId: finance, role: 'finance' },
    ]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await app.close();
  });

  it('previews fees on the server for event managers only', async () => {
    const event = await draft();
    const path = `${base(event)}/pricing`;
    const passed = await get(`${path}?priceCents=5000`, owner).expect(200);
    expect(passed.body).toMatchObject({
      currency: 'AUD',
      buyerPaysCents: 5335,
      feesCents: 335,
      organiserNetCents: 5000,
    });
    const absorbed = await get(`${path}?priceCents=5000&absorbFees=true`, owner).expect(200);
    expect(absorbed.body).toMatchObject({
      buyerPaysCents: 5000,
      feesCents: 335,
      organiserNetCents: 4665,
    });
    for (const query of [
      '',
      '?priceCents=-1',
      '?priceCents=1.5',
      '?priceCents=1000001',
      '?priceCents=1e3',
      '?priceCents=5000&priceCents=6000',
      '?priceCents=5000&absorbFees=yes',
    ]) {
      await get(`${path}${query}`, owner).expect(422);
    }
    await get(`${path}?priceCents=5000`).expect(401);
    await get(`${path}?priceCents=5000`, finance).expect(403);
    await get(`${path}?priceCents=5000`, stranger).expect(404);
    await get(
      `/organisations/${otherOrg}/events/${event.id}/pricing?priceCents=5000`,
      owner,
    ).expect(404);
    const unchanged = await get(base(event), owner).expect(200);
    expect(unchanged.body.ticketTypes[0].priceCents).toBe(0);
  });

  it('saves and audits the price and fee choice, and defaults to passing fees on', async () => {
    const event = await draft();
    const first = await edit(event).expect(200);
    expect(first.body.ticketTypes[0]).toMatchObject({
      priceCents: 5000,
      absorbFees: false,
      currency: 'AUD',
      pricing: { buyerPaysCents: 5335 },
    });

    await edit(event, { absorbFees: true }).expect(200);
    const preserved = await edit(event, { name: 'Renamed' }).expect(200);
    expect(preserved.body.ticketTypes[0]).toMatchObject({
      absorbFees: true,
      pricing: { buyerPaysCents: 5000, organiserNetCents: 4665 },
    });

    const added = await post(
      `${base(event)}/ticket-types`,
      ticket({ name: 'VIP', priceCents: 6000, absorbFees: true, currency: 'AUD' }),
      owner,
    ).expect(201);
    expect(added.body.ticketTypes[1]).toMatchObject({ absorbFees: true, priceCents: 6000 });

    const free = await edit(event, { priceCents: 0 }).expect(200);
    expect(free.body.ticketTypes[0]).toMatchObject({
      priceCents: 0,
      absorbFees: false,
      pricing: { buyerPaysCents: 0, feesCents: 0 },
    });

    const audit = await withOwner((c) =>
      c.query(
        `select detail from identity.audit_events
          where organisation_id = $1 and action = 'ticket_type.price_changed' order by id`,
        [org],
      ),
    );
    expect(audit.rows.map((r) => [r.detail.priceCents, r.detail.absorbFees])).toEqual([
      [5000, false],
      [5000, true],
      [6000, true],
      [0, false],
    ]);
  });

  it('refuses fractional prices, other currencies and absorbed fees above the price', async () => {
    const event = await draft();
    for (const priceCents of [10.5, -1, 1_000_001]) {
      await edit(event, { priceCents }).expect(422);
    }
    await request(server())
      .patch(`${base(event)}/ticket-types/${event.ticketTypes[0]!.id}`)
      .set(headers(owner))
      .send({ ...ticket(), currency: 'USD' })
      .expect(422);
    const tooSmall = await edit(event, { priceCents: 31, absorbFees: true }).expect(422);
    expect(tooSmall.body).toMatchObject({ code: 'fees_exceed_price', field: 'priceCents' });
    await post(
      `${base(event)}/ticket-types`,
      ticket({ priceCents: 31, absorbFees: true }),
      owner,
    ).expect(422);
    await edit(event, { priceCents: 32, absorbFees: true }).expect(200);
    await expect(
      withOwner((c) =>
        c.query("update catalogue.ticket_types set currency = 'USD' where event_id = $1", [
          event.id,
        ]),
      ),
    ).rejects.toThrow(/currency/);
  });

  it('requires charge-ready payouts to publish paid tickets or add them to a live event', async () => {
    const event = await draft();
    await edit(event).expect(200);
    await post(`${base(event)}/publish`, {}, owner).expect(422);

    const live = await publish(await draft());
    const changed = await edit(live).expect(422);
    expect(changed.body.code).toBe('payouts_required');
    const added = await post(`${base(live)}/ticket-types`, ticket(), owner).expect(422);
    expect(added.body.code).toBe('payouts_required');

    await payouts(true);
    await publish(event);
    await edit(live).expect(200);
  });

  it('shows the same all-in price on cards, the event page and checkout quotes', async () => {
    const live = await livePaid();
    const type = live.ticketTypes[0]!;
    const page = await get(`/public/events/${live.slug}`).expect(200);
    expect(page.body.priceFromAllInCents).toBe(5335);
    expect(page.body.ticketTypes[0].allInPriceCents).toBe(5335);
    expect(JSON.stringify(page.body)).not.toContain('organiserNetCents');
    expect((await card(live.slug!))?.priceFromAllInCents).toBe(5335);

    const quotePath = `/public/events/${live.slug}/pricing`;
    const quote = await post(quotePath, {
      items: [{ ticketTypeId: type.id, quantity: 2 }],
    }).expect(200);
    expect(quote.body).toEqual({
      currency: 'AUD',
      quantity: 2,
      ticketPriceCents: 10000,
      buyerFeesCents: 670,
      buyerPaysCents: 10670,
    });

    await post(quotePath, {
      items: [{ ticketTypeId: type.id, quantity: 1, priceCents: 1 }],
    }).expect(422);
    await post(quotePath, {
      items: [{ ticketTypeId: type.id, quantity: 1 }],
      total: 1,
    }).expect(422);
    for (const quantity of [0, -1, 1.5, 6]) {
      await post(quotePath, { items: [{ ticketTypeId: type.id, quantity }] }).expect(422);
    }
    await post(quotePath, { items: [] }).expect(422);
    await post(quotePath, {
      items: [
        { ticketTypeId: type.id, quantity: 1 },
        { ticketTypeId: type.id, quantity: 1 },
      ],
    }).expect(422);

    const other = await livePaid({ absorbFees: true });
    await post(quotePath, {
      items: [{ ticketTypeId: other.ticketTypes[0]!.id, quantity: 1 }],
    }).expect(404);
    const hidden = await draft();
    await post('/public/events/no-such-event/pricing', {
      items: [{ ticketTypeId: hidden.ticketTypes[0]!.id, quantity: 1 }],
    }).expect(404);

    // The absorbed A$52 ticket is cheaper for the buyer than a A$50 ticket with fees passed on.
    const mixed = await post(
      `${base(live)}/ticket-types`,
      ticket({ name: 'Members', priceCents: 5200, absorbFees: true }),
      owner,
    ).expect(201);
    expect(mixed.body.priceFromAllInCents).toBe(5200);
    expect((await get(`/public/events/${live.slug}`).expect(200)).body.priceFromAllInCents).toBe(
      5200,
    );
    expect((await card(live.slug!))?.priceFromAllInCents).toBe(5200);
  });

  it('hides paid tickets and refuses paid paths while the flag is off', async () => {
    const paid = await livePaid();
    const mixed = await livePaid();
    await post(
      `${base(mixed)}/ticket-types`,
      ticket({ name: 'Free entry', priceCents: 0 }),
      owner,
    ).expect(201);
    const unpublished = await draft();
    await edit(unpublished).expect(200);

    vi.stubEnv('FEATURE_PAID_TICKETS', '');
    await get(`/public/events/${paid.slug}`).expect(404);
    expect(await card(paid.slug!)).toBeUndefined();
    const visible = await get(`/public/events/${mixed.slug}`).expect(200);
    expect(visible.body.ticketTypes.map((t: { name: string }) => t.name)).toEqual(['Free entry']);
    expect(visible.body.priceFromAllInCents).toBe(0);
    expect((await card(mixed.slug!))?.priceFromAllInCents).toBe(0);

    const preview = await get(`${base(paid)}/pricing?priceCents=5000`, owner).expect(422);
    expect(preview.body.code).toBe('paid_tickets_disabled');
    await post(`/public/events/${paid.slug}/pricing`, {
      items: [{ ticketTypeId: paid.ticketTypes[0]!.id, quantity: 1 }],
    }).expect(422);
    await edit(unpublished).expect(422);
    const publishing = await post(`${base(unpublished)}/publish`, {}, owner).expect(422);
    expect(publishing.body.code).toBe('paid_tickets_disabled');
    await hold(paid.ticketTypes[0]!.id).expect(422);
    const organiser = await get(base(paid), owner).expect(200);
    expect(organiser.body).not.toHaveProperty('paidTicketsEnabled');
    expect(organiser.body.ticketTypes[0]).not.toHaveProperty('pricing');
  });

  it('never issues paid tickets through free checkout, including a hold made while free', async () => {
    await payouts(true);
    const paid = await publish(await draft());
    const paidHold = (await hold(paid.ticketTypes[0]!.id, 2).expect(201)).body as HoldDto;
    await edit(paid, { absorbFees: true }).expect(200);
    const refused = await book([paidHold]).expect(422);
    expect(refused.body.code).toBe('payment_required');

    const live = await publish(await draft());
    const earlier = (await hold(live.ticketTypes[0]!.id).expect(201)).body as HoldDto;
    await edit(live, { absorbFees: true }).expect(200);
    expect((await book([earlier]).expect(422)).body.code).toBe('payment_required');

    // A free first hold does not hide a paid second one.
    const free = await publish(await draft());
    await post(
      `${base(free)}/ticket-types`,
      ticket({ name: 'Paid entry', priceCents: 0 }),
      owner,
    ).expect(201);
    const twoTypes = (await get(base(free), owner).expect(200)).body as EventDraftDto;
    const types = twoTypes.ticketTypes;
    const freeHold = (await hold(types[0]!.id).expect(201)).body as HoldDto;
    const second = (await hold(types[1]!.id).expect(201)).body as HoldDto;
    await edit(twoTypes, { name: 'Paid entry' }, 1).expect(200);
    expect((await book([freeHold, second]).expect(422)).body.code).toBe('payment_required');

    const counts = await withOwner(async (c) => {
      const orders = await c.query(
        'select count(*)::int as n from checkout.orders where organisation_id = $1',
        [org],
      );
      const stock = await c.query(
        'select coalesce(sum(sold), 0)::int as sold from inventory.ticket_inventory where organisation_id = $1',
        [org],
      );
      return { orders: orders.rows[0].n, sold: stock.rows[0].sold };
    });
    expect(counts).toEqual({ orders: 0, sold: 0 });
  });

  it('blocks the previous api from issuing paid tickets in the database and rolls back', async () => {
    const paid = await livePaid();
    await post(
      `${base(paid)}/ticket-types`,
      ticket({ name: 'Absorbed', priceCents: 3000, absorbFees: true }),
      owner,
    ).expect(201);
    await post(
      `${base(paid)}/ticket-types`,
      ticket({ name: 'Free entry', priceCents: 0 }),
      owner,
    ).expect(201);
    const types = (await get(base(paid), owner).expect(200)).body.ticketTypes as {
      id: string;
      name: string;
    }[];
    const byName = (name: string) => types.find((t) => t.name === name)!.id;
    const client = new pg.Client({ connectionString: appDatabaseUrl() });
    await client.connect();

    // The writes of the api before S4-2, which did not check prices.
    async function previousCheckout(typeIds: string[]) {
      const orderId = randomUUID();
      try {
        await client.query('begin');
        for (const typeId of typeIds) {
          await client.query(
            `update inventory.ticket_inventory set held = greatest(0, held - 1), sold = sold + 1
              where ticket_type_id = $1`,
            [typeId],
          );
        }
        await client.query("select set_config('app.order_id', $1, true)", [orderId]);
        await client.query(
          `insert into checkout.orders
             (id, organisation_id, event_id, buyer_name, buyer_email, marketing_opt_in)
           values ($1, $2, $3, 'Alex Example', 'buyer@example.test', false)`,
          [orderId, org, paid.id],
        );
        for (const [index, typeId] of typeIds.entries()) {
          await client.query(
            `insert into ticketing.tickets (ref, organisation_id, event_id, ticket_type_id, order_id)
             values ($1, $2, $3, $4, $5)`,
            [`AAAAAAA${index}`, org, paid.id, typeId, orderId],
          );
        }
        await client.query('commit');
        return orderId;
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    }

    try {
      const role = await client.query(
        'select rolsuper, rolbypassrls, pg_has_role(current_user, $1, $2) as app from pg_roles where rolname = current_user',
        ['ot_app', 'member'],
      );
      expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, app: true });

      for (const flag of ['on', '']) {
        vi.stubEnv('FEATURE_PAID_TICKETS', flag);
        for (const ids of [
          [byName('General admission')],
          [byName('Absorbed')],
          [byName('Free entry'), byName('General admission')],
        ]) {
          await expect(previousCheckout(ids)).rejects.toMatchObject({
            code: '23514',
            constraint: 'paid_tickets_require_payment',
          });
        }
      }

      const counts = await withOwner(async (c) => {
        const result = await c.query(
          `select
             (select count(*)::int from checkout.orders where event_id = $1) as orders,
             (select count(*)::int from ticketing.tickets where event_id = $1) as tickets,
             (select coalesce(sum(sold), 0)::int from inventory.ticket_inventory where event_id = $1) as sold`,
          [paid.id],
        );
        return result.rows[0];
      });
      expect(counts).toEqual({ orders: 0, tickets: 0, sold: 0 });

      const freeOrder = await previousCheckout([byName('Free entry')]);
      const issued = await withOwner((c) =>
        c.query('select ticket_type_id from ticketing.tickets where order_id = $1', [freeOrder]),
      );
      expect(issued.rows).toEqual([{ ticket_type_id: byName('Free entry') }]);

      // A free ticket issued earlier stays valid and can still be signed after a price change.
      const freeIndex = types.findIndex((t) => t.name === 'Free entry');
      vi.stubEnv('FEATURE_PAID_TICKETS', 'on');
      await edit(
        { ...paid, ticketTypes: types as EventDraftDto['ticketTypes'] },
        { name: 'Free entry', priceCents: 2000 },
        freeIndex,
      ).expect(200);
      await expect(
        withOwner((c) =>
          c.query('update ticketing.tickets set ticket_type_id = $2 where order_id = $1', [
            freeOrder,
            byName('General admission'),
          ]),
        ),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await client.end();
    }
  });

  it('keeps the receipt price recorded at booking when the ticket price changes', async () => {
    await payouts(true);
    const live = await publish(await draft());
    const held = (await hold(live.ticketTypes[0]!.id, 2).expect(201)).body as HoldDto;
    const order = (await book([held]).expect(201)).body as CreatedOrderDto;
    expect(order.pricing).toEqual({
      currency: 'AUD',
      quantity: 2,
      ticketPriceCents: 0,
      buyerFeesCents: 0,
      buyerPaysCents: 0,
    });
    expect(mailer.sent.find((m) => m.to === order.email)?.text).toContain('Total: Free');

    await edit(live).expect(200);
    const read = await get(`/public/orders/${order.orderId}/tickets`)
      .set('authorization', `Bearer ${order.ticketKey}`)
      .expect(200);
    expect(read.body.pricing).toEqual(order.pricing);

    vi.stubEnv('FEATURE_PAID_TICKETS', '');
    const off = await get(`/public/orders/${order.orderId}/tickets`)
      .set('authorization', `Bearer ${order.ticketKey}`)
      .expect(200);
    expect(off.body).not.toHaveProperty('pricing');

    // A stored paid receipt remains visible to its buyer even with the flag off.
    await withOwner((c) =>
      c.query(
        `update checkout.orders set ticket_price_cents = 10000, buyer_fees_cents = 670,
                buyer_pays_cents = 10670, booking_fee_cents = 400, processing_fee_cents = 230,
                added_gst_cents = 40, platform_revenue_cents = 670, organiser_net_cents = 10000,
                requires_payment = true
          where id = $1`,
        [order.orderId],
      ),
    );
    const paidReceipt = await get(`/public/orders/${order.orderId}/tickets`)
      .set('authorization', `Bearer ${order.ticketKey}`)
      .expect(200);
    expect(paidReceipt.body.pricing.buyerPaysCents).toBe(10670);

    const pool = new pg.Pool({ connectionString: appDatabaseUrl() });
    try {
      await expect(
        pool.query('update checkout.orders set buyer_pays_cents = 0 where id = $1', [
          order.orderId,
        ]),
      ).rejects.toThrow(/permission denied/);
      const hidden = await pool.query(
        'select buyer_pays_cents from checkout.orders where id = $1',
        [order.orderId],
      );
      expect(hidden.rows).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it('serialises a price change with a checkout converting a hold', async () => {
    const live = await publish(await draft());
    const typeId = live.ticketTypes[0]!.id;
    const client = new pg.Client({ connectionString: superuserDatabaseUrl() });
    await client.connect();
    try {
      await client.query('begin');
      await client.query(
        'select 1 from inventory.ticket_inventory where ticket_type_id = $1 for update',
        [typeId],
      );
      await payouts(true);
      let finished = false;
      const changing = edit(live).then((response) => {
        finished = true;
        return response;
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(finished).toBe(false);
      await client.query('commit');
      expect((await changing).status).toBe(200);
    } finally {
      await client.query('rollback').catch(() => undefined);
      await client.end();
    }
  });

  it('holds paid tickets at the price shown, and never lets a free hold cover a paid ticket', async () => {
    const paid = await livePaid();
    const typeId = paid.ticketTypes[0]!.id;
    const held = (await hold(typeId, 2).expect(201)).body as HoldDto;
    await post(`/public/holds/${held.id}/renew`, { token: held.token }).expect(200);
    const saved = await withOwner((c) =>
      c.query('select accepted_price_cents from inventory.holds where id = $1', [held.id]),
    );
    expect(saved.rows[0].accepted_price_cents).toBe(5000);
    // A paid hold is no way into free checkout.
    expect((await book([held]).expect(422)).body.code).toBe('payment_required');

    const live = await publish(await draft());
    const earlier = (await hold(live.ticketTypes[0]!.id).expect(201)).body as HoldDto;
    await edit(live).expect(200);
    const renewed = await post(`/public/holds/${earlier.id}/renew`, {
      token: earlier.token,
    }).expect(422);
    expect(renewed.body.code).toBe('payment_required');
    await post(`/public/holds/${earlier.id}/release`, { token: earlier.token }).expect(200);

    // With paid tickets off, a refused paid hold leaves the free one it would replace alone.
    const free = await publish(await draft());
    const freeHold = (await hold(free.ticketTypes[0]!.id).expect(201)).body as HoldDto;
    vi.stubEnv('FEATURE_PAID_TICKETS', '');
    await post('/public/holds', {
      ticketTypeId: typeId,
      quantity: 1,
      previousHoldId: freeHold.id,
      previousToken: freeHold.token,
    }).expect(422);

    const stock = await withOwner((c) =>
      c.query(
        'select ticket_type_id, held, sold from inventory.ticket_inventory where organisation_id = $1',
        [org],
      ),
    );
    const byType = new Map(stock.rows.map((r) => [r.ticket_type_id, [r.held, r.sold]]));
    expect(byType.get(typeId)).toEqual([2, 0]);
    expect(byType.get(live.ticketTypes[0]!.id)).toEqual([0, 0]);
    expect(byType.get(free.ticketTypes[0]!.id)).toEqual([1, 0]);
  });

  it.each(['on', ''])(
    'enforces in the database that the previous api cannot issue paid tickets (flag "%s")',
    async (flag) => {
      await payouts(true);
      const live = await publish(await draft());
      const typeId = live.ticketTypes[0]!.id;
      const client = new pg.Client({ connectionString: appDatabaseUrl() });
      await client.connect();

      // The writes the previous api makes for POST /public/orders, without a price check.
      const legacyCheckout = async (held: HoldDto) => {
        const orderId = randomUUID();
        try {
          await client.query('begin');
          await client.query(
            `update inventory.holds set converted_at = now()
              where id = $1 and released_at is null and converted_at is null and expires_at > now()`,
            [held.id],
          );
          await client.query(
            `update inventory.ticket_inventory
                set held = greatest(0, held - 1), sold = sold + 1, updated_at = now()
              where ticket_type_id = $1`,
            [typeId],
          );
          await client.query("select set_config('app.order_id', $1, true)", [orderId]);
          await client.query(
            `insert into checkout.orders
               (id, organisation_id, event_id, buyer_name, buyer_email, marketing_opt_in)
             values ($1, $2, $3, 'Alex Example', 'buyer@example.test', false)`,
            [orderId, org, live.id],
          );
          await client.query(
            `insert into ticketing.tickets (ref, organisation_id, event_id, ticket_type_id, order_id)
             select * from unnest($1::text[], $2::uuid[], $3::uuid[], $4::uuid[], $5::uuid[])
             on conflict (event_id, ref) do nothing
             returning ref`,
            [[randomBytes(4).toString('hex').toUpperCase()], [org], [live.id], [typeId], [orderId]],
          );
          await client.query('commit');
          return orderId;
        } catch (error) {
          await client.query('rollback');
          throw error;
        }
      };

      try {
        const role = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
          `select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
        );
        expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });

        // Free tickets still go through the previous api.
        const freeHold = (await hold(typeId).expect(201)).body as HoldDto;
        const freeOrder = await legacyCheckout(freeHold);

        for (const absorbFees of [false, true]) {
          await edit(live, { priceCents: 0 }).expect(200);
          const earlier = (await hold(typeId).expect(201)).body as HoldDto;
          await edit(live, { priceCents: 5000, absorbFees }).expect(200);
          vi.stubEnv('FEATURE_PAID_TICKETS', flag);

          await expect(legacyCheckout(earlier)).rejects.toMatchObject({
            code: '23514',
            constraint: 'paid_tickets_require_payment',
          });

          const state = await withOwner(async (c) => {
            const h = await c.query(
              'select converted_at, released_at from inventory.holds where id = $1',
              [earlier.id],
            );
            const stock = await c.query(
              'select held, sold from inventory.ticket_inventory where ticket_type_id = $1',
              [typeId],
            );
            const orders = await c.query('select id from checkout.orders where event_id = $1', [
              live.id,
            ]);
            const tickets = await c.query(
              'select order_id from ticketing.tickets where event_id = $1',
              [live.id],
            );
            return {
              hold: h.rows[0],
              stock: stock.rows[0],
              orders: orders.rows,
              tickets: tickets.rows,
            };
          });
          expect(state).toEqual({
            hold: { converted_at: null, released_at: null },
            stock: { held: 1, sold: 1 },
            orders: [{ id: freeOrder }],
            tickets: [{ order_id: freeOrder }],
          });

          // The previous api also reserved and renewed holds without checking the price.
          await client.query('begin');
          await expect(
            client.query(
              `insert into inventory.holds
                 (ticket_type_id, organisation_id, event_id, quantity, token_hash, expires_at)
               values ($1, $2, $3, 1, $4, now() + interval '10 minutes')`,
              [typeId, org, live.id, randomBytes(32)],
            ),
          ).rejects.toMatchObject({ constraint: 'paid_tickets_require_payment' });
          await client.query('rollback');

          await client.query('begin');
          await expect(
            client.query(
              `update inventory.holds set expires_at = expires_at + interval '1 minute'
                where id = $1`,
              [earlier.id],
            ),
          ).rejects.toMatchObject({ constraint: 'paid_tickets_require_payment' });
          await client.query('rollback');

          // A ticket issued while free can still be signed after the price changes.
          await client.query('begin');
          await client.query("select set_config('app.order_id', $1, true)", [freeOrder]);
          const signed = await client.query(
            `update ticketing.tickets
                set key_id = '0123456789abcdef', signature = $2, signed_at = now()
              where order_id = $1`,
            [freeOrder, randomBytes(64)],
          );
          expect(signed.rowCount).toBe(1);
          await client.query('rollback');

          await post(`/public/holds/${earlier.id}/release`, { token: earlier.token }).expect(200);
          vi.stubEnv('FEATURE_PAID_TICKETS', 'on');
        }
      } finally {
        await client.query('rollback').catch(() => undefined);
        await client.end();
      }
    },
  );

  it('waits for a concurrent price change and then refuses the direct ticket insert', async () => {
    await payouts(true);
    const live = await publish(await draft());
    const typeId = live.ticketTypes[0]!.id;
    const orderId = randomUUID();
    await withOwner((c) =>
      c.query(
        `insert into checkout.orders (id, organisation_id, event_id, buyer_name, buyer_email)
         values ($1, $2, $3, 'Alex Example', 'buyer@example.test')`,
        [orderId, org, live.id],
      ),
    );
    const changer = new pg.Client({ connectionString: appDatabaseUrl() });
    const issuer = new pg.Client({ connectionString: appDatabaseUrl() });
    await changer.connect();
    await issuer.connect();
    try {
      await changer.query('begin');
      await changer.query("select set_config('app.organisation_id', $1, true)", [org]);
      await changer.query('update catalogue.ticket_types set price_cents = 5000 where id = $1', [
        typeId,
      ]);

      await issuer.query('begin');
      await issuer.query("select set_config('app.order_id', $1, true)", [orderId]);
      let finished = false;
      const inserting = issuer
        .query(
          `insert into ticketing.tickets (ref, organisation_id, event_id, ticket_type_id, order_id)
           values ('AAAA0001', $1, $2, $3, $4)`,
          [org, live.id, typeId, orderId],
        )
        .then(
          () => {
            finished = true;
            return null;
          },
          (error: unknown) => {
            finished = true;
            return error;
          },
        );
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(finished).toBe(false);
      await changer.query('commit');
      expect(await inserting).toMatchObject({
        code: '23514',
        constraint: 'paid_tickets_require_payment',
      });
    } finally {
      await changer.query('rollback').catch(() => undefined);
      await issuer.query('rollback').catch(() => undefined);
      await changer.end();
      await issuer.end();
    }
    const tickets = await withOwner((c) =>
      c.query('select id from ticketing.tickets where order_id = $1', [orderId]),
    );
    expect(tickets.rows).toEqual([]);
  });

  it("stops another organisation's database writes to absorb_fees and door staff previews", async () => {
    const live = await livePaid();
    const typeId = live.ticketTypes[0]!.id;
    const door = await seedUser(uniqueEmail('door'));
    await withOwner((c) =>
      c.query(
        `insert into identity.memberships (organisation_id, user_id, role)
         values ($1, $2, 'door_staff')`,
        [org, door],
      ),
    );
    const preview = await get(`${base(live)}/pricing?priceCents=5000`, door).expect(403);
    expect(JSON.stringify(preview.body)).not.toContain('organiserNetCents');

    const client = new pg.Client({ connectionString: appDatabaseUrl() });
    await client.connect();
    try {
      for (const scope of [otherOrg, '']) {
        await client.query('begin');
        await client.query("select set_config('app.organisation_id', $1, true)", [scope]);
        const changed = await client.query(
          'update catalogue.ticket_types set absorb_fees = true where id = $1',
          [typeId],
        );
        expect(changed.rowCount).toBe(0);
        await client.query('commit');
      }
      const unchanged = await withOwner((c) =>
        c.query('select absorb_fees from catalogue.ticket_types where id = $1', [typeId]),
      );
      expect(unchanged.rows).toEqual([{ absorb_fees: false }]);

      await client.query('begin');
      await client.query("select set_config('app.organisation_id', $1, true)", [org]);
      const own = await client.query(
        'update catalogue.ticket_types set absorb_fees = true where id = $1',
        [typeId],
      );
      expect(own.rowCount).toBe(1);
      await client.query('commit');
    } finally {
      await client.query('rollback').catch(() => undefined);
      await client.end();
    }
  });
});
