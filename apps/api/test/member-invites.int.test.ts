import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { type AppRequest } from '../src/modules/identity/index.js';
import { Mailer, OutboxMailer } from '../src/modules/notifications/index.js';
import { seedUser, uniqueEmail, withOwner } from './db.js';

describe('member invites (SEC-7, FEATURE_MEMBER_INVITES)', () => {
  let app: INestApplication;
  let outbox: OutboxMailer;
  let owner: string;
  let ownerEmail: string;

  function as(userId: string, { mfa = false } = {}) {
    const server = app.getHttpServer();
    const headers = {
      'x-test-user': userId,
      'x-test-mfa': String(mfa),
      origin: 'http://localhost:3000',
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
    const match = /#token=([A-Za-z0-9_-]+)/.exec(mail!.text);
    expect(match?.[1]).toBeTruthy();
    return match![1]!;
  }

  beforeAll(async () => {
    process.env.FEATURE_MEMBER_INVITES = 'true';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: AppRequest, _res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (userId) req.auth = { userId, mfaVerified: req.header('x-test-mfa') === 'true' };
      next();
    });
    await app.init();
    outbox = app.get(Mailer) as OutboxMailer;
    ownerEmail = uniqueEmail('owner');
    owner = await seedUser(ownerEmail);
  });

  beforeEach(() => {
    outbox.sent.length = 0;
  });

  afterAll(async () => {
    delete process.env.FEATURE_MEMBER_INVITES;
    await app.close();
  });

  it('creates a pending invite, emails a link, and lists it until accepted', async () => {
    const { body: org } = await as(owner)
      .post('/organisations', { name: 'Invite Org' })
      .expect(201);
    const email = uniqueEmail('door');

    const created = await as(owner, { mfa: true })
      .post(`/organisations/${org.id}/members`, { email, role: 'door_staff' })
      .expect(201);
    expect(created.body).toMatchObject({ email, role: 'door_staff' });
    expect(created.body.userId).toBeUndefined();
    expect(created.body.id).toBeTruthy();

    const members = await as(owner).get(`/organisations/${org.id}/members`).expect(200);
    expect(members.body.map((m: { email: string }) => m.email)).not.toContain(email);

    const invites = await as(owner).get(`/organisations/${org.id}/invites`).expect(200);
    expect(invites.body).toEqual([
      expect.objectContaining({ id: created.body.id, email, role: 'door_staff' }),
    ]);

    const token = tokenFromMail(email);
    const preview = await request(app.getHttpServer())
      .post('/invites/preview')
      .set({ origin: 'http://localhost:3000' })
      .send({ token })
      .expect(200);
    expect(preview.body).toMatchObject({
      organisationName: 'Invite Org',
      role: 'door_staff',
      email,
    });

    const invitee = await seedUser(email);
    const accepted = await as(invitee).post('/invites/accept', { token }).expect(200);
    expect(accepted.body).toMatchObject({ email, role: 'door_staff', userId: invitee });

    expect((await as(owner).get(`/organisations/${org.id}/invites`)).body).toEqual([]);
    expect(
      (await as(owner).get(`/organisations/${org.id}/members`)).body.map(
        (m: { email: string; role: string }) => [m.email, m.role],
      ),
    ).toEqual(expect.arrayContaining([[email, 'door_staff']]));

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

    const stillPending = await as(owner).get(`/organisations/${org.id}/invites`).expect(200);
    expect(stillPending.body).toHaveLength(1);
  });

  it('cancels a pending invite so the link stops working', async () => {
    const { body: org } = await as(owner).post('/organisations', { name: 'Cancel' }).expect(201);
    const email = uniqueEmail('cancel');
    const { body: invite } = await as(owner, { mfa: true })
      .post(`/organisations/${org.id}/members`, { email, role: 'door_staff' })
      .expect(201);
    const token = tokenFromMail(email);

    await as(owner).delete(`/organisations/${org.id}/invites/${invite.id}`).expect(204);
    expect((await as(owner).get(`/organisations/${org.id}/invites`)).body).toEqual([]);

    const preview = await request(app.getHttpServer())
      .post('/invites/preview')
      .set({ origin: 'http://localhost:3000' })
      .send({ token })
      .expect(410);
    expect(preview.body.code).toBe('invite_cancelled');
  });

  it('keeps invites inside the organisation under RLS', async () => {
    const { body: orgA } = await as(owner).post('/organisations', { name: 'Org A' }).expect(201);
    const email = uniqueEmail('rls');
    const { body: invite } = await as(owner, { mfa: true })
      .post(`/organisations/${orgA.id}/members`, { email, role: 'door_staff' })
      .expect(201);

    const otherOwner = await seedUser(uniqueEmail('other-owner'));
    const { body: orgB } = await as(otherOwner)
      .post('/organisations', { name: 'Org B' })
      .expect(201);

    await as(otherOwner).get(`/organisations/${orgA.id}/invites`).expect(404);
    await as(otherOwner).delete(`/organisations/${orgB.id}/invites/${invite.id}`).expect(404);

    const visible = await withOwner(async (client) => {
      await client.query(
        "select set_config('app.organisation_id', $1, false), set_config('app.user_id', $2, false)",
        [orgB.id, otherOwner],
      );
      // Superuser bypasses RLS; prove the row exists, then check ot_app via the API above.
      const { rows } = await client.query('select id from identity.member_invites where id = $1', [
        invite.id,
      ]);
      return rows;
    });
    expect(visible).toHaveLength(1);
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
