import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ME, TID, mockBackend, signedIn, type Fixture } from './support.ts';

// ADR 0013, on the narrowest phone we design for.
test.use({ viewport: { width: 375, height: 812 } });

const owner: Fixture['profile'] = {
  id: ME,
  display_name: 'Dan',
  hide_phone: false,
  is_director_capable: true,
  is_owner: true,
};
const director: Fixture['profile'] = { ...owner, display_name: 'Ann', is_owner: false };

async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

test('the owner sees how many old guest accounts there are, and removes them after a confirm', async ({
  page,
}) => {
  const calls = await mockBackend(page, { profile: owner, phones: {}, abandoned: 3 });
  await signedIn(page);
  await page.goto('/#/settings');
  const section = page.getByRole('region', { name: 'Old guest accounts' });
  await expect(section).toContainText('3 guest accounts have been unused for 30 days');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await section.getByRole('button', { name: 'Remove old guest accounts' }).click();
  await expect(section).toContainText('This cannot be undone');
  expect(calls.map((c) => c.name)).not.toContain('remove_abandoned_guests');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Cancel backs out without removing anything.
  await section.getByRole('button', { name: 'Cancel' }).click();
  await expect(section.getByRole('button', { name: 'Remove old guest accounts' })).toBeVisible();
  expect(calls.map((c) => c.name)).not.toContain('remove_abandoned_guests');

  await section.getByRole('button', { name: 'Remove old guest accounts' }).click();
  await section.getByRole('button', { name: 'Yes, remove' }).click();
  await expect(page.getByRole('status')).toHaveText('Removed 3 old guest account(s).');
  await expect(section).toContainText('No guest accounts have been unused');
  expect(calls.filter((c) => c.name === 'remove_abandoned_guests')).toEqual([
    { name: 'remove_abandoned_guests', body: { p_days: 30 } },
  ]);
});

test('a player sees no clean-up section', async ({ page }) => {
  await mockBackend(page, { profile: { ...owner, is_owner: false }, phones: {} });
  await signedIn(page);
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Sign back in' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Old guest accounts' })).toHaveCount(0);
});

test('a director turns guests on and off for one tournament', async ({ page }) => {
  const calls = await mockBackend(page, { profile: director, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  const box = page.getByLabel('Guests can join this tournament');
  await expect(box).not.toBeChecked();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await box.check();
  await expect(page.getByRole('status')).toHaveText('Guests can join this tournament.');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(page.getByRole('status')).toHaveText('Guests can no longer join.');
  expect(calls).toEqual([
    { name: 'set_guests_allowed', body: { p_tournament: TID, p_on: true } },
    { name: 'set_guests_allowed', body: { p_tournament: TID, p_on: false } },
  ]);
});

test('the typed-name box needs the owner switch and a tournament that takes guests', async ({
  page,
}) => {
  await mockBackend(page, { profile: null, phones: {}, guestsOn: true, guestsAllowed: false });
  await page.goto('/#/signin');
  await expect(page.getByText('Have a personal link')).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('with a tournament open to guests the name box is there at 375 px', async ({ page }) => {
  await mockBackend(page, { profile: null, phones: {}, guestsOn: true, guestsAllowed: true });
  await page.goto('/#/signin');
  await expect(page.getByLabel('Your name')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
