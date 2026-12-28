import { diff } from '@djwirzz/bracket-engine';
import { describe, expect, it } from 'vitest';
import { buildTournament, nextMatchFor, type BracketEntry, type Tournament } from './bracket.ts';
import { needsYou } from './matchstate.ts';
import type { Settings } from './settings.ts';
import type { RackRow, ReportRow } from './types.ts';

const settings = (raceTo: number): Settings => ({
  v: 1,
  config: { format: 'single-elimination', raceTo },
});
const field = (n: number): BracketEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${String(i + 1).padStart(2, '0')}`,
    personId: `p${String(i + 1).padStart(2, '0')}`,
    name: `Player ${String(i + 1)}`,
    seed: i + 1,
    withdrawn: false,
  }));

/** A small deterministic random generator so a failure can be replayed. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

interface World {
  entries: BracketEntry[];
  reports: ReportRow[];
  racks: RackRow[];
}

/** Plays one ready match to the end through the same rows the app stores. */
function playMatch(
  w: World,
  t: Tournament,
  key: string,
  rand: () => number,
  how: { confirm: boolean; messy: boolean },
): void {
  const card = t.matches.get(key);
  if (!card || !card.entries[0] || !card.entries[1]) throw new Error('not ready');
  const [a, b] = card.entries;
  const reporterEntry = rand() < 0.5 ? a : b;
  const person = w.entries.find((e) => e.id === reporterEntry)?.personId ?? '';
  const report: ReportRow = {
    matchKey: key,
    entryA: a,
    entryB: b,
    reporter: person,
    confirmed: false,
    disputed: false,
  };
  w.reports.push(report);
  let wonA = 0;
  let wonB = 0;
  let rackNo = 0;
  let serial = w.racks.length;
  const add = (winner: string): void => {
    rackNo += 1;
    serial += 1;
    w.racks.push({
      id: `r${String(serial)}`,
      matchKey: key,
      rackNo,
      winnerEntry: winner,
      createdAt: '2026-12-27T00:00:00Z',
      voided: false,
    });
  };
  while (wonA < card.raceTo && wonB < card.raceTo) {
    const winner = rand() < 0.5 ? a : b;
    if (how.messy && rand() < 0.3) {
      // A mistaken rack, voided, then the right one sent with the same number.
      add(winner === a ? b : a);
      const wrong = w.racks[w.racks.length - 1];
      if (wrong) wrong.voided = true;
      rackNo -= 1;
    }
    add(winner);
    if (winner === a) wonA += 1;
    else wonB += 1;
  }
  report.confirmed = how.confirm;
}

function playAll(
  n: number,
  raceTo: number,
  seed: number,
  messy: boolean,
): { w: World; t: Tournament } {
  const rand = rng(seed);
  const w: World = { entries: field(n), reports: [], racks: [] };
  let t = buildTournament(settings(raceTo), w.entries, w.reports, w.racks);
  for (let guard = 0; guard < 200 && !t.champion; guard++) {
    const ready = [...t.matches.values()].find(
      (m) => m.status === 'ready' && m.entries[0] && m.entries[1] && m.play !== 'confirmed',
    );
    if (!ready) break;
    const open = w.reports.find((r) => r.matchKey === ready.id);
    if (open) {
      open.confirmed = true; // a provisional one gets confirmed
    } else {
      // Leave it provisional once, check the bracket has not moved, then confirm.
      playMatch(w, t, ready.id, rand, { confirm: false, messy });
      const mid = buildTournament(settings(raceTo), w.entries, w.reports, w.racks);
      expect(mid.matches.get(ready.id)?.play).toBe('provisional');
      expect(mid.matches.get(ready.id)?.status).toBe('ready');
      const report = w.reports.find((r) => r.matchKey === ready.id);
      if (report) report.confirmed = true;
    }
    t = buildTournament(settings(raceTo), w.entries, w.reports, w.racks);
  }
  return { w, t };
}

describe('a whole tournament, played through the stored rows', () => {
  for (let n = 2; n <= 16; n++) {
    it(`${String(n)} players reach exactly one champion`, () => {
      for (const seed of [1, 2, 3]) {
        const { w, t } = playAll(n, 3, seed * 7 + n, seed === 3);
        expect(t.champion).not.toBeNull();
        // Single elimination without byes counted: n - 1 real matches, each confirmed once.
        const confirmed = [...t.matches.values()].filter((m) => m.play === 'confirmed');
        expect(confirmed).toHaveLength(n - 1);
        expect(new Set(w.reports.map((r) => r.matchKey)).size).toBe(w.reports.length);
        // Nobody who lost plays again, and the winner of every match was in it.
        const lost = new Set<string>();
        for (const round of t.rounds) {
          for (const m of round.matches) {
            const [x, y] = m.entries;
            if (!x || !y) continue;
            expect(lost.has(x)).toBe(false);
            expect(lost.has(y)).toBe(false);
            const view = t.views.get(m.id);
            if (view?.winner) {
              expect([x, y]).toContain(view.winner);
              lost.add(view.winner === x ? y : x);
            }
          }
        }
        expect(lost.has(t.champion?.id ?? '')).toBe(false);
      }
    });
  }
});

describe('provisional, disputed and reopened matches', () => {
  it('does not advance on a provisional result and lists it for the director', () => {
    const w: World = { entries: field(4), reports: [], racks: [] };
    let t = buildTournament(settings(2), w.entries, w.reports, w.racks);
    const first = [...t.matches.values()].find((m) => m.status === 'ready');
    if (!first) throw new Error('no ready match');
    playMatch(w, t, first.id, rng(5), { confirm: false, messy: false });
    t = buildTournament(settings(2), w.entries, w.reports, w.racks);
    expect(t.matches.get(first.id)?.play).toBe('provisional');
    expect(t.matches.get(first.id)?.winnerName).toBeNull();
    expect(needsYou(t.views)).toEqual([{ key: first.id, reason: 'toConfirm' }]);
    const report = w.reports[0];
    if (report) report.disputed = true;
    t = buildTournament(settings(2), w.entries, w.reports, w.racks);
    expect(needsYou(t.views)).toEqual([{ key: first.id, reason: 'disputed' }]);
  });

  it('finds the next match for a player, and none once they are out', () => {
    const { w, t } = playAll(4, 2, 11, false);
    const loser = w.entries.find((e) =>
      [...t.matches.values()].some(
        (m) => m.round === 1 && m.entries.includes(e.id) && t.views.get(m.id)?.winner !== e.id,
      ),
    );
    expect(loser).toBeDefined();
    expect(nextMatchFor(t, loser?.id ?? '')).toBeNull();
  });

  it('reopening an early match undoes the matches that followed it', () => {
    const { w, t } = playAll(8, 3, 21, false);
    const firstKey = t.rounds[0]?.matches[0]?.id ?? '';
    const reopened = w.reports.map((r) =>
      r.matchKey === firstKey ? { ...r, confirmed: false } : r,
    );
    const after = buildTournament(settings(3), w.entries, reopened, w.racks);
    const d = diff(t.state, after.state);
    expect(after.champion).toBeNull();
    expect(d.undone).toContain(firstKey);
    expect(d.changes.some((c) => c.kind === 'champion')).toBe(true);
  });

  it('ignores a rack sent out of order instead of crashing', () => {
    const w: World = { entries: field(2), reports: [], racks: [] };
    const t = buildTournament(settings(2), w.entries, [], []);
    const m = [...t.matches.values()][0];
    if (!m?.entries[0] || !m.entries[1]) throw new Error('no match');
    const reports: ReportRow[] = [
      {
        matchKey: m.id,
        entryA: m.entries[0],
        entryB: m.entries[1],
        reporter: 'p01',
        confirmed: false,
        disputed: false,
      },
    ];
    const racks: RackRow[] = [
      {
        id: 'x1',
        matchKey: m.id,
        rackNo: 2,
        winnerEntry: m.entries[0],
        createdAt: '2026-12-27T00:00:00Z',
        voided: false,
      },
    ];
    const after = buildTournament(settings(2), w.entries, reports, racks);
    expect(after.views.get(m.id)?.score).toEqual([0, 0]);
  });
});
