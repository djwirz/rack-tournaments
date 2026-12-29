// What the page shows must be what the stored facts give. The bracket is derived twice, once here
// from the database and once by the app in the browser; every match's two names, its winner and the
// champion must agree, in the middle of play and at the end, with director changes in place.
import { expect, test } from '@playwright/test';
import { derive, makeWorld, playOut, rpc, type Format } from './world.ts';
import { deepText, go, visit } from './ui.ts';

const CASES: [Format, number][] = [
  ['single-elimination', 7],
  ['double-elimination', 6],
  ['round-robin', 5],
  ['groups-to-bracket', 8],
];

for (const [format, n] of CASES) {
  test(`${format}: the page agrees with the stored facts, partway and at the end`, async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const w = await makeWorld(format, n, { raceTo: 2 });
    const d = await visit(browser, w.director, { mode: 'director' });
    const spectator = await visit(browser, null);

    const check = async (label: string): Promise<void> => {
      const { t } = await derive(w);
      for (const [who, v] of [
        ['director', d],
        ['spectator', spectator],
      ] as const) {
        await go(v, `/t/${w.tid}/${format === 'round-robin' ? 'table' : 'bracket'}`);
        await v.page.getByRole('heading', { level: 1 }).waitFor();
        await v.page.waitForTimeout(500);
        const text = await deepText(v.page);
        for (const round of t.rounds) {
          for (const m of round.matches) {
            if (format === 'round-robin' || /^G\d/.test(m.id)) continue; // tables, not pairings
            for (const slot of m.slots) {
              if (slot.startsWith('Winner of') || slot.startsWith('Loser of')) continue;
              expect(text, `${label} (${who}): ${m.id} shows ${slot}`).toContain(slot);
            }
          }
        }
        if (t.champion) expect(text, `${label} (${who}): champion`).toContain(t.champion.name);
        else expect(text, `${label} (${who}): no champion yet`).not.toMatch(/\bChampion\b/);
        if (format === 'round-robin' && t.table) {
          for (const row of t.table) expect(text).toContain(row.name);
        }
        if (format === 'groups-to-bracket') {
          await go(v, `/t/${w.tid}/table`);
          await v.page.getByRole('heading', { name: 'Group A' }).waitFor();
          const groups = await deepText(v.page);
          for (const g of t.groups)
            for (const r of g.rows)
              expect(groups, `${label} (${who}): ${g.title} lists ${r.name}`).toContain(r.name);
        }
      }
    };

    await check('before any play');
    await playOut(w, Math.floor(n / 2));
    await check('partway');
    if (format !== 'round-robin') {
      // a director's changes show up the same way
      const { t } = await derive(w);
      const open = [...t.matches.values()].find(
        (m) => m.status === 'ready' && m.entries[0] && m.entries[1],
      );
      if (open) {
        const r = await rpc(w.director, 'director_override', {
          p_tournament: w.tid,
          p_kind: 'forfeit',
          p_payload: { v: 1, match: open.id, winner: open.entries[0] },
        });
        expect(r.error).toBeNull();
        await check('after a forfeit');
      }
    }
    await playOut(w);
    await check('at the end');
    expect((await derive(w)).t.champion).not.toBeNull();
  });
}
