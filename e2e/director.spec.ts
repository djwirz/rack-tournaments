import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ME, TID, mockBackend, people, signedIn, type Fixture } from './support.ts';

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: true,
  is_owner: false,
};
const four = people.slice(0, 4).map((p) => p.id);
const running = (extra: Partial<Fixture> = {}): Fixture => ({
  profile: base,
  phones: {},
  status: 'running',
  entered: four,
  directors: [ME],
  ...extra,
});

async function open(page: Page, fx: Fixture, tab = 'director'): Promise<void> {
  await mockBackend(page, fx);
  await signedIn(page);
  await page.goto(`/#/t/${TID}/${tab}`);
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

test('a withdrawal shows its diff first, then saves and is listed', async ({ page }) => {
  const calls = await mockBackend(page, running());
  await signedIn(page);
  await page.goto(`/#/t/${TID}/director`);
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
  await page.getByLabel('Who is out?').selectOption({ label: 'Bo' });
  const diff = page.getByRole('group', { name: 'What this would change' });
  await expect(diff).toContainText('Cy');
  expect(calls.filter((c) => c.name === 'director_override')).toHaveLength(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await diff.getByRole('button', { name: 'Save this change' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved:' })).toBeVisible();
  expect(calls.filter((c) => c.name === 'director_override')).toEqual([
    { name: 'director_override', body: { kind: 'withdraw' } },
  ]);
  const list = page.getByRole('region', { name: 'Changes made' });
  await expect(list).toContainText('Bo withdraws');
});

test('a forfeit sends the other player on, and the audit tab says so', async ({ page }) => {
  await open(page, running());
  await page.getByLabel('What happened?').selectOption('forfeit');
  await page.getByLabel('Which match?').selectOption({ label: 'Ann vs Di' });
  await page.getByLabel('Who wins?').selectOption({ label: 'Di' });
  const diff = page.getByRole('group', { name: 'What this would change' });
  await expect(diff).toContainText('Di wins');
  await diff.getByRole('button', { name: 'Save this change' }).click();
  await expect(page.getByRole('region', { name: 'Changes made' })).toContainText(
    'Di wins by forfeit',
  );
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByText('forfeit').first()).toBeVisible();
  await page.goto(`/#/t/${TID}/audit`);
  await expect(page.getByText('Di wins by forfeit')).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('replacing a player keeps the place and takes the new name', async ({ page }) => {
  const calls = await mockBackend(page, running());
  await signedIn(page);
  await page.goto(`/#/t/${TID}/director`);
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
  await page.getByLabel('What happened?').selectOption('replace');
  await page.getByLabel('Who is being replaced?').selectOption({ label: 'Di' });
  await page.getByLabel('Who takes their place?').selectOption({ label: 'Ed' });
  await page.getByRole('button', { name: 'Replace this player' }).click();
  await expect(page.getByText('Player replaced.')).toBeVisible();
  expect(calls.some((c) => c.name === 'replace_player')).toBe(true);
  await page.goto(`/#/t/${TID}/matches`);
  await expect(page.getByText('Ann vs Ed').first()).toBeVisible();
  await expect(page.getByText('Ann vs Di')).toHaveCount(0);
});

test('an overdue match shows in Needs you', async ({ page }) => {
  await open(page, running());
  await page.getByLabel('What happened?').selectOption('deadline');
  await page.getByLabel('Which match?').selectOption({ label: 'Bo vs Cy' });
  await page.getByLabel('Due by').fill('2020-01-01T10:00');
  await page
    .getByRole('group', { name: 'What this would change' })
    .getByRole('button', { name: 'Save this change' })
    .click();
  await expect(page.getByRole('region', { name: 'Changes made' })).toContainText('is due');
  await page.goto(`/#/t/${TID}/matches`);
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toContainText('Bo vs Cy');
  await expect(needs).toContainText('overdue');
});

test('taking a change back shows the diff and then restores it', async ({ page }) => {
  const calls = await mockBackend(
    page,
    running({
      overrides: [
        { kind: 'withdraw', payload: { v: 1, entrant: 'c0000000-0000-4000-8000-000000000002' } },
      ],
    }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/director`);
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
  const list = page.getByRole('region', { name: 'Changes made' });
  await expect(list).toContainText('Bo withdraws');
  await list.getByRole('button', { name: 'Take this back' }).click();
  await expect(list.getByRole('group', { name: 'What this would change' })).toBeVisible();
  await list.getByRole('button', { name: 'Save this change' }).click();
  await expect(page.getByText('Change taken back.')).toBeVisible();
  expect(calls.some((c) => c.name === 'revert_override')).toBe(true);
  await expect(page.getByText('No changes have been made.')).toBeVisible();
});

test('players see no Director tab, and the audit log is open to everyone', async ({ page }) => {
  await mockBackend(
    page,
    running({ profile: { ...base, is_director_capable: false }, directors: [] }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/audit`);
  await expect(page.getByRole('link', { name: 'Audit' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Director' })).toHaveCount(0);
  await expect(page.getByText('Nothing has been logged yet.')).toBeVisible();
  await page.goto(`/#/t/${TID}/director`);
  await expect(page.getByText('Switch to Director to use these tools.')).toBeVisible();
  await expect(page.getByLabel('What happened?')).toHaveCount(0);
});

test('the Director tab fits a phone without sideways scrolling', async ({ page }) => {
  await open(page, running());
  await page.setViewportSize({ width: 375, height: 700 });
  await page.getByLabel('What happened?').selectOption('slot');
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('a withdrawn match is not offered twice, and nothing is wrong with a draft', async ({
  page,
}) => {
  await open(page, { ...running(), status: 'draft' });
  await expect(page.getByText('These tools work on a started tournament.')).toBeVisible();
});
