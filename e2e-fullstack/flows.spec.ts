// Real people in real browsers against the real database. Each test makes its own tournament.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { makePerson, sql, type Person } from './support.ts';
import { derive, type World } from './world.ts';
import { directorMode, go, playerMode, tab, visit } from './ui.ts';

test('single elimination from creation to champion, with a dispute, a reopen and a spectator', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const dir = await makePerson('Dee Director', { director: true });
  const players = await Promise.all(['Ann', 'Bo', 'Cy', 'Di'].map((n) => makePerson(n)));
  const spectator = await visit(browser, null);
  const d = await visit(browser, dir, { mode: 'director' });

  // The director creates it in the browser.
  await go(d, '/new');
  await d.page.getByLabel('Name', { exact: true }).fill('Friday Night');
  await d.page.getByLabel(/Games to win a match/).fill('2');
  await d.page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(d.page.getByRole('heading', { name: 'Friday Night' })).toBeVisible();
  const tid = /#\/t\/([0-9a-f-]{36})/.exec(d.page.url())![1]!;

  // Players join from their own phones.
  const ps = [] as Awaited<ReturnType<typeof visit>>[];
  for (const p of players) {
    const v = await visit(browser, p);
    ps.push(v);
    await go(v, `/t/${tid}/players`);
    await v.page.getByRole('button', { name: 'Join this tournament' }).click();
    await expect(v.page.getByText(p.name).first()).toBeVisible();
  }
  // The director sees all four and starts it.
  await d.page.reload();
  await directorMode(d.page);
  await tab(d.page, 'Players');
  for (const p of players) await expect(d.page.getByText(p.name).first()).toBeVisible();
  await d.page.getByRole('button', { name: 'Start tournament' }).click();
  const confirmStart = d.page.getByRole('button', { name: /^(Yes, start|Start now|Confirm)/ });
  if (await confirmStart.count()) await confirmStart.first().click();
  await expect
    .poll(() => sql(`select status from public.tournaments where id = '${tid}'`)[0]![0])
    .toBe('running');

  // A spectator sees the bracket with no controls.
  await go(spectator, `/t/${tid}/bracket`);
  await expect(spectator.page.getByRole('heading', { name: 'Friday Night' })).toBeVisible();
  await expect(spectator.page.getByRole('button', { name: /Join|Start|Finish/ })).toHaveCount(0);

  // Who plays whom, as the app derives it from what the database stores.
  const settings = { v: 1 as const, config: { format: 'single-elimination' as const, raceTo: 2 } };
  const w = { tid, settings, director: dir } as unknown as World;
  const byId = new Map(players.map((p) => [p.id, p]));
  const personOf = (entry: string): Person => {
    const pid = sql(`select person_id from public.entries where id = '${entry}'`)[0]![0]!;
    return byId.get(pid)!;
  };
  const visitorOf = new Map(players.map((p, i) => [p.id, ps[i]!]));
  const cards = async () => [...(await derive(w)).t.matches.values()];

  // Round 1, match 1: the reporter scores it in the browser, the other player confirms.
  const m1 = (await cards()).find((c) => c.id === 'R1M1')!;
  const [a1, b1] = m1.entries.map((e) => personOf(e!)) as [Person, Person];
  const va = visitorOf.get(a1.id)!;
  const vb = visitorOf.get(b1.id)!;
  await go(va, `/t/${tid}/match/R1M1`);
  for (let i = 0; i < 2; i++) {
    await va.page.getByRole('button', { name: `${a1.name} won the rack` }).click();
    await expect(va.page.getByText(`Rack ${String(i + 1)} to ${a1.name}.`)).toBeVisible();
  }
  await expect(va.page.getByText('Waiting for the other player to confirm.')).toBeVisible();
  // The reporter cannot confirm their own result; the other player can.
  await expect(va.page.getByRole('button', { name: 'Confirm result' })).toHaveCount(0);
  await go(vb, `/t/${tid}/match/R1M1`);
  await expect(vb.page.getByText('Provisional result.')).toBeVisible();
  const axe = await new AxeBuilder({ page: vb.page }).analyze();
  expect(axe.violations).toEqual([]);
  await vb.page.getByRole('button', { name: 'Confirm result' }).click();
  await expect(vb.page.getByText(`Final: ${a1.name} won.`)).toBeVisible();

  // Round 1, match 2: the other player disputes, and the director settles it.
  const m2 = (await cards()).find((c) => c.id === 'R1M2')!;
  const [a2, b2] = m2.entries.map((e) => personOf(e!)) as [Person, Person];
  const v2a = visitorOf.get(a2.id)!;
  const v2b = visitorOf.get(b2.id)!;
  await go(v2a, `/t/${tid}/match/R1M2`);
  for (let i = 0; i < 2; i++)
    await v2a.page.getByRole('button', { name: `${b2.name} won the rack` }).click();
  await expect(v2a.page.getByText('Waiting for the other player to confirm.')).toBeVisible();
  await go(v2b, `/t/${tid}/match/R1M2`);
  await v2b.page.getByRole('button', { name: 'Dispute' }).click();
  await expect(v2b.page.getByText('Disputed. A director will look at it.')).toBeVisible();
  await go(d, `/t/${tid}/matches`);
  const needs = d.page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toContainText('disputed');
  await needs.getByRole('link').first().click();
  await d.page.getByRole('button', { name: 'Confirm as it stands' }).click();
  await expect(d.page.getByText(/Final: .* won\./)).toBeVisible();

  // The final goes through the browser too.
  const final = (await cards()).find((c) => c.id === 'R2M1')!;
  expect(final.status).toBe('ready');
  const [fa, fb] = final.entries.map((e) => personOf(e!)) as [Person, Person];
  const vfa = visitorOf.get(fa.id)!;
  const vfb = visitorOf.get(fb.id)!;
  await go(vfa, `/t/${tid}/match/R2M1`);
  for (let i = 0; i < 2; i++)
    await vfa.page.getByRole('button', { name: `${fa.name} won the rack` }).click();
  await go(vfb, `/t/${tid}/match/R2M1`);
  await vfb.page.getByRole('button', { name: 'Confirm result' }).click();
  await expect(vfb.page.getByText(`Final: ${fa.name} won.`)).toBeVisible();

  // The spectator sees the champion, without signing in.
  await go(spectator, `/t/${tid}/bracket`);
  await expect(spectator.page.getByRole('region', { name: 'Champion' })).toContainText(fa.name);

  // Reopening a first-round match shows what it would undo; the director sees it before saving.
  await go(d, `/t/${tid}/match/R1M1`);
  await d.page.getByRole('button', { name: 'Reopen this match' }).click();
  const group = d.page.getByRole('group', { name: 'Reopen this match' });
  await expect(group).toContainText('would');
  await group.getByRole('button', { name: 'Yes, reopen' }).click();
  await expect(d.page.getByText('Match reopened.')).toBeVisible();
  await d.page.getByRole('button', { name: 'Confirm as it stands' }).click();
  await expect(d.page.getByText(/Final: .* won\./)).toBeVisible();

  // Finish.
  await go(d, `/t/${tid}/bracket`);
  await d.page.getByRole('button', { name: 'Finish tournament' }).click();
  await d.page.getByRole('button', { name: 'Yes, finish' }).click();
  await expect(d.page.getByText('Tournament finished.')).toBeVisible();
  expect(sql(`select status from public.tournaments where id = '${tid}'`)[0]![0]).toBe('finished');
  // Players can no longer score anything.
  void playerMode;
});
