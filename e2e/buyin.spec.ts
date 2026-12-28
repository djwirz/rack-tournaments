import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ME, TID, mockBackend, people, signedIn, type Fixture } from './support.ts';

// The buy-in ledger (ADR 0016) on a phone-sized screen. Fake people and amounts only.
test.use({ viewport: { width: 375, height: 812 } });

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const director: Fixture['profile'] = { ...base, is_director_capable: true };
const outsider = people[4]?.id ?? '';

async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

const noMoney = async (page: Page): Promise<void> => {
  await expect(page.getByText(/buy-in|prize pool|\$\d/i)).toHaveCount(0);
};

test('a tournament without a buy-in shows no money anywhere', async ({ page }) => {
  await mockBackend(page, { profile: director, phones: {}, directors: [ME], status: 'running' });
  await signedIn(page);
  for (const tab of ['players', 'bracket', 'matches', 'director', 'audit']) {
    await page.goto(`/#/t/${TID}/${tab}`);
    await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
    await noMoney(page);
  }
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await expect(page.getByRole('button', { name: /mark .* (un)?paid/i })).toHaveCount(0);
  await noMoney(page);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('the create form has an optional buy-in, sent in cents, and refuses a bad one', async ({
  page,
}) => {
  const calls = await mockBackend(page, { profile: director, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto('/#/new');
  await directorMode(page);
  await page.getByLabel('Name').fill('Friday Eights');
  await page.getByLabel('Games to win a match (race length)').fill('5');
  await page.getByLabel('Buy-in per player in dollars (optional)').fill('0');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('more than nothing');
  await page.getByLabel('Buy-in per player in dollars (optional)').fill('twelve');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('in dollars');
  expect(calls).toHaveLength(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await page.getByLabel('Buy-in per player in dollars (optional)').fill('$12.50');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.body['p_buy_in_cents']).toBe(1250);
});

test('a director marks players paid and unpaid, and the ledger shows who and when', async ({
  page,
}) => {
  const calls = await mockBackend(page, {
    profile: director,
    phones: {},
    directors: [ME],
    status: 'running',
    buyIn: { cents: 1000, paid: [2] },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  const totals = page.getByTestId('ledger-totals');
  await expect(totals).toContainText('Collected $10 of $30');
  await expect(totals).toContainText('2 still owe');
  await expect(totals).toContainText('Prize pool (buy-ins collected): $10');
  await expect(page.locator('li[data-status="paid"]')).toContainText('Bo');
  await expect(page.locator('li[data-status="paid"]')).toContainText('marked paid by Ann');
  await page.getByRole('button', { name: 'Mark Ann paid' }).click();
  await expect(totals).toContainText('Collected $20 of $30');
  await page.getByRole('button', { name: 'Mark Bo unpaid' }).click();
  await expect(totals).toContainText('Collected $10 of $30');
  // A started tournament's amount no longer changes.
  await expect(page.getByLabel(/Change the buy-in/)).toHaveCount(0);
  expect(calls.map((c) => c.body)).toEqual([
    { entry: 'c0000000-0000-4000-8000-000000000001', paid: true },
    { entry: 'c0000000-0000-4000-8000-000000000002', paid: false },
  ]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  // Every mark is in the audit log, by name.
  await page.goto(`/#/t/${TID}/audit`);
  await expect(page.getByText('marked Ann paid')).toBeVisible();
  await expect(page.getByText('marked Bo unpaid')).toBeVisible();
});

test('a player sees their own status and has no way to mark anyone', async ({ page }) => {
  const calls = await mockBackend(page, {
    profile: base,
    phones: {},
    directors: [],
    status: 'running',
    buyIn: { cents: 1250, paid: [2] },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByTestId('my-buy-in')).toHaveText('You owe $12.50.');
  // Only directors see who else has paid, and the totals.
  await expect(page.locator('li[data-status]')).toHaveCount(0);
  await expect(page.getByTestId('ledger-totals')).toHaveCount(0);
  await expect(page.getByText('Bo: Paid')).toHaveCount(0);
  await expect(page.getByLabel(/Change the buy-in/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /mark/i })).toHaveCount(0);
  expect(calls).toHaveLength(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('a player who is paid is told so', async ({ page }) => {
  await mockBackend(page, {
    profile: base,
    phones: {},
    status: 'running',
    buyIn: { cents: 1000, paid: [1] },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByTestId('my-buy-in')).toHaveText('You are paid up ($10).');
});

test('someone outside the tournament sees only the amount, no ledger', async ({ page }) => {
  await mockBackend(page, {
    profile: { ...base, id: ME },
    phones: {},
    status: 'running',
    entered: [outsider, people[1]?.id ?? ''],
    buyIn: { cents: 1000, paid: [1] },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByText('$10 per player.')).toBeVisible();
  await expect(page.getByTestId('ledger-totals')).toHaveCount(0);
  await expect(page.getByTestId('my-buy-in')).toHaveCount(0);
  await expect(page.locator('li[data-status]')).toHaveCount(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('Director mode without directing this tournament offers no mark buttons', async ({ page }) => {
  await mockBackend(page, {
    profile: director,
    phones: {},
    directors: [], // a director-capable person, but not of this tournament
    status: 'running',
    buyIn: { cents: 1000 },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await expect(page.getByRole('button', { name: /mark/i })).toHaveCount(0);
});

test('a director changes the amount of a draft, and Start warns but never blocks', async ({
  page,
}) => {
  const calls = await mockBackend(page, {
    profile: director,
    phones: {},
    directors: [ME],
    buyIn: { cents: 1000, paid: [2] },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  const totals = page.getByTestId('ledger-totals');
  await expect(totals).toContainText('Collected $10 of $30');
  await page.getByLabel(/Change the buy-in/).fill('free');
  await page.getByRole('button', { name: 'Save buy-in' }).click();
  await expect(page.getByRole('alert')).toContainText('in dollars');
  await page.getByLabel(/Change the buy-in/).fill('15');
  await page.getByRole('button', { name: 'Save buy-in' }).click();
  await expect(totals).toContainText('Collected $15 of $45');
  expect(calls).toEqual([{ name: 'set_buy_in', body: { cents: 1500 } }]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await page.getByRole('button', { name: 'Start tournament' }).click();
  await expect(page.getByTestId('start-unpaid')).toHaveText('2 of 3 have not paid.');
  const again = await new AxeBuilder({ page }).analyze();
  expect(again.violations).toEqual([]);
  await page.getByRole('button', { name: 'Yes, start' }).click();
  await expect(page.getByRole('status')).toHaveText('Tournament started.');
  expect(calls.map((c) => c.name)).toEqual(['set_buy_in', 'start_tournament']);
  await expect(page.getByLabel(/Change the buy-in/)).toHaveCount(0);
  await page.goto(`/#/t/${TID}/audit`);
  await expect(page.getByText('changed the buy-in from $10 to $15')).toBeVisible();
});

test('Start says nothing about payment when everyone has paid', async ({ page }) => {
  await mockBackend(page, {
    profile: director,
    phones: {},
    directors: [ME],
    buyIn: { cents: 1000, paid: [1, 2, 3] },
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await page.getByRole('button', { name: 'Start tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('Start with 3 players');
  await expect(page.getByTestId('start-unpaid')).toHaveCount(0);
});
