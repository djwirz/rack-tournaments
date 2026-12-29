import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { toCode } from '../src/core/playnow.ts';
import { ME, TID, entryId, mockBackend, people, signedIn, type Fixture } from './support.ts';

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const running = (): Fixture => ({
  profile: base,
  phones: {},
  status: 'running',
  entered: people.slice(0, 4).map((p) => p.id),
  directors: [],
});
const match = `/#/t/${TID}/match/R1M1`;
// Ann is entry 1 and Di is entry 4; the race is to 3.
const rack = (n: number, winner: number) => ({
  id: `d0000000-0000-4000-8000-0000000000${String(10 + n)}`,
  rack: n,
  winner: entryId(winner),
});
const code = (racks: ReturnType<typeof rack>[], key = 'R1M1') =>
  toCode({ v: 1, match: key, racks });

test('a result from the clock is sent once and waits for the other player', async ({ page }) => {
  const calls = await mockBackend(page, running());
  await signedIn(page);
  await page.goto(match);
  await expect(page.getByRole('heading', { name: 'Ann vs Di' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open this match in the clock' })).toHaveCount(0);
  const box = page.getByLabel('Result from the clock');
  await box.fill(code([rack(1, 1), rack(2, 4), rack(3, 1), rack(4, 1)]));
  await page.getByRole('button', { name: 'Send result' }).click();
  await expect(page.getByText('Result sent from the clock.')).toBeVisible();
  await expect(
    page.getByText('Result sent. Waiting for the other player to confirm.'),
  ).toBeVisible();
  expect(calls.filter((c) => c.name === 'report_series')).toHaveLength(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a return link fills the box, and a part-played series can be sent twice', async ({
  page,
}) => {
  const calls = await mockBackend(page, running());
  await signedIn(page);
  const c = code([rack(1, 1), rack(2, 4)]);
  await page.goto(`${match}/r/${c}`);
  await expect(page.getByLabel('Result from the clock')).toHaveValue(c);
  await page.getByRole('button', { name: 'Send result' }).click();
  await expect(page.getByText('Result sent from the clock.')).toBeVisible();
  await page.getByLabel('Result from the clock').fill(code([rack(1, 1), rack(2, 4)]));
  await page.getByRole('button', { name: 'Send result' }).click();
  await expect(page.getByText('Result sent from the clock.')).toBeVisible();
  expect(calls.filter((c2) => c2.name === 'report_series')).toHaveLength(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a wrong or broken result is refused before anything is sent', async ({ page }) => {
  const calls = await mockBackend(page, running());
  await signedIn(page);
  await page.goto(match);
  const box = page.getByLabel('Result from the clock');
  await box.fill('not a result');
  await page.getByRole('button', { name: 'Send result' }).click();
  await expect(page.getByRole('alert')).toContainText('not a result from the clock');
  await box.fill(code([rack(1, 1)], 'R1M2'));
  await page.getByRole('button', { name: 'Send result' }).click();
  await expect(page.getByRole('alert')).toContainText('different match');
  await box.fill(code([rack(1, 1), rack(2, 1), rack(3, 1), rack(4, 1)]));
  await page.getByRole('button', { name: 'Send result' }).click();
  await expect(page.getByRole('alert')).toContainText('goes on after someone won');
  expect(calls.filter((c) => c.name === 'report_series')).toHaveLength(0);
});
