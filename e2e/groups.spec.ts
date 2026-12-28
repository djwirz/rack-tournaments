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
const entry = (n: number): string => `c0000000-0000-4000-8000-00000000000${String(n)}`;
type Report = NonNullable<Fixture['reports']>[number];
const won = (key: string, a: number, b: number, winner: number): Report => ({
  key,
  a,
  b,
  reporter: ME,
  racks: [winner, winner, winner],
  confirmed: true,
});

// Five players, seeds 1 to 5 are Ann, Bo, Cy, Di, Ed. Two groups, one goes on: Group A is Ann,
// Di and Ed (seeds 1, 4, 5); Group B is Bo and Cy (seeds 2, 3). The final is the first bracket
// match (R1M1), Group B's winner against Group A's.
const config = { format: 'groups-to-bracket', groups: 2, advance: 1, raceTo: 3 };
const gb = (extra: Partial<Fixture> = {}): Fixture => ({
  profile: base,
  phones: {},
  format: 'groups-to-bracket',
  config,
  status: 'running',
  entered: people.map((p) => p.id),
  directors: [ME],
  ...extra,
});
// Group A is a three-way cycle: Ann beats Di, Di beats Ed, Ed beats Ann. Bo beats Cy.
const cycle: Report[] = [
  won('G1R1M1', 4, 5, 4),
  won('G1R2M1', 1, 5, 5),
  won('G1R3M1', 1, 4, 1),
  won('G2R1M1', 2, 3, 2),
];

async function clean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

test('a director creates groups into a bracket: race length required, proposed numbers', async ({
  page,
}) => {
  const calls = await mockBackend(page, { profile: base, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto('/#/new');
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
  await page.getByLabel('Name').fill('Groups night');
  await page.getByLabel('Format').selectOption('groups-to-bracket');
  await expect(page.getByLabel('Number of groups')).toHaveValue('2');
  await expect(page.getByLabel('How many from each group go on')).toHaveValue('2');
  await clean(page);
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('alert')).toContainText('how many games');
  expect(calls).toHaveLength(0);
  await page.getByLabel('Games to win a match').fill('4');
  await page.getByLabel('Games to win a group match').fill('2');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  expect(calls).toEqual([
    {
      name: 'create_tournament',
      body: {
        p_name: 'Groups night',
        p_format: 'groups-to-bracket',
        p_settings: {
          v: 1,
          config: {
            format: 'groups-to-bracket',
            groups: 2,
            advance: 2,
            raceTo: 4,
            raceToGroup: 2,
          },
        },
        p_buy_in_cents: null,
      },
    },
  ]);
});

test('the Groups tab has a table for each group and the bracket waits for them', async ({
  page,
}) => {
  await mockBackend(page, gb({ reports: [cycle[3] as Report] }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/table`);
  await expect(page.getByRole('heading', { name: 'Group A' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Group B' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Group A table' })).toContainText('Di');
  await expect(page.getByRole('link', { name: 'Groups' })).toBeVisible();
  await clean(page);
  await page.getByRole('link', { name: 'Bracket', exact: true }).click();
  await expect(page.getByText('The bracket fills when every group has finished.')).toBeVisible();
  await clean(page);
  await page.goto(`/#/t/${TID}/matches`);
  await expect(page.getByText('Group A · Round 1').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'My next match' })).toBeVisible();
  await clean(page);
});

test('a tie at the cutoff leaves the seat open; a recorded tiebreak fills it', async ({ page }) => {
  await mockBackend(page, gb({ reports: cycle }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/table`);
  await expect(page.getByRole('region', { name: 'Group A table' })).toContainText('T1');
  await clean(page);
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByRole('status').filter({ hasText: 'Seat 2 is open' })).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'A director will settle it' }),
  ).toBeVisible();
  await clean(page);

  await mockBackend(
    page,
    gb({
      reports: cycle,
      overrides: [
        {
          kind: 'tiebreak',
          payload: { v: 1, entrants: [entry(5), entry(1), entry(4)], how: 'coin' },
        },
      ],
    }),
  );
  await page.reload();
  await expect(page.getByText('Seat 2 is open')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Final' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Final' })).toContainText('Bo');
  await expect(page.getByRole('region', { name: 'Final' })).toContainText('Ed');
  await page.goto(`/#/t/${TID}/table`);
  await expect(page.getByText('broken by a coin flip').first()).toBeVisible();
  await clean(page);
});

test('a champion after the bracket', async ({ page }) => {
  await mockBackend(
    page,
    gb({
      reports: [
        won('G1R1M1', 4, 5, 4),
        won('G1R2M1', 1, 5, 1),
        won('G1R3M1', 1, 4, 1),
        won('G2R1M1', 2, 3, 2),
        won('R1M1', 1, 2, 1),
      ],
    }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByRole('status').filter({ hasText: 'Champion: Ann' })).toBeVisible();
  await clean(page);
});

test('a director breaks the cutoff tie in one group; the diff shows the seat, then it is saved', async ({
  page,
}) => {
  const calls = await mockBackend(page, gb({ reports: cycle }));
  await signedIn(page);
  await page.goto(`/#/t/${TID}/director`);
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
  await page.getByLabel('What happened?').selectOption('tiebreak');
  await page.getByLabel('Who is level?').selectOption({ index: 1 });
  await page.getByLabel('How was it settled?').selectOption('game');
  await page.getByLabel('Who comes out ahead?').selectOption({ label: 'Ed' });
  await page.getByLabel('Next (number 2)').selectOption({ label: 'Ann' });
  await page.getByLabel('Next (number 3)').selectOption({ label: 'Di' });
  const diff = page.getByRole('group', { name: 'What this would change' });
  await expect(diff).toContainText('becomes');
  await expect(diff).toContainText('Ann is in place 2');
  expect(calls.filter((c) => c.name === 'director_override')).toHaveLength(0);
  await clean(page);
  await diff.getByRole('button', { name: 'Save this change' }).click();
  await expect(page.getByRole('region', { name: 'Changes made' })).toContainText(
    'Tie broken by a game: Ed, then Ann, then Di',
  );
  expect(calls.filter((c) => c.name === 'director_override')).toHaveLength(1);
});
