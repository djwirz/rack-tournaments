import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ME, mockBackend, signedIn } from './support.ts';

const owner = {
  id: ME,
  display_name: 'Dan',
  hide_phone: false,
  is_director_capable: true,
  is_owner: true,
};

test('with guests off the sign-in page has no name box', async ({ page }) => {
  await mockBackend(page, { profile: null, phones: {} });
  await page.goto('/#/signin');
  await expect(page.getByText('Have a personal link')).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('with guests on, a name is enough to get in', async ({ page }) => {
  const calls = await mockBackend(page, {
    profile: null,
    phones: {},
    guestsOn: true,
    guestsAllowed: true,
  });
  await page.goto('/#/signin');
  await page.getByLabel('Your name').fill('Sam');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Continue as a guest' }).click();
  await expect(page.getByRole('heading', { name: 'Tournaments' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sam' })).toBeVisible();
  expect(calls).toEqual([{ name: 'claim_guest', body: { p_name: 'Sam' } }]);
});

test('if the guests switch was turned off meanwhile, the page says so and signs out', async ({
  page,
}) => {
  await mockBackend(page, { profile: null, phones: {}, guestsOn: true, guestsAllowed: true });
  await page.goto('/#/signin');
  await page.getByLabel('Your name').fill('Sam');
  // The owner turns guests off between the page loading and the tap.
  await page.route('**/rpc/claim_guest', (route) =>
    route.fulfill({
      status: 400,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'guests are switched off', code: 'P0001' }),
    }),
  );
  await page.getByRole('button', { name: 'Continue as a guest' }).click();
  await expect(page.getByRole('alert')).toContainText('switched off');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('the owner switches guests on and off', async ({ page }) => {
  const calls = await mockBackend(page, { profile: owner, phones: {} });
  await signedIn(page);
  await page.goto('/#/settings');
  await page.getByLabel('Anyone can join as a guest').check();
  await expect(page.getByRole('status')).toHaveText('Guests can join.');
  await page.getByLabel('Anyone can join as a guest').uncheck();
  await expect(page.getByRole('status')).toHaveText('Guests are off.');
  expect(calls.map((c) => c.name)).toEqual(['set_guest_signin', 'set_guest_signin']);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
