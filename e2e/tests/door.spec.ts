import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { signUpOrganiser } from './session';
import { pickMarrickville } from './venue';

// S3-1 door staff pick / ready on the web app (camera/token scan is covered in unit + API tests).

const nextYear = new Date().getFullYear() + 1;
const eventDate = `${nextYear}-11-14`;

test('door pick loads for a signed-in organiser and is accessible', async ({ page }) => {
  await signUpOrganiser(page);
  await page.goto('/door');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Door check-in/i);
  await expect(page.getByText(/upcoming published events/i)).toBeVisible();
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
