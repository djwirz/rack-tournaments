// The buy-in ledger (ADR 0016) with real people and the real database: who can see what.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { makePerson, sql } from './support.ts';
import { deepText, go, visit } from './ui.ts';

test('a buy-in from creation to start: directors see the ledger, players their own line, outsiders the amount', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const dir = await makePerson('Dee Director', { director: true });
  const [ann, bo, cy] = await Promise.all(['Ann', 'Bo', 'Cy'].map((n) => makePerson(n)));
  const outsider = await makePerson('Olly Outsider');
  const d = await visit(browser, dir, { mode: 'director' });

  await go(d, '/new');
  await d.page.getByLabel('Name', { exact: true }).fill('Money Night');
  await d.page.getByLabel(/Games to win a match/).fill('3');
  await d.page.getByLabel('Buy-in per player in dollars (optional)').fill('$12.50');
  await d.page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(d.page.getByRole('heading', { name: 'Money Night' })).toBeVisible();
  const tid = /#\/t\/([0-9a-f-]{36})/.exec(d.page.url())![1]!;
  expect(sql(`select buy_in_cents from public.tournaments where id = '${tid}'`)[0]![0]).toBe(
    '1250',
  );

  // players join in their own browsers
  for (const p of [ann!, bo!, cy!]) {
    const v = await visit(browser, p);
    await go(v, `/t/${tid}/players`);
    await v.page.getByRole('button', { name: 'Join this tournament' }).click();
    await expect(v.page.getByTestId('my-buy-in')).toHaveText('You owe $12.50.');
    await v.context.close();
  }

  // the director's ledger
  await go(d, `/t/${tid}/players`);
  const totals = d.page.getByTestId('ledger-totals');
  await expect(totals).toContainText('Collected $0 of $37.50');
  await expect(totals).toContainText('3 still owe');
  await d.page.getByRole('button', { name: 'Mark Ann paid' }).click();
  await expect(totals).toContainText('Collected $12.50 of $37.50');
  expect((await new AxeBuilder({ page: d.page }).analyze()).violations).toEqual([]);

  // the amount changes while it is a draft, with the save refused for rubbish
  await d.page.getByLabel(/Change the buy-in/).fill('free');
  await d.page.getByRole('button', { name: 'Save buy-in' }).click();
  await expect(d.page.getByRole('alert')).toContainText('in dollars');
  await d.page.getByLabel(/Change the buy-in/).fill('15');
  await d.page.getByRole('button', { name: 'Save buy-in' }).click();
  await expect(totals).toContainText('of $45');

  // another player sees their own line only; the ledger and others' status stay out of the page
  const bov = await visit(browser, bo!);
  await go(bov, `/t/${tid}/players`);
  await expect(bov.page.getByTestId('my-buy-in')).toHaveText('You owe $15.');
  const boText = await deepText(bov.page);
  expect(boText).not.toMatch(/Collected|Prize pool|marked paid/);
  await expect(bov.page.getByTestId('ledger-totals')).toHaveCount(0);
  // Ann (paid) is told so; she does not see Bo or Cy's status either
  const av = await visit(browser, ann!);
  await go(av, `/t/${tid}/players`);
  await expect(av.page.getByTestId('my-buy-in')).toHaveText('You are paid up ($15).');
  // an outsider and a spectator see only the amount
  const out = await visit(browser, outsider);
  const spec = await visit(browser, null);
  for (const v of [out, spec]) {
    await go(v, `/t/${tid}/players`);
    await expect(v.page.getByText('$15 per player.')).toBeVisible();
    await expect(v.page.getByTestId('ledger-totals')).toHaveCount(0);
    await expect(v.page.getByTestId('my-buy-in')).toHaveCount(0);
  }
  // the audit tab hides the marks from everyone but directors
  await go(av, `/t/${tid}/audit`);
  await expect(av.page.getByText(/changed the buy-in/)).toBeVisible();
  expect(await deepText(av.page)).not.toMatch(/marked .* paid/);
  await go(d, `/t/${tid}/audit`);
  await expect(d.page.getByText(/marked Ann paid/)).toBeVisible();

  // Start warns about who has not paid, and never blocks
  await go(d, `/t/${tid}/players`);
  await d.page.getByRole('button', { name: 'Start tournament' }).click();
  await expect(d.page.getByTestId('start-unpaid')).toHaveText('2 of 3 have not paid.');
  await d.page.getByRole('button', { name: 'Yes, start' }).click();
  await expect(d.page.getByRole('status')).toHaveText('Tournament started.');
  // after the start the amount is fixed
  await expect(d.page.getByLabel(/Change the buy-in/)).toHaveCount(0);
  const late = await dir.db.rpc('set_buy_in', { p_tournament: tid, p_cents: 100 });
  expect(late.error).not.toBeNull();
});
