import 'reflect-metadata';
import { randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { EventDraftDto } from '@onetickets/shared';
import type { NextFunction, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureTrustProxy } from '../src/http.js';
import type { AppRequest } from '../src/modules/identity/index.js';
import { Mailer, OutboxMailer } from '../src/modules/notifications/index.js';
import { seedOrganisation, seedUser, uniqueEmail, withOwner } from './db.js';

const WEB = 'http://localhost:3000';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('ask the organiser (SEC-13)', () => {
  let app: INestApplication;
  let outbox: OutboxMailer;
  let owner: string;
  let org: string;

  function as(userId: string) {
    const server = app.getHttpServer();
    const headers = {
      'x-test-user': userId,
      'x-test-mfa': 'false',
      origin: WEB,
    };
    return {
      post: (path: string, body: object = {}) => request(server).post(path).set(headers).send(body),
      patch: (path: string, body: object) => request(server).patch(path).set(headers).send(body),
    };
  }

  function contact(slug: string, body: object, headers: Record<string, string> = {}): request.Test {
    return request(app.getHttpServer())
      .post(`/public/events/${slug}/contact`)
      .set({ origin: WEB, ...headers })
      .send(body);
  }

  async function published(contactEmail = 'host@example.test'): Promise<EventDraftDto> {
    const { body: draft } = await as(owner)
      .post(`/organisations/${org}/events`, { template: 'workshop' })
      .expect(201);
    const startsAt = new Date(Date.now() + 3 * DAY);
    const { body: ready } = await as(owner)
      .patch(`/organisations/${org}/events/${draft.id}`, {
        version: draft.version,
        name: 'Ask test night',
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 2 * HOUR).toISOString(),
        venue: {
          kind: 'place',
          placeId: 'fake-marrickville-town-hall',
          name: 'Marrickville Town Hall',
          address: '303 Marrickville Rd, Marrickville NSW 2204',
          suburb: 'Marrickville',
          city: 'sydney',
          lat: -33.9112,
          lng: 151.1552,
        },
        contactEmail,
      })
      .expect(200);
    const { body: live } = await as(owner)
      .post(`/organisations/${org}/events/${ready.id}/publish`)
      .expect(200);
    return live as EventDraftDto;
  }

  beforeAll(async () => {
    vi.stubEnv('FEATURE_ASK_ORGANISER', 'true');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureTrustProxy(app as NestExpressApplication, { TRUST_PROXY_HOPS: '1' });
    app.use((req: AppRequest, _res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (userId) req.auth = { userId, mfaVerified: req.header('x-test-mfa') === 'true' };
      next();
    });
    await app.init();
    outbox = app.get(Mailer) as OutboxMailer;
    owner = await seedUser(uniqueEmail('ask-owner'));
    org = await seedOrganisation('Ask Org', [{ userId: owner, role: 'owner' }]);
  });

  beforeEach(() => {
    outbox.sent.length = 0;
    vi.stubEnv('FEATURE_ASK_ORGANISER', 'true');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it('forwards mail with Reply-To and never returns the organiser address', async () => {
    const event = await published('bookings@example.test');
    const fromEmail = uniqueEmail('guest');
    const response = await contact(event.slug!, {
      fromEmail,
      fromName: 'Alex Guest',
      message: 'Is there step-free access?',
    }).expect(202);
    expect(response.body).toEqual({ status: 'accepted' });
    expect(JSON.stringify(response.body)).not.toMatch(/bookings@example\.test/i);
    const mail = outbox.sent.find((m) => m.replyTo === fromEmail);
    expect(mail).toMatchObject({
      to: 'bookings@example.test',
      replyTo: fromEmail,
    });
    expect(mail!.text).toContain('Is there step-free access?');
    expect(mail!.text).toContain(`/e/${event.slug}`);
  });

  it('returns the same accepted body for unknown slugs and events without contact', async () => {
    const fromEmail = uniqueEmail('probe');
    const missing = await contact('no-such-event-zzz', {
      fromEmail,
      message: 'Anyone home?',
    }).expect(202);
    expect(missing.body).toEqual({ status: 'accepted' });

    const event = await published('present@example.test');
    await withOwner((c) =>
      c.query('update catalogue.events set contact_email = null where id = $1', [event.id]),
    );
    const cleared = await contact(event.slug!, {
      fromEmail: uniqueEmail('probe2'),
      message: 'Anyone home?',
    }).expect(202);
    expect(cleared.body).toEqual({ status: 'accepted' });
    expect(outbox.sent.filter((m) => m.text.includes('Anyone home?'))).toHaveLength(0);
  });

  it('rate-limits per sender email', async () => {
    const event = await published();
    const fromEmail = uniqueEmail('ask-spam');
    const ip = `198.51.100.${randomInt(1, 250)}`;
    for (let i = 0; i < 5; i++) {
      await contact(
        event.slug!,
        { fromEmail, message: `Hello ${i}` },
        { 'x-forwarded-for': ip },
      ).expect(202);
    }
    const limited = await contact(
      event.slug!,
      { fromEmail, message: 'Too many' },
      { 'x-forwarded-for': ip },
    ).expect(429);
    expect(limited.body.code).toBe('rate_limited');
  });

  it('keys per-IP limits on the address the load balancer appends', async () => {
    const event = await published();
    const realClient = `2001:db8::${randomInt(1, 0xffff).toString(16)}:${randomInt(1, 0xffff).toString(16)}`;
    const send = (i: number) =>
      contact(
        event.slug!,
        { fromEmail: uniqueEmail(`ask-spoof${i}`), message: 'Hi' },
        { 'x-forwarded-for': `198.51.100.${i % 250}, ${realClient}` },
      );
    for (let i = 0; i < 10; i++) await send(i).expect(202);
    expect((await send(10).expect(429)).body.code).toBe('rate_limited');
  });

  it('refuses when the feature flag is off', async () => {
    vi.stubEnv('FEATURE_ASK_ORGANISER', 'false');
    const event = await published();
    const response = await contact(event.slug!, {
      fromEmail: uniqueEmail('flag-off'),
      message: 'Hello',
    }).expect(404);
    expect(response.body.code).toBe('not_found');
    expect(outbox.sent).toHaveLength(0);
  });

  it('validates the body on the server', async () => {
    const event = await published();
    const bad = await contact(event.slug!, {
      fromEmail: 'not-an-email',
      message: 'Hello',
    }).expect(422);
    expect(bad.body.code).toBe('invalid_request');
  });
});
