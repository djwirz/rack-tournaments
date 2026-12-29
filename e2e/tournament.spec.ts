import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ME, TID, mockBackend, people, signedIn, type Fixture } from './support.ts';

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const director: Fixture['profile'] = { ...base, is_director_capable: true };
const di = people[3]?.id ?? '';

async function directorMode(page: import('@playwright/test').Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

test('a director creates a tournament and must choose a race length', async ({ page }) => {
  const calls = await mockBackend(page, { profile: director, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto('/#/');
  await directorMode(page);
  await page.getByRole('link', { name: 'New tournament' }).click();
  await page.getByLabel('Name').fill('Friday Eights');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('how many games');
  expect(calls).toHaveLength(0);
  await page.getByLabel('Games to win a match (race length)').fill('5');
  await page.getByLabel('Different length for later rounds (optional)').fill('3=7');
  await page.getByLabel('Play a third-place match').check();
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  expect(calls).toEqual([
    {
      name: 'create_tournament',
      body: {
        p_name: 'Friday Eights',
        p_format: 'single-elimination',
        p_settings: {
          v: 1,
          config: {
            format: 'single-elimination',
            raceTo: 5,
            raceToByRound: { '3': 7 },
            thirdPlaceMatch: true,
          },
        },
        p_buy_in_cents: null,
      },
    },
  ]);
});

test('a player in Player mode has no way to create', async ({ page }) => {
  await mockBackend(page, { profile: base, phones: {} });
  await signedIn(page);
  await page.goto('/#/');
  await expect(page.getByRole('link', { name: 'New tournament' })).toHaveCount(0);
  await page.goto('/#/new');
  await expect(page.getByText('Switch to Director mode')).toBeVisible();
});

test('a player joins a draft tournament', async ({ page }) => {
  const calls = await mockBackend(page, {
    profile: base,
    phones: {},
    entered: [people[1]?.id ?? ''],
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await page.getByRole('button', { name: 'Join this tournament' }).click();
  await expect(page.getByRole('status')).toHaveText('You joined.');
  await expect(page.getByRole('button', { name: 'Join this tournament' })).toHaveCount(0);
  expect(calls).toEqual([
    { name: 'add_entry', body: { p_tournament: TID, p_person: ME, p_seed: null } },
  ]);
});

test('joining with a name someone already uses shows a hint and still works', async ({ page }) => {
  const calls = await mockBackend(page, {
    profile: { ...base, display_name: ' bo ' },
    phones: {},
    entered: [people[1]?.id ?? ''],
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByRole('note')).toContainText('Someone here already uses this name');
  await page.getByRole('button', { name: 'Join this tournament' }).click();
  await expect(page.getByRole('status')).toHaveText('You joined.');
  expect(calls.map((c) => c.name)).toEqual(['add_entry']);
});

test('a name nobody else uses shows no hint', async ({ page }) => {
  await mockBackend(page, { profile: base, phones: {}, entered: [people[1]?.id ?? ''] });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByRole('button', { name: 'Join this tournament' })).toBeVisible();
  await expect(page.getByRole('note')).toHaveCount(0);
});

test('Settings refuses a name of only spaces without calling the server', async ({ page }) => {
  const calls = await mockBackend(page, { profile: base, phones: {} });
  await signedIn(page);
  await page.goto('/#/settings');
  await page.getByLabel('Name shown to everyone').fill('   ');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toContainText('1 to 40 characters');
  expect(calls.filter((c) => c.name === 'set_profile')).toHaveLength(0);
});

test('a director adds a player and starts, after confirming', async ({ page }) => {
  const calls = await mockBackend(page, { profile: director, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await page.getByLabel('Add a player').selectOption(di);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('listitem')).toContainText(['Ann', 'Bo', 'Cy', 'Di']);
  await page.getByRole('button', { name: 'Start tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('Start with 4 players');
  expect(calls.filter((c) => c.name === 'start_tournament')).toHaveLength(0);
  await page.getByRole('button', { name: 'Yes, start' }).click();
  await expect(page.getByRole('status')).toHaveText('Tournament started.');
  expect(calls.map((c) => c.name)).toEqual(['add_entry', 'start_tournament']);
  await page.getByRole('link', { name: 'Bracket' }).click();
  await expect(page.getByRole('region', { name: 'Semifinals' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Final', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Third place' })).toBeVisible();
});

test('director controls need Director mode and this tournament', async ({ page }) => {
  await mockBackend(page, { profile: director, phones: {}, directors: [] });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await expect(page.getByRole('button', { name: 'Start tournament' })).toHaveCount(0);
});

test('a guest sees the started bracket and match list, with no numbers', async ({ page }) => {
  await mockBackend(page, {
    profile: null,
    phones: { [people[1]?.id ?? '']: '15555550102' },
    status: 'running',
  });
  await page.goto(`/#/t/${TID}/bracket`);
  const semis = page.getByRole('region', { name: 'Semifinals' });
  await expect(semis).toBeVisible();
  await expect(page.getByText('Ann').first()).toBeVisible();
  await expect(page.getByText('555')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('link', { name: 'Matches' }).click();
  await expect(page.getByText(/first to 3/).first()).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
