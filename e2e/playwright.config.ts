import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run the built web and api against a real Postgres (DATABASE_URL).
// Locally: `docker compose up -d postgres mailpit`, `pnpm build`, then `pnpm e2e`.
const webUrl = 'http://localhost:3000';
// Lets context.route and setOffline reach service workers too, so the ticket screen's offline test
// (tests/tickets.spec.ts) cuts the worker off like a phone with no signal.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS ??= '1';
const apiUrl = 'http://localhost:3001';
// Shared test-only secret (32 bytes, base64) so publish/edit in e2e invalidates Next's data cache.
const revalidateSecret = Buffer.alloc(32, 9).toString('base64');

export default defineConfig({
  testDir: './tests',
  forbidOnly: !!process.env.CI,
  retries: 0, // A flaky test is a bug: fix it, don't retry it.
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: webUrl,
    trace: 'retain-on-failure',
  },
  projects: [
    // 375 px is the narrowest width the Definition of Done requires.
    {
      name: 'mobile',
      use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 812 } },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: [
    {
      // The api's console mail is kept in .logs/api.log so specs can follow sign-in links
      // (tests/session.ts). Outside test-results/, which Playwright empties before each run.
      command: 'mkdir -p .logs && pnpm --filter @onetickets/api start 2>&1 | tee .logs/api.log',
      url: `${apiUrl}/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        // CI sets this; locally it defaults to the docker compose Postgres and the RLS-bound login
        // that ./e2e/setup-db.sh creates, so `pnpm e2e` works without exporting anything.
        DATABASE_URL:
          process.env.DATABASE_URL ??
          'postgres://onetickets_app:onetickets_app@localhost:5432/onetickets',
        PORT: '3001',
        WEB_URL: webUrl,
        REVALIDATE_SECRET: revalidateSecret,
        SESSION_COOKIE_SECURE: 'false',
        MAIL_TRANSPORT: 'console',
        TRUST_PROXY_HOPS: '0',
        // Door + wizard specs share one CI IP; production stays at 30 / 15 min.
        MAGIC_LINK_IP_CAP: '200',
        MAGIC_LINK_HOURLY_CAP: '500',
        // The api checks this flag too (attendee links, S2-4), not only the web app.
        FEATURE_ATTENDEE_TICKETS: 'true',
        // S3 door check-in + SEC-7 invites (pair with web FEATURE_DOOR_CHECK_IN).
        FEATURE_CHECK_IN: 'true',
        FEATURE_MEMBER_INVITES: 'true',
        // S4-2 fee calculator. The default (off) is covered by integration and unit tests.
        FEATURE_PAID_TICKETS: 'on',
        // A fixed test-only key: 32 bytes, base64.
        MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
        // Local Ed25519 seed for offline QR + door pack keys (ADR 0011). Must be development/test
        // or the signer refuses to load; without a key the pack stays empty and Start scanning
        // stays locked (S3-7).
        NODE_ENV: 'development',
        TICKET_SIGNING_KEY: Buffer.alloc(32, 8).toString('base64'),
      },
    },
    {
      command: 'pnpm --filter @onetickets/web start',
      url: `${webUrl}/healthz`,
      reuseExistingServer: !process.env.CI,
      // Flags are turned on at run time only. CI builds with them off, so this also proves a
      // build made with a flag off picks it up at run time instead of baking in a 404.
      env: {
        API_URL: apiUrl,
        FEATURE_EVENT_WIZARD: 'true',
        FEATURE_BOOKING: 'true',
        FEATURE_TICKETS: 'true',
        FEATURE_ATTENDEE_TICKETS: 'true',
        FEATURE_DOOR_CHECK_IN: 'true',
        FEATURE_MEMBER_INVITES: 'true',
        REVALIDATE_SECRET: revalidateSecret,
      },
    },
  ],
});
