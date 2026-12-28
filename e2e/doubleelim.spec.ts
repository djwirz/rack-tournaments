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
const four = people.slice(0, 4).map((p) => p.id);
type Report = NonNullable<Fixture['reports']>[number];
const won = (key: string, a: number, b: number, winner: number): Report => ({
  key,
  a,
  b,
  reporter: ME,
  racks: [winner, winner, winner],
  confirmed: true,
});

// Four players (seeds 1 to 4 are Ann, Bo, Cy, Di), race to 3. Ann and Bo win round 1; Ann beats
// Bo; Cy beats Di in the losers bracket and then Bo drops Cy; Bo, from the losers bracket, beats
// Ann in the grand final, so the second grand final is called for.
const toReset: Report[] = [
  won('R1M1', 1, 4, 1),
  won('R1M2', 2, 3, 2),
  won('R2M1', 1, 2, 1),
  won('L1M1', 4, 3, 3),
  won('L2M1', 3, 2, 2),
  won('GF', 1, 2, 2),
];
const de = (extra: Partial<Fixture> = {}): Fixture => ({
  profile: base,
  phones: {},
  format: 'double-elimination',
  status: 'running',
  entered: four,
  directors: [ME],
  ...extra,
});

async function clean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

test('a director creates a double elimination: race length required, reset on by default', async ({
  page,
}) => {
  const calls = await mockBackend(page, { profile: base, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto('/#/new');
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
  await page.getByLabel('Name').fill('Double night');
  await page.getByLabel('Format').selectOption('double-elimination');
  await expect(page.getByLabel('Play a third-place match')).toHaveCount(0);
  const reset = page.getByLabel('Play a second grand final');
  await expect(reset).toBeChecked();
  await clean(page);
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('how many games');
  expect(calls).toHaveLength(0);
  await page.getByLabel('Games to win a match (race length)').fill('4');
  await page.getByLabel('Different length for losers-bracket rounds').fill('2=5');
  await reset.uncheck();
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  expect(calls).toEqual([
    {
      name: 'create_tournament',
      body: {
        p_name: 'Double night',
        p_format: 'double-elimination',
        p_settings: {
          v: 1,
          config: {
            format: 'double-elimination',
            raceTo: 4,
            raceToByLosersRound: { 2: 5 },
            grandFinalReset: false,
          },
        },
        p_buy_in_cents: null,
      },
    },
  ]);
});

test('the Bracket tab has winners, losers and grand final sections and no reset yet', async ({
  page,
}) => {
  await mockBackend(page, de({ reports: toReset.slice(0, 2) }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByRole('heading', { name: 'Winners bracket' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Losers bracket' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Championship' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Grand final reset' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Losers final' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Champion' })).toHaveCount(0);
  await clean(page);
});

test('the reset appears when the losers-bracket player wins, and the champion after it', async ({
  page,
}) => {
  await mockBackend(page, de({ reports: toReset }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/matches`);
  await expect(page.getByRole('status').filter({ hasText: 'Champion' })).toHaveCount(0);
  const next = page.getByRole('region', { name: 'My next match' });
  await expect(next).toContainText('Bo vs Ann');
  await clean(page);

  await mockBackend(page, de({ reports: [...toReset, won('GF2', 1, 2, 1)] }));
  await page.goto(`/#/t/${TID}/bracket`);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Grand final reset' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Champion: Ann' })).toBeVisible();
  await page.goto(`/#/t/${TID}/matches`);
  await expect(
    page.getByRole('status').filter({ hasText: 'You won the tournament' }),
  ).toBeVisible();
  await clean(page);
});

test('a second grand final that is not needed is never listed', async ({ page }) => {
  await mockBackend(page, de({ reports: [...toReset.slice(0, 5), won('GF', 1, 2, 1)] }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/matches`);
  await expect(page.getByRole('status').filter({ hasText: 'Champion: Ann' })).toBeVisible();
  await expect(page.getByText('Grand final reset')).toHaveCount(0);
  await clean(page);
});
