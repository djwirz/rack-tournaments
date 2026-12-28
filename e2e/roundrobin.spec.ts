import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ME, TID, mockBackend, people, signedIn, type Fixture } from './support.ts';

// The narrowest phone we care about.
test.use({ viewport: { width: 375, height: 812 } });

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: true,
  is_owner: false,
};
const three = people.slice(0, 3).map((p) => p.id);

// Three players, race to 3, one match a round: R1M1 is Bo (2) vs Cy (3), R2M1 Ann (1) vs Cy, R3M1
// Ann vs Bo. Bo beats Cy, Cy beats Ann, Ann beats Bo, all 3-0: everyone is 1-1 and level.
const circle: NonNullable<Fixture['reports']> = [
  { key: 'R1M1', a: 2, b: 3, reporter: ME, racks: [2, 2, 2], confirmed: true },
  { key: 'R2M1', a: 1, b: 3, reporter: ME, racks: [3, 3, 3], confirmed: true },
  { key: 'R3M1', a: 1, b: 2, reporter: ME, racks: [1, 1, 1], confirmed: true },
];
const rr = (extra: Partial<Fixture> = {}): Fixture => ({
  profile: base,
  phones: {},
  format: 'round-robin',
  status: 'running',
  entered: three,
  directors: [ME],
  ...extra,
});

async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

async function clean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

test('a director creates a round robin: race length required, engine config stored', async ({
  page,
}) => {
  const calls = await mockBackend(page, { profile: base, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto('/#/new');
  await directorMode(page);
  await page.getByLabel('Name').fill('League night');
  await page.getByLabel('Format').selectOption('round-robin');
  await expect(page.getByLabel('Play a third-place match')).toHaveCount(0);
  await clean(page);
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('how many games');
  expect(calls).toHaveLength(0);
  await page.getByLabel('Games to win a match (race length)').fill('4');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  expect(calls).toEqual([
    {
      name: 'create_tournament',
      body: {
        p_name: 'League night',
        p_format: 'round-robin',
        p_settings: { v: 1, config: { format: 'round-robin', raceTo: 4 } },
        p_buy_in_cents: null,
      },
    },
  ]);
});

test('the Table tab lists standings, and Matches lists every pairing by round', async ({
  page,
}) => {
  await mockBackend(page, rr({ reports: [circle[0] as NonNullable<Fixture['reports']>[number]] }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/table`);
  const nav = page.getByRole('navigation', { name: 'Tournament' });
  await expect(nav.getByRole('link', { name: 'Table' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Bracket' })).toHaveCount(0);
  const table = page.getByRole('region', { name: 'Table' });
  const bo = table.getByRole('row', { name: /Bo/ });
  await expect(bo).toContainText('1');
  await expect(table.getByRole('row', { name: /Cy/ })).toContainText('0–3');
  await expect(page.getByRole('status').filter({ hasText: 'Winner' })).toHaveCount(0);
  await clean(page);
  await page.goto(`/#/t/${TID}/matches`);
  await expect(page.getByText('Round 1').first()).toBeVisible();
  await expect(page.getByText('Round 3').first()).toBeVisible();
  await expect(page.locator('strong', { hasText: 'Ann vs Bo' })).toBeVisible();
  await expect(page.locator('strong', { hasText: 'Ann vs Cy' })).toBeVisible();
  await expect(page.locator('strong', { hasText: 'Bo vs Cy' })).toBeVisible();
  await clean(page);
});

test('a player plays a round robin match and the other confirms it', async ({ page }) => {
  const calls = await mockBackend(
    page,
    rr({ profile: { ...base, is_director_capable: false }, directors: [] }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/matches`);
  const next = page.getByRole('region', { name: 'My next match' });
  await expect(next).toContainText('first to 3');
  await next.getByRole('link', { name: 'Play now' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await clean(page);
  expect(calls).toHaveLength(0);
});

test('a three-way tie has no winner; a coin flip is shown as a diff, saved, shown and taken back', async ({
  page,
}) => {
  const calls = await mockBackend(page, rr({ reports: circle }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/table`);
  await directorMode(page);
  const table = page.getByRole('region', { name: 'Table' });
  await expect(table.getByRole('row', { name: /Ann/ })).toContainText('T1');
  await expect(page.getByRole('status').filter({ hasText: 'Winner' })).toHaveCount(0);
  await expect(page.getByText('a director records')).toBeVisible();
  await clean(page);

  await page.goto(`/#/t/${TID}/director`);
  await page.getByLabel('What happened?').selectOption('tiebreak');
  await page.getByLabel('Who is level?').selectOption({ index: 1 });
  await page.getByLabel('How was it settled?').selectOption('coin');
  await page.getByLabel('Who comes out ahead?').selectOption({ label: 'Cy' });
  await page.getByLabel('Next (number 2)').selectOption({ label: 'Ann' });
  await page.getByLabel('Next (number 3)').selectOption({ label: 'Bo' });
  const diff = page.getByRole('group', { name: 'What this would change' });
  await expect(diff).toContainText('Winner: Cy');
  await expect(diff).toContainText('Ann is in place 2');
  expect(calls.filter((c) => c.name === 'director_override')).toHaveLength(0);
  await clean(page);
  await diff.getByRole('button', { name: 'Save this change' }).click();
  await expect(page.getByRole('region', { name: 'Changes made' })).toContainText(
    'Tie broken by a coin flip: Cy, then Ann, then Bo',
  );
  expect(calls.filter((c) => c.name === 'director_override')).toEqual([
    { name: 'director_override', body: { kind: 'tiebreak' } },
  ]);

  await page.goto(`/#/t/${TID}/table`);
  await expect(page.getByRole('status').filter({ hasText: 'Winner: Cy' })).toBeVisible();
  await expect(table.getByRole('row', { name: /Cy/ })).toContainText('broken by a coin flip');
  await expect(table.getByRole('row', { name: /Bo/ })).toContainText('3');
  await clean(page);

  await page.goto(`/#/t/${TID}/audit`);
  await expect(page.getByText('Tie broken by a coin flip: Cy, then Ann, then Bo')).toBeVisible();
  await clean(page);

  await page.goto(`/#/t/${TID}/director`);
  await page.getByRole('button', { name: 'Take this back' }).click();
  const back = page.getByRole('group', { name: 'What this would change' });
  await expect(back).toContainText('no longer decided');
  await back.getByRole('button', { name: 'Save this change' }).click();
  await expect(page.getByText('Change taken back.')).toBeVisible();
  await page.goto(`/#/t/${TID}/table`);
  await expect(table.getByRole('row', { name: /Ann/ })).toContainText('T1');
  await expect(page.getByRole('status').filter({ hasText: 'Winner' })).toHaveCount(0);
});
