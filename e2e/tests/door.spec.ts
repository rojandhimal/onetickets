import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { inviteTokenFromMail, signInLink, signUpOrganiser } from './session';
import { pickMarrickville } from './venue';

// S3-1 door staff pick / ready on the web app (camera/token scan is covered in unit + API tests).

const nextYear = new Date().getFullYear() + 1;
const eventDate = `${nextYear}-11-14`;

test('door pick loads for a signed-in organiser and is accessible', async ({ page }) => {
  await signUpOrganiser(page);
  await page.goto('/door');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Door check-in/i);
  await expect(page.getByRole('heading', { name: /Pick tonight/ })).toBeVisible();
  await expect(page.getByText(/No upcoming published events yet/)).toBeVisible();
  await expectAccessible(page);
});

async function doorData(page: Page) {
  return page.evaluate(async () => {
    return new Promise<{ packs: { eventId: string; endsAt?: string }[]; queue: unknown[] }>(
      (resolve, reject) => {
        const open = indexedDB.open('onetickets-door');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['packs', 'queue'], 'readonly');
          const packs = tx.objectStore('packs').getAll();
          const queue = tx.objectStore('queue').getAll();
          tx.oncomplete = () => {
            db.close();
            resolve({ packs: packs.result, queue: queue.result });
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      },
    );
  });
}

async function addQueuedScan(page: Page) {
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('onetickets-door');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(['packs', 'queue'], 'readwrite');
        const packs = tx.objectStore('packs').getAll();
        packs.onsuccess = () => {
          const pack = packs.result[0];
          tx.objectStore('queue').put({
            id: 'e2e-queued-scan',
            organisationId: pack.organisationId,
            eventId: pack.eventId,
            userId: pack.userId,
            clearing: pack.clearing,
            doorName: 'Main door',
            clientCheckInId: '66666666-6666-4666-8666-666666666666',
            queuedAt: new Date().toISOString(),
            kind: 'name_search',
            ticketId: '22222222-2222-4222-8222-222222222222',
            endsAt: pack.endsAt,
            clockOffsetMs: pack.clockOffsetMs ?? 0,
          });
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  });
}

test('owner publishes then picks event and door through ready', async ({ page, context }) => {
  const { email } = await signUpOrganiser(page, 'Door E2E Club');

  await page.getByRole('link', { name: /Workshop/ }).click();
  await page.waitForURL(/\/organiser\/events\/new\/basics\?draft=/);
  await page.getByLabel('Event name').fill('Door night at the shed');
  await page.getByLabel('Date').fill(eventDate);
  await page.getByLabel('Starts').fill('19:00');
  await page.getByLabel('Ends').fill('22:00');
  await pickMarrickville(page);
  await page.getByRole('link', { name: 'Next: tickets' }).click();
  await page.getByRole('link', { name: 'Next: details' }).click();
  await page.getByRole('link', { name: 'Next: review' }).click();
  await page.getByRole('button', { name: 'Publish event' }).click();
  await expect(page.getByRole('heading', { name: 'Your event is live' })).toBeVisible();

  await page.goto('/door');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Door check-in/i);
  await page.getByRole('radio', { name: /Door night at the shed/i }).check();
  await page.getByRole('button', { name: 'Main door', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Ready to scan/i);
  await expect(page.getByText(/Door: Main door/)).toBeVisible();
  // S3-7: Start scanning only after the signing key is in the pack checklist.
  await expect(page.locator('li[data-done="true"]', { hasText: 'Signing key' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Start scanning/i })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: /Start scanning/i }).click();
  await expect(page).toHaveURL(/\/door\/scan/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Door scanner/i);
  await expect(page.getByText(/checked in/i)).toBeVisible();
  await expectAccessible(page);

  // SEC-27: the downloaded pack and queued scans are deleted when the event ends, even offline.
  const stored = await doorData(page);
  expect(stored.packs).toHaveLength(1);
  const endsAt = stored.packs[0]!.endsAt;
  expect(endsAt).toBeTruthy();
  await addQueuedScan(page);
  expect((await doorData(page)).queue).toHaveLength(1);

  await context.setOffline(true);
  await page.clock.setFixedTime(new Date(Date.parse(endsAt!) + 1000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('heading', { level: 1, name: 'This event has ended' })).toBeVisible();
  await expect.poll(() => doorData(page)).toEqual({ packs: [], queue: [] });
  const missing = page.getByText(/1 check-in hadn't synced and was deleted from this phone/);
  await expect(missing).toBeVisible();
  await expect(missing).toContainText("Reconnecting won't upload it.");
  await expect(
    page.getByText('Connect to Wi‑Fi or mobile data to choose another event.'),
  ).toBeVisible();
  await expect(
    page.getByText('This event has ended. Its offline data has been removed from this phone.'),
  ).toBeVisible();
  await expectAccessible(page);
  await context.setOffline(false);

  // The count-only notice remains on the next door screen until dismissed.
  await page.goto('/door');
  await expect(missing).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(missing).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Door check-in/i);
  await expect(missing).toHaveCount(0);

  // SEC-31: an ended session deletes the data and leaves a count for the same user.
  await page.clock.setFixedTime(new Date());
  await page.getByRole('radio', { name: /Door night at the shed/i }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('link', { name: /Start scanning/i }).click();
  await expect(page.getByText(/of \d+ checked in/i)).toBeVisible();
  await addQueuedScan(page);
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    page.getByRole('heading', { level: 1, name: "You've been signed out" }),
  ).toBeVisible();
  await expect.poll(() => doorData(page)).toEqual({ packs: [], queue: [] });
  await expect(missing).toContainText("Signing in again won't bring it back.");
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Sign in again' }).click();
  await page.waitForURL(/\/signin/);
  await expect(missing).toBeVisible();
  await expectAccessible(page);

  const usedLink = signInLink(email);
  await page.getByLabel(/email/i).fill(email);
  await page.getByRole('button', { name: /email me/i }).click();
  await expect
    .poll(() => signInLink(email), { message: 'second sign-in link in the api log' })
    .not.toBe(usedLink);
  await page.goto(signInLink(email)!);
  await page.waitForURL(/\/organiser$/);
  await expect(missing).toContainText('because your session ended');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(missing).toHaveCount(0);
});

test('invite page without a token explains and stays accessible', async ({ page }) => {
  await page.goto('/invite');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectAccessible(page);
});

test('owner invite accept lands door staff on /door', async ({ page, context }) => {
  const { email: ownerEmail } = await signUpOrganiser(page, 'Invite Door Club');

  await page.getByRole('link', { name: /Workshop/ }).click();
  await page.waitForURL(/\/organiser\/events\/new\/basics\?draft=/);
  const eventId = new URL(page.url()).searchParams.get('draft');
  expect(eventId).toBeTruthy();
  await page.getByLabel('Event name').fill('Invite night');
  await page.getByLabel('Date').fill(eventDate);
  await page.getByLabel('Starts').fill('19:00');
  await page.getByLabel('Ends').fill('22:00');
  await pickMarrickville(page);
  await page.getByRole('link', { name: 'Next: tickets' }).click();
  await page.getByRole('link', { name: 'Next: details' }).click();
  await page.getByRole('link', { name: 'Next: review' }).click();
  await page.getByRole('button', { name: 'Publish event' }).click();
  await expect(page.getByRole('heading', { name: 'Your event is live' })).toBeVisible();

  await page.goto(`/organiser/events/${eventId}/check-in`);
  await expect(page.getByRole('heading', { name: 'Check-in' })).toBeVisible();
  await expect(page.getByText('Invite night')).toBeVisible();

  const doorEmail = `door-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  await page.getByLabel('Email').fill(doorEmail);
  await page.getByRole('button', { name: /send invite/i }).click();
  await expect(page.getByText(new RegExp(`Invite sent to ${doorEmail}`, 'i'))).toBeVisible();
  await expect
    .poll(() => inviteTokenFromMail(doorEmail), { message: 'invite token in the api log' })
    .not.toBeNull();
  const token = inviteTokenFromMail(doorEmail)!;

  const doorPage = await context.newPage();
  await doorPage.goto(`/invite#token=${token}`);
  await expect(doorPage.getByRole('heading', { level: 1 })).toContainText(/invited/i);
  await expect(doorPage.getByText(`${ownerEmail} invited you`)).toBeVisible();
  await expectAccessible(doorPage);

  await doorPage.getByRole('button', { name: /email me a sign-in link/i }).click();
  await expect(doorPage.getByRole('status')).toContainText(/check your email/i);
  await expect
    .poll(() => signInLink(doorEmail), { message: 'door staff sign-in link in the api log' })
    .not.toBeNull();
  await doorPage.goto(signInLink(doorEmail)!);
  await doorPage.waitForURL(/\/door/);
  await expect(doorPage.getByRole('heading', { level: 1 })).toHaveText(/Door check-in/i);
  await expectAccessible(doorPage);
});

test('organiser conflict card Mark as checked dismisses the row', async ({ page }) => {
  await signUpOrganiser(page, 'Conflict Card Club');

  await page.getByRole('link', { name: /Workshop/ }).click();
  await page.waitForURL(/\/organiser\/events\/new\/basics\?draft=/);
  const eventId = new URL(page.url()).searchParams.get('draft');
  expect(eventId).toBeTruthy();
  await page.getByLabel('Event name').fill('Conflict night');
  await page.getByLabel('Date').fill(eventDate);
  await page.getByLabel('Starts').fill('19:00');
  await page.getByLabel('Ends').fill('22:00');
  await pickMarrickville(page);
  await page.getByRole('link', { name: 'Next: tickets' }).click();
  await page.getByRole('link', { name: 'Next: details' }).click();
  await page.getByRole('link', { name: 'Next: review' }).click();
  await page.getByRole('button', { name: 'Publish event' }).click();
  await expect(page.getByRole('heading', { name: 'Your event is live' })).toBeVisible();

  const ticketId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await page.route(`**/organisations/*/events/${eventId}/check-ins`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        checkedIn: 1,
        issued: 10,
        lastAt: '2026-12-14T09:00:00.000Z',
        doors: [
          {
            doorName: 'Main door',
            admitted: 1,
            lastAt: '2026-12-14T09:00:00.000Z',
            staffEmails: ['door@example.test'],
            presence: 'idle',
            pendingSync: 0,
          },
        ],
        conflicts: [
          {
            ticketId,
            ticketRef: 'AB12',
            holderName: 'Ada Example',
            doors: [
              { doorName: 'Main door', scannedAt: '2026-12-14T08:50:00.000Z' },
              { doorName: 'Side gate', scannedAt: '2026-12-14T08:55:00.000Z' },
            ],
          },
        ],
      }),
    });
  });

  await page.goto(`/organiser/events/${eventId}/check-in`);
  await expect(page.getByRole('heading', { name: 'Check-in' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /1 ticket let in twice/i })).toBeVisible();
  await expect(page.getByText('Ada Example')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Mark as checked' }).click();
  await expect(page.getByRole('heading', { name: /let in twice/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark as checked' })).toHaveCount(0);
  await expectAccessible(page);
});
