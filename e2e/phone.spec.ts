import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockBackend } from './support.ts';

// Runs against the build with VITE_PHONE_LOGIN=on (see playwright.config.ts).
const player = {
  id: 'a0000000-0000-4000-8000-000000000001',
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};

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

test('the phone form also links to the guide, and stays accessible at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockBackend(page, { profile: null, phones: {} });
  await page.goto('/#/signin');
  await expect(page.getByLabel('US mobile number')).toBeVisible();
  const link = page.getByRole('link', { name: /What is this\?/ });
  await expect(link).toHaveAttribute('href', 'https://djwirz.github.io/rack-clock/guide/');
  await expect(link).toHaveAttribute('rel', /noopener/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
