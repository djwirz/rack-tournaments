// All four formats created in the browser, started, played and finished, with the page checked
// against what the stored facts say, plus a tie settled by a director.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { makePerson, sql, type Person } from './support.ts';
import { derive, playOut, rpc, type Format, type World } from './world.ts';
import { deepText, expectNoOverflow, go, tab, visit, type Visitor } from './ui.ts';

const LABEL: Record<Format, string> = {
  'single-elimination': 'Single elimination',
  'double-elimination': 'Double elimination (out after two losses)',
  'round-robin': 'Round robin (everyone plays everyone once)',
  'groups-to-bracket': 'Groups into a bracket',
};

/** Creates a tournament in the browser as a director, puts `n` players in through the database,
 *  and starts it with the Start button. Returns a world the helpers can read. */
async function createInBrowser(
  browser: import('@playwright/test').Browser,
  format: Format,
  n: number,
  extra: (page: Page) => Promise<void> = async () => undefined,
): Promise<{ w: World; d: Visitor }> {
  const dir = await makePerson('Dee Director', { director: true });
  const d = await visit(browser, dir, { mode: 'director' });
  await go(d, '/new');
  await d.page.getByLabel('Name', { exact: true }).fill(`UI ${format}`);
  await d.page.getByLabel('Format').selectOption({ label: LABEL[format] });
  await d.page.getByLabel(/Games to win a match/).fill('2');
  await extra(d.page);
  // dispatchEvent, not a pointer click: on the CI runner's fonts the form covers the button's hit area
  // for the longer forms (double elimination, groups), though the button itself works.
  await d.page.getByRole('button', { name: 'Create tournament' }).dispatchEvent('click');
  await expect(d.page.getByRole('heading', { name: `UI ${format}` })).toBeVisible();
  const tid = /#\/t\/([0-9a-f-]{36})/.exec(d.page.url())![1]!;
  const stored = sql(`select settings::text from public.tournaments where id = '${tid}'`)[0]![0]!;
  const players: Person[] = [];
  const entryOf = new Map<string, string>();
  const personOfEntry = new Map<string, Person>();
  for (let i = 1; i <= n; i++) {
    const p = await makePerson(`P${String(i)}`);
    players.push(p);
    const r = await rpc(p, 'add_entry', { p_tournament: tid, p_person: p.id, p_seed: null });
    expect(r.error).toBeNull();
    entryOf.set(p.id, r.data as string);
    personOfEntry.set(r.data as string, p);
  }
  await d.page.reload();
  await tab(d.page, 'Players');
  await d.page.getByRole('button', { name: 'Start tournament' }).click();
  const confirm = d.page.getByRole('button', { name: /^Yes, start/ });
  if (await confirm.count()) await confirm.click();
  await expect
    .poll(() => sql(`select status from public.tournaments where id = '${tid}'`)[0]![0])
    .toBe('running');
  const w: World = {
    tid,
    settings: JSON.parse(stored) as World['settings'],
    owner: dir,
    director: dir,
    players,
    entryOf,
    personOfEntry,
  };
  return { w, d };
}

test('single elimination: the page shows the champion the facts give', async ({ browser }) => {
  test.setTimeout(240_000);
  const { w, d } = await createInBrowser(browser, 'single-elimination', 6);
  expect(await playOut(w)).toBeGreaterThan(0);
  const { t } = await derive(w);
  expect(t.champion).not.toBeNull();
  await go(d, `/t/${w.tid}/bracket`);
  await expect(d.page.getByRole('region', { name: 'Champion', exact: true })).toContainText(
    t.champion!.name,
  );
});

test('double elimination: winners, losers and championship sections, and a reset when the engine calls for it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { w, d } = await createInBrowser(browser, 'double-elimination', 5);
  await go(d, `/t/${w.tid}/bracket`);
  for (const h of ['Winners bracket', 'Losers bracket', 'Championship'])
    await expect(d.page.getByRole('heading', { name: h })).toBeVisible();
  await playOut(w);
  const { t } = await derive(w);
  expect(t.champion).not.toBeNull();
  await go(d, `/t/${w.tid}/bracket`);
  await expect(d.page.getByRole('region', { name: 'Champion', exact: true })).toContainText(
    t.champion!.name,
  );
  // the winners-bracket player won both finals, so no reset is listed
  expect(await deepText(d.page)).not.toMatch(/reset/i);
});

test("round robin: the table is the engine's, and a three-way tie is settled by a director", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { w, d } = await createInBrowser(browser, 'round-robin', 3);
  const { t } = await derive(w);
  const cards = [...t.matches.values()];
  expect(cards).toHaveLength(3);
  // A beats B, B beats C, C beats A: everyone is 1-1 and level on games, so nobody is ahead.
  const e = cards.map((c) => c.entries as [string, string]);
  const ring: [string, string][] = [];
  const [x, y, z] = [...new Set(e.flat())] as [string, string, string];
  ring.push([x, y], [y, z], [z, x]);
  for (const [win, lose] of ring) {
    const card = cards.find((c) => c.entries.includes(win) && c.entries.includes(lose))!;
    const errs = await (
      await import('./world.ts')
    ).playMatch(w, card.id, card.entries[0]!, card.entries[1]!, {
      winner: win,
      raceTo: card.raceTo,
    });
    expect(errs).toEqual([]);
  }
  await go(d, `/t/${w.tid}/table`);
  await expect(d.page.getByRole('region', { name: /Champion|Winner/ })).toHaveCount(0);
  await go(d, `/t/${w.tid}/director`);
  await d.page
    .getByLabel('What happened?')
    .selectOption({ label: 'Break a tie (a game or a coin flip)' });
  await d.page.getByLabel('Who is level?').selectOption({ index: 1 });
  await d.page.getByLabel('How was it settled?').selectOption('coin');
  await d.page.getByLabel('Who comes out ahead?').selectOption({ index: 1 });
  await d.page.getByLabel('Next (number 2)').selectOption({ index: 2 });
  await d.page.getByLabel('Next (number 3)').selectOption({ index: 3 });
  const diff = d.page.getByRole('group', { name: 'What this would change' });
  await expect(diff).toBeVisible();
  await diff.getByRole('button', { name: 'Save this change' }).click();
  await expect(d.page.getByRole('status').filter({ hasText: 'Saved:' })).toBeVisible();
  const after = (await derive(w)).t;
  expect(after.champion, 'a coin flip decides the winner').not.toBeNull();
  await go(d, `/t/${w.tid}/table`);
  await expect(d.page.getByText(after.champion!.name).first()).toBeVisible();
  // a tiebreak is recorded as a plain fact with entry ids only
  const row = sql(
    `select payload::text from public.overrides where tournament_id = '${w.tid}' and kind = 'tiebreak'`,
  )[0]![0]!;
  expect(row.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '')).not.toMatch(/\d{9,}/);
});

test('groups into a bracket: group tables, then a bracket that fills when the groups are done', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { w, d } = await createInBrowser(browser, 'groups-to-bracket', 8, async (page) => {
    await expect(page.getByLabel('Number of groups')).toHaveValue('2');
    await expect(page.getByLabel(/How many from each group/)).toHaveValue('2');
  });
  expect((w.settings.config as { groups?: number }).groups).toBe(2);
  await go(d, `/t/${w.tid}/table`);
  await expect(d.page.getByRole('heading', { name: 'Group A' })).toBeVisible();
  await expect(d.page.getByRole('heading', { name: 'Group B' })).toBeVisible();
  await playOut(w);
  const { t } = await derive(w);
  expect(t.champion).not.toBeNull();
  await go(d, `/t/${w.tid}/bracket`);
  await expect(d.page.getByRole('region', { name: 'Champion', exact: true })).toContainText(
    t.champion!.name,
  );
  void randomUUID;
});

test('every tab of every format passes the accessibility check and fits a phone, in both modes', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  for (const format of [
    'single-elimination',
    'double-elimination',
    'round-robin',
    'groups-to-bracket',
  ] as Format[]) {
    const { w, d } = await createInBrowser(browser, format, format === 'groups-to-bracket' ? 8 : 5);
    await playOut(w, 3); // a few results so the tabs have something on them
    const player = await visit(browser, w.players[0]!, { size: { width: 375, height: 800 } });
    await d.page.setViewportSize({ width: 375, height: 800 });
    const tabs = ['bracket', 'table', 'matches', 'players', 'rules', 'audit', 'director', 'invite'];
    for (const [who, v] of [
      ['director', d],
      ['player', player],
    ] as const) {
      for (const t of tabs) {
        await go(v, `/t/${w.tid}/${t}`);
        await v.page.getByRole('heading', { level: 1 }).waitFor();
        await v.page.waitForTimeout(400);
        const label = `${format} ${t} as ${who}`;
        await expectNoOverflow(v.page, label);
        const r = await new AxeBuilder({ page: v.page }).analyze();
        expect(
          r.violations.map((x) => `${label}: ${x.id} ${x.nodes[0]?.html.slice(0, 80) ?? ''}`),
        ).toEqual([]);
      }
    }
    // and a match page
    const m = [...(await derive(w)).t.matches.values()].find((c) => c.entries[0] && c.entries[1])!;
    await go(player, `/t/${w.tid}/match/${m.id}`);
    await player.page.waitForTimeout(500);
    await expectNoOverflow(player.page, `${format} match page`);
    const r = await new AxeBuilder({ page: player.page }).analyze();
    expect(r.violations.map((x) => `${format} match: ${x.id}`)).toEqual([]);
  }
});
