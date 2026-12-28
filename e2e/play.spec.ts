import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ME, TID, mockBackend, people, signedIn, type Fixture } from './support.ts';

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const all = people.slice(0, 4).map((p) => p.id);
const ann = people[0]?.id ?? '';
const bo = people[1]?.id ?? '';
const running = (extra: Partial<Fixture> = {}): Fixture => ({
  profile: base,
  phones: {},
  status: 'running',
  entered: all,
  directors: [],
  ...extra,
});

// Four players, seeds 1 to 4 in the order Ann, Bo, Cy, Di; race to 3.
// Round 1: R1M1 is Ann (seed 1) vs Di (seed 4); R1M2 is Bo vs Cy. Entry numbers 1 to 4 match.
const match = (key: string) => `/#/t/${TID}/match/${key}`;

async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

test('a player scores a match, sends the result, and cannot confirm their own', async ({
  page,
}) => {
  const calls = await mockBackend(page, running());
  await signedIn(page);
  await page.goto(`/#/t/${TID}/matches`);
  await expect(page.getByRole('heading', { name: 'My next match' })).toBeVisible();
  await page.getByRole('link', { name: 'Play now' }).click();
  await expect(page.getByRole('heading', { name: 'Ann vs Di' })).toBeVisible();
  await page.getByRole('button', { name: 'Ann won the rack' }).click();
  await expect(page.getByText('Rack 1 to Ann.')).toBeVisible();
  await page.getByRole('button', { name: 'Di won the rack' }).click();
  await expect(page.getByText('Rack 2 to Di.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo last rack' }).click();
  await expect(page.getByText('Last rack undone.')).toBeVisible();
  await page.getByRole('button', { name: 'Ann won the rack' }).click();
  await expect(page.getByText('Rack 2 to Ann.')).toBeVisible();
  await page.getByRole('button', { name: 'Ann won the rack' }).click();
  await expect(page.getByText('Waiting for the other player to confirm.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm result' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /won the rack/ })).toHaveCount(0);
  expect(calls.filter((c) => c.name === 'report_rack')).toHaveLength(4);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('the other player confirms, and the winner moves on', async ({ page }) => {
  const calls = await mockBackend(
    page,
    running({
      reports: [{ key: 'R1M1', a: 1, b: 4, reporter: people[3]?.id ?? '', racks: [4, 4, 1, 4] }],
    }),
  );
  await signedIn(page);
  await page.goto(match('R1M1'));
  await expect(
    page.getByText('Provisional result. Waiting for the other player to confirm.'),
  ).toBeVisible();
  await expect(page.getByText('Ann 1', { exact: false })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await page.getByRole('button', { name: 'Confirm result' }).click();
  await expect(page.getByText('Result confirmed.')).toBeVisible();
  await expect(page.getByText('Final: Di won.')).toBeVisible();
  expect(calls.some((c) => c.name === 'confirm_match')).toBe(true);
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByText('Winner of R1M1')).toHaveCount(0);
  await expect(page.getByText('Di', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'My next match' })).toHaveCount(0);
});

test('a disputed match reaches the director, who confirms it as it stands', async ({ page }) => {
  const calls = await mockBackend(
    page,
    running({
      profile: { ...base, is_director_capable: true },
      directors: [ME],
      reports: [{ key: 'R1M2', a: 2, b: 3, reporter: bo, racks: [2, 2, 3, 2], disputed: true }],
    }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/matches`);
  await directorMode(page);
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toContainText('Bo vs Cy');
  await expect(needs).toContainText('disputed');
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await needs.getByRole('link', { name: 'Bo vs Cy' }).click();
  await expect(page.getByText('Disputed.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove last rack' }).click();
  await expect(page.getByText('Last rack removed.')).toBeVisible();
  await page.getByRole('button', { name: 'Add rack for Bo' }).click();
  await expect(page.getByText('Rack 4 added for Bo.')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm as it stands' }).click();
  await expect(page.getByText(/Final: .* won\./)).toBeVisible();
  expect(calls.map((c) => c.name)).toEqual(
    expect.arrayContaining(['director_void_rack', 'director_set_rack', 'confirm_match']),
  );
});

test('a director sees what reopening undoes before saving', async ({ page }) => {
  const calls = await mockBackend(
    page,
    running({
      profile: { ...base, is_director_capable: true },
      directors: [ME],
      reports: [
        { key: 'R1M1', a: 1, b: 4, reporter: ann, racks: [1, 1, 1], confirmed: true },
        { key: 'R1M2', a: 2, b: 3, reporter: bo, racks: [2, 2, 2], confirmed: true },
        { key: 'R2M1', a: 1, b: 2, reporter: ann, racks: [1, 1, 1], confirmed: true },
      ],
    }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByRole('region', { name: 'Champion' })).toContainText('Ann');
  // Players cannot finish it.
  await expect(page.getByRole('button', { name: 'Finish tournament' })).toHaveCount(0);
  await directorMode(page);
  await page.goto(match('R1M1'));
  await page.getByRole('button', { name: 'Reopen this match' }).click();
  const group = page.getByRole('group', { name: 'Reopen this match' });
  await expect(group).toContainText('These later matches would be undone');
  await expect(group).toContainText('Ann vs Bo');
  await expect(group).toContainText('champion would no longer be decided');
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await group.getByRole('button', { name: 'Yes, reopen' }).click();
  await expect(page.getByText('Match reopened.')).toBeVisible();
  expect(calls.some((c) => c.name === 'reopen_match')).toBe(true);
});

test('the champion is shown, and only a director finishes the tournament', async ({ page }) => {
  const calls = await mockBackend(
    page,
    running({
      profile: { ...base, is_director_capable: true },
      directors: [ME],
      reports: [
        { key: 'R1M1', a: 1, b: 4, reporter: ann, racks: [1, 1, 1], confirmed: true },
        { key: 'R1M2', a: 2, b: 3, reporter: bo, racks: [2, 2, 2], confirmed: true },
        { key: 'R2M1', a: 1, b: 2, reporter: ann, racks: [1, 1, 1], confirmed: true },
      ],
    }),
  );
  await signedIn(page);
  await page.goto(`/#/t/${TID}/bracket`);
  await expect(page.getByRole('button', { name: 'Finish tournament' })).toHaveCount(0);
  await directorMode(page);
  await page.getByRole('button', { name: 'Finish tournament' }).click();
  await page.getByRole('button', { name: 'Yes, finish' }).click();
  await expect(page.getByText('Tournament finished.')).toBeVisible();
  expect(calls.some((c) => c.name === 'finish_tournament')).toBe(true);
});

test('the scoring buttons are big enough for a thumb', async ({ page }) => {
  await mockBackend(page, running());
  await signedIn(page);
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto(match('R1M1'));
  const box = await page.getByRole('button', { name: 'Ann won the rack' }).boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(56);
  expect(box?.width ?? 0).toBeGreaterThan(150);
});
