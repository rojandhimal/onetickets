#!/usr/bin/env node
/**
 * Local-only helper: create an owner org and add admin / finance / door_staff members so you can
 * check each persona from /signin via Mailpit. See docs/web/navigation.md.
 *
 * Usage (api + Mailpit must be running):
 *   node scripts/seed-dev-roles.mjs
 *
 * Env:
 *   WEB_URL          default http://localhost:3000  (browser origin; cookie stays first-party)
 *   MAILPIT_URL      default http://127.0.0.1:8025
 *   SEED_ORG_NAME    default "Dev Venue"
 */
import { setTimeout as delay } from 'node:timers/promises';

const WEB = (process.env.WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const MAILPIT = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/$/, '');
const ORG_NAME = process.env.SEED_ORG_NAME ?? 'Dev Venue';

const PERSONAS = [
  { email: 'owner@example.test', role: 'owner' },
  { email: 'admin@example.test', role: 'admin' },
  { email: 'finance@example.test', role: 'finance' },
  { email: 'door@example.test', role: 'door_staff' },
];

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function storeCookies(jar, response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  for (const line of raw) {
    const [pair] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

async function api(jar, path, { method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const cookie = cookieHeader(jar);
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${WEB}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  storeCookies(jar, res);
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  return { res, json };
}

async function waitForMagicLink(email, { afterMs = 0 } = {}) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    if (!search.ok) throw new Error(`Mailpit search failed: ${search.status}`);
    const found = await search.json();
    const messages = found.messages ?? [];
    for (const summary of messages) {
      const created = Date.parse(summary.Created ?? summary.Date ?? 0);
      if (afterMs && created && created < afterMs - 1000) continue;
      const full = await (await fetch(`${MAILPIT}/api/v1/message/${summary.ID}`)).json();
      const text = full.Text ?? '';
      const html = full.HTML ?? '';
      const match =
        text.match(/https?:\/\/\S*\/auth\/verify#token=([A-Za-z0-9._~-]+)/) ??
        html.match(/\/auth\/verify#token=([A-Za-z0-9._~-]+)/);
      if (match) return match[1];
    }
    await delay(400);
  }
  throw new Error(`No magic link in Mailpit for ${email} within 20s`);
}

async function signIn(email) {
  const jar = new Map();
  const sentAt = Date.now();
  const link = await api(jar, '/api/auth/magic-link', {
    method: 'POST',
    body: { email },
  });
  if (!link.res.ok) {
    throw new Error(`magic-link for ${email}: ${link.res.status} ${JSON.stringify(link.json)}`);
  }
  const token = await waitForMagicLink(email, { afterMs: sentAt });
  const verify = await api(jar, '/api/auth/magic-link/verify', {
    method: 'POST',
    body: { token },
  });
  if (!verify.res.ok) {
    throw new Error(`verify for ${email}: ${verify.res.status} ${JSON.stringify(verify.json)}`);
  }
  return jar;
}

async function main() {
  console.log(`Seeding roles via ${WEB} (Mailpit ${MAILPIT})\n`);

  const ownerJar = await signIn(PERSONAS[0].email);
  const me = await api(ownerJar, '/api/me');
  if (!me.res.ok) throw new Error(`GET /me failed: ${me.res.status}`);

  let organisation = me.json.organisation;
  if (!organisation) {
    const created = await api(ownerJar, '/api/organisations', {
      method: 'POST',
      body: { name: ORG_NAME },
    });
    if (!created.res.ok && created.res.status !== 201) {
      throw new Error(`create org: ${created.res.status} ${JSON.stringify(created.json)}`);
    }
    organisation = created.json;
    console.log(`Created organisation "${organisation.name}" (${organisation.id})`);
  } else {
    console.log(
      `Using organisation "${organisation.name}" (${organisation.id}) as ${organisation.role}`,
    );
  }

  for (const persona of PERSONAS.slice(1)) {
    const add = await api(ownerJar, `/api/organisations/${organisation.id}/members`, {
      method: 'POST',
      body: { email: persona.email, role: persona.role },
    });
    if (add.res.status === 201) {
      console.log(`Added ${persona.email} as ${persona.role}`);
    } else if (add.res.status === 409 || add.json?.code === 'already_a_member') {
      console.log(`Already a member: ${persona.email} (${persona.role})`);
    } else {
      throw new Error(`add ${persona.email}: ${add.res.status} ${JSON.stringify(add.json)}`);
    }
  }

  console.log(`
Next steps:
  1. Open ${WEB}/signin
  2. Enter one of: ${PERSONAS.map((p) => p.email).join(', ')}
  3. Open Mailpit ${MAILPIT} and use the sign-in link
  4. Sign out before switching persona
  5. Role map: see docs/web/navigation.md

Door staff still land on /organiser until S3-1. Scanner stub: pnpm --filter @onetickets/scanner dev → :3002
`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
