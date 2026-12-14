import 'reflect-metadata';
import { randomInt } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureTrustProxy } from '../src/http.js';
import { type AppRequest } from '../src/modules/identity/index.js';
import { Mailer, OutboxMailer } from '../src/modules/notifications/index.js';
import { appDatabaseUrl, seedUser, uniqueEmail, withOwner } from './db.js';
import pg from 'pg';

describe('member invites (SEC-7, FEATURE_MEMBER_INVITES)', () => {
  let app: INestApplication;
  let outbox: OutboxMailer;
  let owner: string;
  let appPool: pg.Pool;

  const clientIp = () =>
    `2001:db8::${randomInt(1, 0xffff).toString(16)}:${randomInt(1, 0xffff).toString(16)}`;

  function as(userId: string, { mfa = false } = {}) {
    const server = app.getHttpServer();
    const headers = {
      'x-test-user': userId,
      'x-test-mfa': String(mfa),
      origin: 'http://localhost:3000',
      'x-forwarded-for': clientIp(),
    };
    return {
      get: (path: string) => request(server).get(path).set(headers),
      post: (path: string, body?: object) =>
        request(server)
          .post(path)
          .set(headers)
          .send(body ?? {}),
      delete: (path: string) => request(server).delete(path).set(headers),
    };
  }

  function tokenFromMail(to: string): string {
    const mail = outbox.lastTo(to);
    expect(mail).toBeTruthy();
    expect(mail!.text).toContain('/invite#token=');
    const match = /\/invite#token=([A-Za-z0-9_-]+)/.exec(mail!.text);
    expect(match?.[1]).toBeTruthy();
    return match![1]!;
  }

  beforeAll(async () => {
    process.env.FEATURE_MEMBER_INVITES = 'true';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureTrustProxy(app as NestExpressApplication, { TRUST_PROXY_HOPS: '1' });
    app.use((req: AppRequest, _res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (userId) req.auth = { userId, mfaVerified: req.header('x-test-mfa') === 'true' };
      next();
    });
    await app.init();
    outbox = app.get(Mailer) as OutboxMailer;
    appPool = new pg.Pool({ connectionString: appDatabaseUrl() });
    owner = await seedUser(uniqueEmail('owner'));
  });

  beforeEach(() => {
    outbox.sent.length = 0;
  });

  afterAll(async () => {
    delete process.env.FEATURE_MEMBER_INVITES;
    await appPool.end();
    await app.close();
  });

  async function asAppTenant<T>(
    scope: { organisationId: string; userId?: string },
    work: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await appPool.connect();
    try {
      await client.query('begin');
      await client.query(
        "select set_config('app.organisation_id', $1, true), set_config('app.user_id', $2, true)",
        [scope.organisationId, scope.userId ?? ''],
      );
      return await work(client);
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  it('creates a pending invite on GET members, then membership only after accept', async () => {
    const { body: org } = await as(owner)
      .post('/organisations', { name: 'Invite Org' })
      .expect(201);
    const email = uniqueEmail('door');

    const created = await as(owner, { mfa: true })
      .post(`/organisations/${org.id}/members`, { email, role: 'door_staff' })
      .expect(201);
    expect(created.body).toMatchObject({
      status: 'invited',
      email,
      role: 'door_staff',
    });
    expect(created.body.userId).toBeUndefined();

    // Invite must not create a user or membership row yet.
    const beforeAccept = await withOwner(async (client) => {
      const users = await client.query('select id from identity.users where email = $1', [email]);
      const memberships = await client.query(
        `select 1 from identity.memberships m
           join identity.users u on u.id = m.user_id
          where m.organisation_id = $1 and u.email = $2`,
        [org.id, email],
      );
      return { users: users.rowCount, memberships: memberships.rowCount };
    });
    expect(beforeAccept).toEqual({ users: 0, memberships: 0 });

    const members = await as(owner).get(`/organisations/${org.id}/members`).expect(200);
    expect(members.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'active', userId: owner }),
        expect.objectContaining({
          status: 'invited',
          id: created.body.id,
          email,
          role: 'door_staff',
        }),
      ]),
    );

    const token = tokenFromMail(email);
    const preview = await request(app.getHttpServer())
      .post('/invites/preview')
      .set({ origin: 'http://localhost:3000', 'x-forwarded-for': clientIp() })
      .send({ token })
      .expect(200);
    expect(preview.body).toMatchObject({
      organisationName: 'Invite Org',
      role: 'door_staff',
      email,
      invitedByEmail: expect.stringMatching(/@example\.test$/),
    });

    const invitee = await seedUser(email);
    const accepted = await as(invitee).post('/invites/accept', { token }).expect(200);
    expect(accepted.body).toMatchObject({
      status: 'active',
      email,
      role: 'door_staff',
      userId: invitee,
    });

    const after = await as(owner).get(`/organisations/${org.id}/members`).expect(200);
    expect(after.body.filter((m: { status: string }) => m.status === 'invited')).toEqual([]);
    expect(after.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'active', email, role: 'door_staff', userId: invitee }),
      ]),
    );

    const replay = await as(invitee).post('/invites/accept', { token }).expect(410);
    expect(replay.body.code).toBe('invite_used');
  });

  it('refuses accept when a different account holds the session', async () => {
    const { body: org } = await as(owner).post('/organisations', { name: 'Mismatch' }).expect(201);
    const email = uniqueEmail('staff');
    await as(owner, { mfa: true })
      .post(`/organisations/${org.id}/members`, { email, role: 'admin' })
      .expect(201);
    const token = tokenFromMail(email);
    const stranger = await seedUser(uniqueEmail('stranger'));
    const response = await as(stranger).post('/invites/accept', { token }).expect(403);
    expect(response.body.code).toBe('invite_email_mismatch');

    const stillPending = await as(owner).get(`/organisations/${org.id}/members`).expect(200);
    expect(
      stillPending.body.filter((m: { status: string }) => m.status === 'invited'),
    ).toHaveLength(1);
  });

  it('cancels a pending invite so the link stops working', async () => {
    const { body: org } = await as(owner).post('/organisations', { name: 'Cancel' }).expect(201);
    const email = uniqueEmail('cancel');
    const { body: invite } = await as(owner, { mfa: true })
      .post(`/organisations/${org.id}/members`, { email, role: 'door_staff' })
      .expect(201);
    const token = tokenFromMail(email);

    await as(owner).delete(`/organisations/${org.id}/invites/${invite.id}`).expect(204);
    const members = await as(owner).get(`/organisations/${org.id}/members`).expect(200);
    expect(members.body.filter((m: { status: string }) => m.status === 'invited')).toEqual([]);

    const preview = await request(app.getHttpServer())
      .post('/invites/preview')
      .set({ origin: 'http://localhost:3000', 'x-forwarded-for': clientIp() })
      .send({ token })
      .expect(410);
    expect(preview.body.code).toBe('invite_cancelled');
  });

  it('hides and refuses other organisations invites as ot_app under FORCE RLS', async () => {
    const { body: orgA } = await as(owner).post('/organisations', { name: 'Org A' }).expect(201);
    const email = uniqueEmail('rls');
    const { body: invite } = await as(owner, { mfa: true })
      .post(`/organisations/${orgA.id}/members`, { email, role: 'door_staff' })
      .expect(201);

    const otherOwner = await seedUser(uniqueEmail('other-owner'));
    const { body: orgB } = await as(otherOwner)
      .post('/organisations', { name: 'Org B' })
      .expect(201);

    await as(otherOwner).get(`/organisations/${orgA.id}/members`).expect(404);

    const asOrgA = await asAppTenant({ organisationId: orgA.id, userId: owner }, async (client) => {
      const { rows } = await client.query('select id from identity.member_invites where id = $1', [
        invite.id,
      ]);
      return rows;
    });
    expect(asOrgA).toEqual([{ id: invite.id }]);

    const asOrgB = await asAppTenant(
      { organisationId: orgB.id, userId: otherOwner },
      async (client) => {
        const selected = await client.query(
          'select id from identity.member_invites where id = $1',
          [invite.id],
        );
        const updated = await client.query(
          `update identity.member_invites set cancelled_at = now()
            where id = $1 returning id`,
          [invite.id],
        );
        return { selected: selected.rows, updated: updated.rows };
      },
    );
    expect(asOrgB).toEqual({ selected: [], updated: [] });

    // Soft-cancel through the wrong org's API path still 404s; row stays live for org A.
    await as(otherOwner).delete(`/organisations/${orgB.id}/invites/${invite.id}`).expect(404);
    const stillLive = await asAppTenant(
      { organisationId: orgA.id, userId: owner },
      async (client) => {
        const { rows } = await client.query(
          `select id from identity.member_invites
          where id = $1 and cancelled_at is null and accepted_at is null`,
          [invite.id],
        );
        return rows;
      },
    );
    expect(stillLive).toEqual([{ id: invite.id }]);
  });

  it('rate-limits invite emails per address', async () => {
    const { body: org } = await as(owner).post('/organisations', { name: 'Rate' }).expect(201);
    const email = uniqueEmail('spam');
    // Same client IP so per-email is what trips first (max 5 / 15 minutes).
    const headers = {
      'x-test-user': owner,
      'x-test-mfa': 'true',
      origin: 'http://localhost:3000',
      'x-forwarded-for': clientIp(),
    };
    const server = app.getHttpServer();
    for (let i = 0; i < 5; i++) {
      await request(server)
        .post(`/organisations/${org.id}/members`)
        .set(headers)
        .send({ email, role: 'door_staff' })
        .expect(201);
    }
    const limited = await request(server)
      .post(`/organisations/${org.id}/members`)
      .set(headers)
      .send({ email, role: 'door_staff' })
      .expect(429);
    expect(limited.body.code).toBe('rate_limited');
  });

  it('still requires MFA to invite owner or finance', async () => {
    const { body: org } = await as(owner).post('/organisations', { name: 'MFA' }).expect(201);
    const noMfa = await as(owner)
      .post(`/organisations/${org.id}/members`, {
        email: uniqueEmail('finance'),
        role: 'finance',
      })
      .expect(403);
    expect(noMfa.body.code).toBe('mfa_required');
  });
});
