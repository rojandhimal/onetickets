import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AuthCleanupService } from '../src/modules/identity/auth-cleanup.service.js';
import { appDatabaseUrl, seedUser, uniqueEmail, withOwner } from './db.js';

const linkTables = ['magic_links', 'attendee_links', 'oauth_states'] as const;
const sessionTables = ['sessions', 'attendee_sessions'] as const;

describe('expired authentication data cleanup (SEC-9)', () => {
  let app: INestApplication;
  let cleanup: AuthCleanupService;
  let db: pg.Pool;
  let user: string;
  const created: { table: string; hash: Buffer }[] = [];
  const rateKeys: string[] = [];

  async function insertLink(
    table: (typeof linkTables)[number],
    options: { expired?: boolean; used?: boolean } = {},
  ): Promise<Buffer> {
    const hash = randomBytes(32);
    const expires = options.expired ? '-1 minute' : '10 minutes';
    const used = options.used ? new Date() : null;
    await withOwner(async (client) => {
      if (table === 'oauth_states') {
        await client.query(
          `insert into identity.oauth_states
             (binding_hash, state, code_verifier, nonce, return_to, expires_at, used_at)
           values ($1, 'state', 'verifier', 'nonce', '/', now() + $2::interval, $3)`,
          [hash, expires, used],
        );
      } else {
        const sql =
          table === 'magic_links'
            ? `insert into identity.magic_links (token_hash, email, expires_at, used_at)
               values ($1, 'alex@example.test', now() + $2::interval, $3)`
            : `insert into identity.attendee_links (token_hash, email, expires_at, used_at)
               values ($1, 'alex@example.test', now() + $2::interval, $3)`;
        await client.query(sql, [hash, expires, used]);
      }
    });
    created.push({ table, hash });
    return hash;
  }

  async function insertSession(
    table: (typeof sessionTables)[number],
    options: { expired?: boolean; idle?: boolean; revoked?: boolean } = {},
  ): Promise<Buffer> {
    const hash = randomBytes(32);
    const expires = options.expired ? '-1 minute' : '10 days';
    const seen = options.idle ? '-7 days' : '-6 days';
    const revoked = options.revoked ? new Date() : null;
    await withOwner(async (client) => {
      if (table === 'sessions') {
        await client.query(
          `insert into identity.sessions (token_hash, user_id, expires_at, last_seen_at, revoked_at)
           values ($1, $2, now() + $3::interval, now() + $4::interval, $5)`,
          [hash, user, expires, seen, revoked],
        );
      } else {
        await client.query(
          `insert into identity.attendee_sessions
             (token_hash, email, expires_at, last_seen_at, revoked_at)
           values ($1, 'alex@example.test', now() + $2::interval, now() + $3::interval, $4)`,
          [hash, expires, seen, revoked],
        );
      }
    });
    created.push({ table, hash });
    return hash;
  }

  async function exists(table: string, hash: Buffer): Promise<boolean> {
    const column = table === 'oauth_states' ? 'binding_hash' : 'token_hash';
    return withOwner(async (client) => {
      const { rowCount } = await client.query(
        `select 1 from identity.${pg.escapeIdentifier(table)} where ${pg.escapeIdentifier(column)} = $1`,
        [hash],
      );
      return rowCount === 1;
    });
  }

  async function insertRate(age: string): Promise<string> {
    const key = `cleanup-test:${randomBytes(12).toString('hex')}`;
    rateKeys.push(key);
    await withOwner((client) =>
      client.query(
        `insert into identity.rate_limits (key, window_start, count)
         values ($1, now() + $2::interval, 3)`,
        [key, age],
      ),
    );
    return key;
  }

  async function rateExists(key: string): Promise<boolean> {
    return withOwner(async (client) => {
      const { rowCount } = await client.query('select 1 from identity.rate_limits where key = $1', [
        key,
      ]);
      return rowCount === 1;
    });
  }

  async function removeFixtures(): Promise<void> {
    await withOwner(async (client) => {
      for (const { table, hash } of created.splice(0)) {
        const column = table === 'oauth_states' ? 'binding_hash' : 'token_hash';
        await client.query(
          `delete from identity.${pg.escapeIdentifier(table)} where ${pg.escapeIdentifier(column)} = $1`,
          [hash],
        );
      }
      await client.query('delete from identity.rate_limits where key = any($1::text[])', [
        rateKeys.splice(0),
      ]);
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    cleanup = app.get(AuthCleanupService);
    db = new pg.Pool({ connectionString: appDatabaseUrl() });
    user = await seedUser(uniqueEmail('cleanup'));
  });

  beforeEach(removeFixtures);

  afterAll(async () => {
    await removeFixtures();
    await db.end();
    await app.close();
  });

  it('deletes spent and expired credentials and keeps active ones', async () => {
    const removed: [string, Buffer][] = [];
    const kept: [string, Buffer][] = [];
    for (const table of linkTables) {
      kept.push([table, await insertLink(table)]);
      removed.push([table, await insertLink(table, { used: true })]);
      removed.push([table, await insertLink(table, { expired: true })]);
    }
    for (const table of sessionTables) {
      kept.push([table, await insertSession(table)]);
      removed.push([table, await insertSession(table, { expired: true })]);
      removed.push([table, await insertSession(table, { idle: true })]);
      removed.push([table, await insertSession(table, { revoked: true })]);
    }
    const oldRate = await insertRate('-25 hours');
    const previousHourRate = await insertRate('-90 minutes');
    const recentRate = await insertRate('-23 hours');

    const result = await cleanup.run();
    expect(result.skipped).toBe(false);
    for (const [table, hash] of removed) {
      expect(await exists(table, hash), `${table} should be deleted`).toBe(false);
    }
    for (const [table, hash] of kept) {
      expect(await exists(table, hash), `${table} should remain`).toBe(true);
    }
    expect(await rateExists(oldRate)).toBe(false);
    expect(await rateExists(previousHourRate)).toBe(true);
    expect(await rateExists(recentRate)).toBe(true);

    await cleanup.run();
    for (const [table, hash] of kept) expect(await exists(table, hash)).toBe(true);
  });

  it('limits each batch and skips rows locked by another transaction', async () => {
    await cleanup.run();
    const locked = await insertLink('magic_links', { expired: true });
    const others = [
      await insertLink('magic_links', { expired: true }),
      await insertLink('magic_links', { expired: true }),
    ];
    const client = new pg.Client({ connectionString: appDatabaseUrl() });
    await client.connect();
    try {
      await client.query('begin');
      await client.query('select 1 from identity.magic_links where token_hash = $1 for update', [
        locked,
      ]);
      const { rows } = await db.query<{ cleanup_kind: string; deleted_count: number }>(
        'select * from identity.cleanup_expired_auth_data(1)',
      );
      expect(rows.find((row) => row.cleanup_kind === 'magic_links')?.deleted_count).toBe(1);
      const remaining = await Promise.all(others.map((hash) => exists('magic_links', hash)));
      expect(remaining.filter(Boolean)).toHaveLength(1);

      await cleanup.run();
      expect(await exists('magic_links', locked)).toBe(true);
      for (const hash of others) expect(await exists('magic_links', hash)).toBe(false);
      await client.query('rollback');
    } finally {
      await client.end();
    }
    await cleanup.run();
    expect(await exists('magic_links', locked)).toBe(false);
  });

  it('does nothing while another cleanup holds the lock', async () => {
    const expired = await insertLink('attendee_links', { expired: true });
    const client = new pg.Client({ connectionString: appDatabaseUrl() });
    await client.connect();
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(7340009)');
      await expect(cleanup.run()).resolves.toEqual({ deleted: {}, skipped: true });
      expect(await exists('attendee_links', expired)).toBe(true);
      await client.query('rollback');
    } finally {
      await client.end();
    }
    await cleanup.run();
    expect(await exists('attendee_links', expired)).toBe(false);
  });

  it('does not give the app role direct delete access and rejects invalid batch sizes', async () => {
    const active = await insertSession('sessions');
    for (const table of [...linkTables, ...sessionTables]) {
      const { rows } = await db.query<{ allowed: boolean }>(
        `select has_table_privilege(current_user, $1, 'DELETE') as allowed`,
        [`identity.${table}`],
      );
      expect(rows[0]!.allowed, table).toBe(false);
    }
    await expect(
      db.query('delete from identity.sessions where token_hash = $1', [active]),
    ).rejects.toMatchObject({ code: '42501' });
    for (const size of [0, 1001, null]) {
      await expect(
        db.query('select * from identity.cleanup_expired_auth_data($1)', [size]),
      ).rejects.toThrow('cleanup batch size');
    }
    const { rows } = await db.query<{
      public_execute: boolean;
      definer: boolean;
      config: string[];
    }>(
      `select exists (
                select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where a.grantee = 0 and a.privilege_type = 'EXECUTE'
              ) as public_execute,
              p.prosecdef as definer,
              p.proconfig as config
         from pg_proc p
        where p.oid = 'identity.cleanup_expired_auth_data(integer)'::regprocedure`,
    );
    expect(rows[0]).toEqual({
      public_execute: false,
      definer: true,
      config: ['search_path=identity, pg_temp'],
    });
    expect(await exists('sessions', active)).toBe(true);
  });
});
