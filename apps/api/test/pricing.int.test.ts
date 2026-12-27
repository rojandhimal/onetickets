import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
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
    const paid = await livePaid();
    const paidHold = (await hold(paid.ticketTypes[0]!.id, 2).expect(201)).body as HoldDto;
    const refused = await book([paidHold]).expect(422);
    expect(refused.body.code).toBe('payment_required');

    const live = await publish(await draft());
    const earlier = (await hold(live.ticketTypes[0]!.id).expect(201)).body as HoldDto;
    await edit(live, { absorbFees: true }).expect(200);
    expect((await book([earlier]).expect(422)).body.code).toBe('payment_required');

    // A free first hold does not hide a paid second one.
    const free = await publish(await draft());
    await post(`${base(free)}/ticket-types`, ticket({ name: 'Paid entry' }), owner).expect(201);
    const types = (await get(base(free), owner).expect(200)).body.ticketTypes as {
      id: string;
    }[];
    const freeHold = (await hold(types[0]!.id).expect(201)).body as HoldDto;
    const second = (await hold(types[1]!.id).expect(201)).body as HoldDto;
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
                buyer_pays_cents = 10670 where id = $1`,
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
});
