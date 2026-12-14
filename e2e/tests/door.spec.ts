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

test('owner publishes then picks event and door through ready', async ({ page }) => {
  await signUpOrganiser(page, 'Door E2E Club');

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
