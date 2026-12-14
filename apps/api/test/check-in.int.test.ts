import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type EventDraftDto } from '@onetickets/shared';
import type { NextFunction, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { UnitOfWork } from '../src/database/unit-of-work.js';
import type { AppRequest } from '../src/modules/identity/index.js';
import { TicketsService } from '../src/modules/ticketing/tickets.service.js';
import { seedOrganisation, seedUser, uniqueEmail } from './db.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('check-in (S3-2, INV-6)', () => {
  let app: INestApplication;
  let uow: UnitOfWork;
  let tickets: TicketsService;
  let owner: string;
  let doorStaff: string;
  let stranger: string;
  let org: string;

  function as(userId?: string) {
    const server = app.getHttpServer();
    const headers: Record<string, string> = { origin: 'http://localhost:3000' };
    if (userId) {
      headers['x-test-user'] = userId;
      headers['x-test-mfa'] = 'false';
    }
    return {
      get: (path: string) => request(server).get(path).set(headers),
      post: (path: string, body: object = {}) => request(server).post(path).set(headers).send(body),
      patch: (path: string, body: object) => request(server).patch(path).set(headers).send(body),
    };
  }

  async function publishedEvent(): Promise<EventDraftDto> {
    const { body: draft } = await as(owner)
      .post(`/organisations/${org}/events`, { template: 'workshop' })
      .expect(201);
    const startsAt = new Date(Date.now() + 3 * DAY);
    const { body: updated } = await as(owner)
      .patch(`/organisations/${org}/events/${draft.id}`, {
        version: draft.version,
        name: 'Check-in night',
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 3 * HOUR).toISOString(),
        venue: { kind: 'online', url: 'https://meet.example.test/room' },
        contactEmail: 'hello@example.test',
      })
      .expect(200);
    const { body } = await as(owner)
      .post(`/organisations/${org}/events/${updated.id}/publish`)
      .expect(200);
    return body as EventDraftDto;
  }

  async function signedTicketQr(event: EventDraftDto): Promise<string> {
    const orderId = randomUUID();
    await uow.run({ orderId }, async (tx) => {
      await tx.query(
        `insert into checkout.orders (id, organisation_id, event_id, buyer_name, buyer_email)
         values ($1, $2, $3, 'Guest Example', 'guest@example.test')`,
        [orderId, event.organisationId, event.id],
      );
      await tickets.issue(tx, {
        orderId,
        organisationId: event.organisationId,
        eventId: event.id,
        ticketTypeId: event.ticketTypes[0]!.id,
        quantity: 1,
      });
    });
    expect(await tickets.signOrder(orderId)).toBe(1);
    const [ticket] = await uow.run({ orderId }, (tx) => tickets.forOrder(tx, orderId));
    expect(ticket?.qr).toBeTruthy();
    return ticket!.qr!;
  }

  beforeAll(async () => {
    process.env.FEATURE_CHECK_IN = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: AppRequest, _res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (userId) req.auth = { userId, mfaVerified: req.header('x-test-mfa') === 'true' };
      next();
    });
    await app.init();
    uow = app.get(UnitOfWork);
    tickets = app.get(TicketsService);

    owner = await seedUser(uniqueEmail('owner'));
    doorStaff = await seedUser(uniqueEmail('door'));
    stranger = await seedUser(uniqueEmail('stranger'));
    org = await seedOrganisation('Check-in Org', [
      { userId: owner, role: 'owner' },
      { userId: doorStaff, role: 'door_staff' },
    ]);
  });

  afterAll(async () => {
    await app.close();
    delete process.env.FEATURE_CHECK_IN;
  });

  it('admits a first scan and returns already_in on the second (INV-6)', async () => {
    const event = await publishedEvent();
    const token = await signedTicketQr(event);
    const path = `/organisations/${org}/events/${event.id}/check-ins`;

    const first = await as(doorStaff).post(path, { token, doorName: 'Main door' }).expect(200);
    expect(first.body).toMatchObject({
      result: 'admit',
      holderName: 'Guest Example',
      doorName: 'Main door',
    });

    const second = await as(doorStaff).post(path, { token, doorName: 'Side gate' }).expect(200);
    expect(second.body).toMatchObject({
      result: 'already_in',
      previousDoorName: 'Main door',
      holderName: 'Guest Example',
    });
    expect(second.body.previousScannedAt).toBeTruthy();

    const { body: tally } = await as(doorStaff).get(path).expect(200);
    expect(tally).toMatchObject({ checkedIn: 1, issued: 1, conflicts: [] });
    expect(tally.lastAt).toBeTruthy();
    expect(tally.doors).toEqual([
      expect.objectContaining({
        doorName: 'Main door',
        admitted: 1,
        pendingSync: 0,
        staffEmails: expect.arrayContaining([expect.stringMatching(/@example\.test$/)]),
      }),
    ]);
  });

  it('rejects a token for a different event', async () => {
    const eventA = await publishedEvent();
    const eventB = await publishedEvent();
    const token = await signedTicketQr(eventA);

    const { body } = await as(doorStaff)
      .post(`/organisations/${org}/events/${eventB.id}/check-ins`, {
        token,
        doorName: 'Main door',
      })
      .expect(200);
    expect(body).toEqual({ result: 'invalid', reason: 'wrong_event' });
  });

  it('lists published upcoming events for door staff pick (S3-1)', async () => {
    const event = await publishedEvent();
    const { body } = await as(doorStaff).get(`/organisations/${org}/door/events`).expect(200);
    expect(body.items.map((e: { id: string }) => e.id)).toContain(event.id);
    expect(body.items[0]).toMatchObject({
      name: 'Check-in night',
      venueLabel: 'Online',
    });
    await as(stranger).get(`/organisations/${org}/door/events`).expect(404);
  });

  it('keeps anonymous and non-members out', async () => {
    const event = await publishedEvent();
    const path = `/organisations/${org}/events/${event.id}/check-ins`;
    await as().post(path, { token: 'x', doorName: 'Main door' }).expect(401);
    // Non-members look like an unknown organisation (no id probe).
    const denied = await as(stranger).post(path, { token: 'x', doorName: 'Main door' }).expect(404);
    expect(denied.body.code).toBe('not_a_member');
  });

  it('admits only one of two concurrent first scans (INV-6)', async () => {
    const event = await publishedEvent();
    const token = await signedTicketQr(event);
    const path = `/organisations/${org}/events/${event.id}/check-ins`;

    const [a, b] = await Promise.all([
      as(doorStaff).post(path, { token, doorName: 'Main door' }),
      as(owner).post(path, { token, doorName: 'Side gate' }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const results = [a.body.result, b.body.result].sort();
    expect(results).toEqual(['admit', 'already_in']);

    const { body: tally } = await as(doorStaff).get(path).expect(200);
    expect(tally.checkedIn).toBe(1);
  });
});
