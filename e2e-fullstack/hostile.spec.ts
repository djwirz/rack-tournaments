// A player who is not in a match reports it anyway (a mistake or a prank). The database accepts the
// report (it does not know the bracket, ADR 0005), so the app must ignore it and a director must be
// able to clear it.
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { derive, makeWorld, rpc } from './world.ts';
import { go, visit } from './ui.ts';

test('two players report a match they are not in: it does not count, and a director clears it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const w = await makeWorld('single-elimination', 8, { raceTo: 1 });
  const { t } = await derive(w);
  const m = t.rounds[0]!.matches[0]!;
  const others = w.players.filter((p) => !m.entries.includes(w.entryOf.get(p.id)!));
  const [x, y] = [others[0]!, others[1]!];
  const [ex, ey] = [w.entryOf.get(x.id)!, w.entryOf.get(y.id)!];
  expect(
    (
      await rpc(x, 'report_rack', {
        p_rack: randomUUID(),
        p_tournament: w.tid,
        p_match_key: m.id,
        p_entry_a: ex,
        p_entry_b: ey,
        p_rack_no: 1,
        p_winner: ex,
      })
    ).error,
  ).toBeNull();
  expect(
    (await rpc(y, 'confirm_match', { p_tournament: w.tid, p_match_key: m.id })).error,
  ).toBeNull();

  // the bracket does not count it
  const after = (await derive(w)).t.matches.get(m.id)!;
  expect(after.misreported).toBe(true);
  expect(after.status).toBe('ready');
  expect(after.play).toBe('none');

  // a real player of that match is told, and cannot score
  const [pa] = m.entries.map((e) => w.personOfEntry.get(e!)!) as [typeof x];
  const pv = await visit(browser, pa);
  await go(pv, `/t/${w.tid}/match/${m.id}`);
  await expect(pv.page.getByRole('alert').first()).toContainText('other players');
  await expect(pv.page.getByRole('button', { name: 'Clear this result' })).toHaveCount(0);
  await expect(pv.page.getByRole('button', { name: /won the rack/, disabled: false })).toHaveCount(
    0,
  );

  // the director sees it in Needs you, and clears it
  const d = await visit(browser, w.director, { mode: 'director' });
  await go(d, `/t/${w.tid}/matches`);
  await expect(d.page.getByRole('region', { name: 'Needs you' })).toContainText('other players');
  await d.page.getByRole('region', { name: 'Needs you' }).getByRole('link').first().click();
  await d.page.getByRole('button', { name: 'Clear this result' }).click();
  await expect(d.page.getByText('The result was cleared.')).toBeVisible();
  expect((await derive(w)).t.matches.get(m.id)!.misreported).toBe(false);

  // now the real players can play it, in the browser
  await go(pv, `/t/${w.tid}/match/${m.id}`);
  await pv.page.getByRole('button', { name: new RegExp(`${pa.name} won the rack`) }).click();
  await expect(pv.page.getByText('Waiting for the other player to confirm.')).toBeVisible();
  const audit = await d.page.context().newPage();
  void audit;
});
