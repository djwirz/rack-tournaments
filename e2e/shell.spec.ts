import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ME, TID, mockBackend, signedIn, type Fixture } from './support.ts';

const player: Fixture['profile'] = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const bo = 'a0000000-0000-4000-8000-000000000002';

test('a guest sees names but no phone numbers', async ({ page }) => {
  await mockBackend(page, { profile: null, phones: { [bo]: '15555550102' } });
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  await expect(page.getByText('Bo')).toBeVisible();
  await expect(page.getByText('555')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a player sees the numbers the database allows, and no mode switch', async ({ page }) => {
  await mockBackend(page, { profile: player, phones: { [bo]: '15555550102' } });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByText('(555) 555-0102')).toBeVisible();
  await expect(page.getByText('Cy')).toBeVisible();
  await expect(page.getByText('(555) 555-0103')).toHaveCount(0); // hidden: the database returned null
  await expect(page.getByRole('group', { name: 'View as' })).toHaveCount(0);
});

test('a director-capable person gets the Player | Director switch, remembered', async ({
  page,
}) => {
  await mockBackend(page, {
    profile: { ...player, is_director_capable: true },
    phones: {},
  });
  await signedIn(page);
  await page.goto('/#/');
  const group = page.getByRole('group', { name: 'View as' });
  await expect(group.getByRole('button', { name: 'Player' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await group.getByRole('button', { name: 'Director' }).click();
  await page.reload();
  await expect(group.getByRole('button', { name: 'Director' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('tabs show the tournament rules and a draft has no bracket yet', async ({ page }) => {
  await mockBackend(page, { profile: null, phones: {} });
  await page.goto(`/#/t/${TID}/rules`);
  await expect(page.getByText('single-elimination').first()).toBeVisible();
  await expect(page.getByText('Games to win a match')).toBeVisible();
  await expect(page.getByText('breakRule')).toHaveCount(0); // shown only if set
  await page.getByRole('link', { name: 'Bracket' }).click();
  await expect(page.getByText(/appears when the director starts/)).toBeVisible();
});

test('signing in with a texted code', async ({ page }) => {
  await mockBackend(page, { profile: player, phones: {} });
  await page.goto('/#/signin');
  await page.getByLabel('US mobile number').fill('(555) 555-0101');
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Code from the text').fill('123456');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tournaments' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('settings save the name and hide-my-number choice', async ({ page }) => {
  await mockBackend(page, { profile: player, phones: {} });
  await signedIn(page);
  await page.goto('/#/settings');
  await page.getByLabel('Hide my number from other players').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
});
