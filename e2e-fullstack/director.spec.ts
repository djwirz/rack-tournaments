// Director tools in a real browser, each shown as a diff before saving, checked against the database.
import { expect, test } from '@playwright/test';
import { makePerson, sql } from './support.ts';
import { derive, makeWorld, playMatch, rpc } from './world.ts';
import { deepText, go, visit } from './ui.ts';

const diff = (page: import('@playwright/test').Page) =>
  page.getByRole('group', { name: 'What this would change' });

test('director tools on a single-elimination bracket: diff first, saved, audited, taken back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const w = await makeWorld('single-elimination', 8, { raceTo: 2 });
  const d = await visit(browser, w.director, { mode: 'director' });
  const name = (id: string): string => w.personOfEntry.get(id)!.name;
  const before = JSON.stringify((await derive(w)).t.state);
  await go(d, `/t/${w.tid}/director`);

  // Withdraw: the diff comes first and nothing is stored until Save.
  const out = w.players[2]!;
  await d.page.getByLabel('Who is out?').selectOption({ label: out.name });
  await expect(diff(d.page)).toBeVisible();
  expect(sql(`select count(*) from public.overrides where tournament_id = '${w.tid}'`)[0]![0]).toBe(
    '0',
  );
  await diff(d.page).getByRole('button', { name: 'Save this change' }).click();
  await expect(d.page.getByRole('status').filter({ hasText: 'Saved:' })).toBeVisible();
  await expect(d.page.getByRole('region', { name: 'Changes made' })).toContainText(
    `${out.name} withdraws`,
  );
  expect(
    sql(
      `select count(*) from public.overrides where tournament_id = '${w.tid}' and kind = 'withdraw'`,
    )[0]![0],
  ).toBe('1');

  // Taking it back shows a diff too, and restores the bracket exactly.
  await d.page
    .getByRole('region', { name: 'Changes made' })
    .getByRole('button', { name: 'Take this back' })
    .click();
  await expect(diff(d.page)).toBeVisible();
  await diff(d.page).getByRole('button', { name: 'Save this change' }).click();
  await expect(d.page.getByText('Change taken back.')).toBeVisible();
  expect(JSON.stringify((await derive(w)).t.state)).toBe(before);

  // Forfeit.
  const { t } = await derive(w);
  const r1 = t.rounds[0]!.matches;
  const first = r1[0]!;
  await d.page.getByLabel('What happened?').selectOption('forfeit');
  await d.page
    .getByLabel('Which match?')
    .selectOption({ label: `${first.slots[0]} vs ${first.slots[1]}` });
  await d.page.getByLabel('Who wins?').selectOption({ label: first.slots[1] });
  await expect(diff(d.page)).toContainText(first.slots[1]);
  await diff(d.page).getByRole('button', { name: 'Save this change' }).click();
  await expect(d.page.getByRole('status').filter({ hasText: 'Saved:' })).toBeVisible();
  expect((await derive(w)).t.matches.get(first.id)!.forfeit).toBe(true);

  // A shorter match: the length decides when it is won (this broke before; see the report).
  const second = r1[1]!;
  await d.page.getByLabel('What happened?').selectOption('length');
  await d.page
    .getByLabel('Which match?')
    .selectOption({ label: `${second.slots[0]} vs ${second.slots[1]}` });
  await d.page.getByLabel('First to how many games?').fill('1');
  await diff(d.page).getByRole('button', { name: 'Save this change' }).click();
  await expect(d.page.getByRole('status').filter({ hasText: 'Saved:' })).toBeVisible();
  const [ea, eb] = (await derive(w)).t.matches.get(second.id)!.entries as [string, string];
  const errs = await playMatch(w, second.id, ea, eb, { winner: ea, raceTo: 1 });
  expect(errs).toEqual([]);
  expect((await derive(w)).t.matches.get(second.id)!.status).toBe('complete');
  await go(d, `/t/${w.tid}/match/${second.id}`);
  await expect(d.page.getByText(`Final: ${name(ea)} won.`)).toBeVisible();

  // A deadline.
  await go(d, `/t/${w.tid}/director`);
  const third = (await derive(w)).t.rounds[0]!.matches[2]!;
  await d.page.getByLabel('What happened?').selectOption('deadline');
  await d.page
    .getByLabel('Which match?')
    .selectOption({ label: `${third.slots[0]} vs ${third.slots[1]}` });
  await d.page.getByLabel('Due by').fill('2027-03-01T20:00');
  await diff(d.page).getByRole('button', { name: 'Save this change' }).click();
  await expect(d.page.getByRole('status').filter({ hasText: 'Saved:' })).toBeVisible();
  expect((await derive(w)).t.matches.get(third.id)!.due).not.toBeNull();

  // Replace a player: same place in the bracket, new person.
  const newcomer = await makePerson('Newcomer');
  const fourth = w.players[7]!;
  await d.page.reload();
  await d.page.getByLabel('What happened?').selectOption('replace');
  await d.page.getByLabel('Who is being replaced?').selectOption({ label: fourth.name });
  await d.page.getByLabel('Who takes their place?').selectOption({ label: 'Newcomer' });
  await d.page.getByRole('button', { name: 'Replace this player' }).click();
  await expect(d.page.getByText('Player replaced.')).toBeVisible();
  expect(
    sql(`select person_id from public.entries where id = '${w.entryOf.get(fourth.id)!}'`)[0]![0],
  ).toBe(newcomer.id);

  // A co-director can then act too.
  const co = await makePerson('Casey Co', { director: true });
  await d.page.reload();
  await d.page.getByLabel('What happened?').selectOption('codirector');
  await d.page.getByLabel('Who?').selectOption({ label: 'Casey Co' });
  await d.page.getByRole('button', { name: 'Add co-director' }).click();
  await expect(d.page.getByText('Co-director added.')).toBeVisible();
  const cd = await visit(browser, co, { mode: 'director' });
  await go(cd, `/t/${w.tid}/director`);
  await expect(cd.page.getByRole('heading', { name: 'Change the tournament' })).toBeVisible();

  // The Audit tab: plain sentences, names not numbers, never a phone-like digit run.
  await go(d, `/t/${w.tid}/audit`);
  await expect(d.page.getByText('withdraws').first()).toBeVisible();
  const text = await deepText(d.page);
  expect(text).toMatch(/withdraws|took back|forfeit/);
  expect(text.replace(/\d{1,2}\/\d{1,2}\/\d{2,4}, \d{1,2}:\d{2}:\d{2}\s?[AP]M/g, '')).not.toMatch(
    /\d{9,}/,
  );
  const rows = sql(
    `select coalesce(old::text,'') || coalesce(new::text,'') from public.audit_log where tournament_id = '${w.tid}'`,
  );
  // ids are uuids, whose last group can hold ten digits by chance; strip them like the other specs do
  for (const [r] of rows)
    expect(
      (r ?? '')
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '')
        .replace(/"due": \d+/g, ''),
    ).not.toMatch(/\d{10,}/);

  // A player never sees the tools, and the database would refuse them anyway.
  const pv = await visit(browser, w.players[0]!);
  await go(pv, `/t/${w.tid}/director`);
  await expect(pv.page.getByRole('heading', { name: 'Change the tournament' })).toHaveCount(0);
  await expect(
    pv.page.getByRole('navigation', { name: 'Tournament' }).getByRole('link', { name: 'Director' }),
  ).toHaveCount(0);
  void rpc;
});
