import { execFileSync } from 'node:child_process';
import { expect, test } from './fixtures';
import { expectAccessible } from './a11y';
import { signUpOrganiser } from './session';

// S4-2 fee calculator and all-in pricing (QA Sprint 4 rows 2.1 to 2.4).
const origin = 'http://localhost:3000';
const headers = { origin };

test('an organiser sets a paid price and buyers see the same all-in price', async ({
  page,
  context,
}) => {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await signUpOrganiser(page);
  const me = (await (await page.request.get('/api/me')).json()) as { organisation: { id: string } };
  const orgId = me.organisation.id;
  const created = await page.request.post(`/api/organisations/${orgId}/events`, {
    headers,
    data: { template: 'workshop' },
  });
  expect(created.status()).toBe(201);
  const draft = (await created.json()) as { id: string; version: number };
  const path = `/api/organisations/${orgId}/events/${draft.id}`;
  // Melbourne keeps Sydney's paid filter empty for the browse test's empty state.
  const venue = await (await page.request.get('/api/places/fake-the-tote')).json();
  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const title = `Paid print night ${tag}`;
  const updated = await page.request.patch(path, {
    headers,
    data: {
      version: draft.version,
      name: title,
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      timeZone: 'Australia/Melbourne',
      venue,
      contactEmail: 'pricing@example.test',
    },
  });
  expect(updated.ok()).toBe(true);

  await page.goto(`/organiser/events/new/tickets?draft=${draft.id}`);
  const kinds = page.getByRole('group', { name: 'Ticket price type' });
  await kinds.getByRole('button', { name: 'Paid' }).click();
  await expect(page.getByRole('region', { name: 'Set up payouts' })).toBeVisible();

  const price = page.getByLabel('Price', { exact: true });
  await expect(price).toHaveAccessibleDescription('In Australian dollars, before fees.');
  await expect(page.getByText('A$', { exact: true })).toBeVisible();

  // Leaving without a price keeps the paid choice and points at the field.
  await page.getByRole('link', { name: 'Next: details' }).click();
  await expect(page.getByText(/Enter a price from A\$0\.01/)).toBeVisible();
  await expect(price).toBeFocused();
  await expect(kinds.getByRole('button', { name: 'Paid' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/organiser\/events\/new\/tickets/);

  await price.fill('50.00');
  const calculator = page.getByRole('region', { name: 'Fee calculator' });
  await expect(calculator).toContainText('Buyer pays (all-in, incl. GST)');
  await expect(calculator.locator('dd')).toHaveText(['A$53.35', 'A$3.35', 'A$50.00']);
  await price.press('Tab');

  const saved = async () => {
    const event = (await (await page.request.get(path)).json()) as {
      ticketTypes: { priceCents: number; absorbFees?: boolean }[];
    };
    return event.ticketTypes[0];
  };
  await expect.poll(saved).toMatchObject({ priceCents: 5000, absorbFees: false });

  const absorb = page.getByRole('checkbox', { name: "I'll absorb the fees" });
  await absorb.focus();
  await absorb.press('Space');
  await expect(absorb).toBeChecked();
  await expect(calculator.locator('dd')).toHaveText(['A$50.00', 'A$3.35', 'A$46.65']);
  await expect.poll(saved).toMatchObject({ priceCents: 5000, absorbFees: true });
  await expectAccessible(page);

  await page.reload();
  await expect(page.getByLabel('Price', { exact: true })).toHaveValue('50.00');
  await expect(absorb).toBeChecked();
  await absorb.uncheck();
  await expect(calculator.locator('dd')).toHaveText(['A$53.35', 'A$3.35', 'A$50.00']);
  await expect.poll(saved).toMatchObject({ priceCents: 5000, absorbFees: false });

  const blocked = await page.request.post(`${path}/publish`, { headers });
  expect(blocked.status()).toBe(422);

  // Stand in for Stripe's account.updated webhook on this throwaway test database.
  expect(orgId).toMatch(/^[0-9a-f-]{36}$/);
  execFileSync('psql', [
    process.env.TEST_SUPERUSER_DATABASE_URL ??
      'postgres://postgres:postgres@localhost:5432/onetickets',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `update identity.organisations set stripe_charges_enabled = true where id = '${orgId}'`,
  ]);
  const published = await page.request.post(`${path}/publish`, { headers });
  expect(published.ok()).toBe(true);
  const { slug } = (await published.json()) as { slug: string };

  await context.clearCookies();
  await page.goto('/');
  await page.getByRole('button', { name: /Near Sydney/ }).click();
  await page
    .getByRole('group', { name: 'City' })
    .getByRole('button', { name: 'Melbourne' })
    .click();
  await expect(page.getByRole('link', { name: new RegExp(title) })).toContainText(
    'From A$53.35 all-in',
  );

  await page.goto(`/e/${slug}`);
  await expect(page.getByRole('region', { name: 'Tickets' })).toContainText('A$53.35 all-in');
  await expectAccessible(page);

  await page.goto(`/e/${slug}/tickets`);
  await expect(page.getByText('A$53.35 each, all-in · up to 10 per order')).toBeVisible();
  const summary = page.getByRole('region', { name: 'Order summary' });
  await expect(summary).toContainText('A$53.35');
  await page.getByRole('button', { name: /Increase quantity/ }).click();
  await expect(summary).toContainText('A$106.70');
  await expect(page.getByRole('button', { name: 'Paid checkout opens soon' })).toBeDisabled();
  await expectAccessible(page);
});
