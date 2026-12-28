import { describe, expect, it } from 'vitest';
import { buildTournament, previewChange, type BracketEntry, type Tournament } from './bracket.ts';
import { diffWords } from './diffwords.ts';
import { describeChange, toPayload, type NewOverride, type OverrideRow } from './overrides.ts';
import { buildSettings, readSettings, type Settings } from './settings.ts';
import type { RackRow, ReportRow } from './types.ts';

const settings: Settings = { v: 1, config: { format: 'round-robin', raceTo: 3 } };
const NOW = Date.parse('2026-12-28T12:00:00Z');
const field = (n: number): BracketEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${String(i + 1).padStart(2, '0')}`,
    personId: `p${String(i + 1).padStart(2, '0')}`,
    name: `Player ${String(i + 1)}`,
    seed: i + 1,
    withdrawn: false,
  }));
const namer = { entry: (id: string) => id.replace('e', 'Player '), match: (k: string) => k };

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

let serial = 0;
const row = (c: NewOverride): OverrideRow => {
  const at = serial++;
  return {
    id: `o${String(at)}`,
    kind: c.kind,
    payload: toPayload(c),
    createdBy: 'd',
    createdAt: `2026-12-28T00:${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}Z`,
    revertedAt: null,
  };
};

interface Played {
  entries: BracketEntry[];
  reports: ReportRow[];
  racks: RackRow[];
  rows: OverrideRow[];
  t: Tournament;
}

/** Plays every match of a round robin with random results, forfeits and withdrawals. */
function play(n: number, seed: number, raceTo = 2): Played {
  const rand = rng(seed);
  const s: Settings = { v: 1, config: { format: 'round-robin', raceTo } };
  const entries = field(n);
  const reports: ReportRow[] = [];
  const racks: RackRow[] = [];
  const rows: OverrideRow[] = [];
  let t = buildTournament(s, entries, reports, racks, rows, NOW);
  for (let guard = 0; guard < 400; guard++) {
    const ready = [...t.matches.values()].find(
      (m) => m.status === 'ready' && m.entries[0] && m.entries[1] && m.play !== 'confirmed',
    );
    if (!ready?.entries[0] || !ready.entries[1]) break;
    const [a, b] = ready.entries;
    const roll = rand();
    const live = entries.filter((e) => !t.withdrawn.has(e.id));
    if (roll < 0.04 && live.length > 2) {
      const out = live[Math.floor(rand() * live.length)];
      if (out) rows.push(row({ kind: 'withdraw', entrant: out.id }));
    } else if (roll < 0.12) {
      rows.push(row({ kind: 'forfeit', match: ready.id, winner: rand() < 0.5 ? a : b }));
    } else {
      reports.push({
        matchKey: ready.id,
        entryA: a,
        entryB: b,
        reporter: 'x',
        confirmed: true,
        disputed: false,
      });
      const [w, l] = rand() < 0.5 ? [a, b] : [b, a];
      const lost = Math.floor(rand() * raceTo);
      const order = [...Array<string>(raceTo - 1).fill(w), ...Array<string>(lost).fill(l)];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j] as string, order[i] as string];
      }
      order.push(w);
      order.forEach((winnerEntry, i) => {
        racks.push({
          id: `r${ready.id}${String(i)}`,
          matchKey: ready.id,
          rackNo: i + 1,
          winnerEntry,
          createdAt: '2026-12-28T00:00:00Z',
          voided: false,
        });
      });
    }
    t = buildTournament(s, entries, reports, racks, rows, NOW);
  }
  return { entries, reports, racks, rows, t };
}

const groupsOf = (t: Tournament): string[][] => {
  const by = new Map<number, string[]>();
  for (const r of t.table ?? []) {
    if (r.enginePlace !== null) by.set(r.enginePlace, [...(by.get(r.enginePlace) ?? []), r.entry]);
  }
  return [...by.values()].filter((g) => g.length > 1);
};

describe('round robin settings', () => {
  it('builds the engine config with the chosen race length and no third place', () => {
    const r = buildSettings({
      name: 'League',
      format: 'round-robin',
      raceTo: '4',
      byRound: '',
      thirdPlace: true,
    });
    expect(r).toEqual({
      ok: true,
      name: 'League',
      settings: { v: 1, config: { format: 'round-robin', raceTo: 4 } },
    });
    expect(
      readSettings({ v: 1, config: { format: 'round-robin', raceTo: 4 } })?.config.format,
    ).toBe('round-robin');
  });

  it('still has no default race length', () => {
    expect(
      buildSettings({
        name: 'x',
        format: 'round-robin',
        raceTo: '',
        byRound: '',
        thirdPlace: false,
      }).ok,
    ).toBe(false);
  });
});

describe('a round robin on whole fields', () => {
  let tiesSeen = 0;
  for (let n = 2; n <= 12; n++) {
    it(`${String(n)} players: everyone plays everyone once and the table adds up`, () => {
      for (const seed of [1, 7, 19, 31, 58, 77]) {
        const { entries, t } = play(n, seed * 13 + n);
        const label = `n=${String(n)} seed=${String(seed)}`;
        const pairs = new Set<string>();
        for (const r of t.rounds) {
          const inRound = new Set<string>();
          for (const m of r.matches) {
            const [a, b] = m.entries;
            if (!a || !b) throw new Error(`${label}: a round robin match has an empty place`);
            pairs.add([a, b].sort().join('|'));
            expect(inRound.has(a) || inRound.has(b), label).toBe(false);
            inRound.add(a).add(b);
          }
        }
        expect(pairs.size, label).toBe((n * (n - 1)) / 2);
        const all = [...t.matches.values()];
        expect(
          all.every((m) => m.status === 'complete'),
          label,
        ).toBe(true);
        const table = t.table ?? [];
        expect(table).toHaveLength(n);
        expect(
          table.reduce((s, r) => s + r.wins, 0),
          label,
        ).toBe(all.length);
        expect(
          table.reduce((s, r) => s + r.losses, 0),
          label,
        ).toBe(all.length);
        expect(
          table.reduce((s, r) => s + r.gamesWon, 0),
          label,
        ).toBe(table.reduce((s, r) => s + r.gamesLost, 0));
        expect(
          table.reduce((s, r) => s + r.gameDifference, 0),
          label,
        ).toBe(0);
        for (const r of table) {
          expect(r.played, label).toBe(n - 1);
          expect(r.wins + r.losses, label).toBe(n - 1);
        }
        // Best first, and places never go backwards.
        const places = table.map((r) => r.place ?? 0);
        expect(
          [...places].sort((a, b) => a - b),
          label,
        ).toEqual(places);
        expect(entries.some((e) => e.id === table[0]?.entry)).toBe(true);
        // With no tiebreak recorded nobody is split, and the winner needs a sole leader.
        const leaders = table.filter((r) => r.place === 1);
        expect(t.champion !== null, label).toBe(leaders.length === 1);
        tiesSeen += groupsOf(t).length;
      }
    });
  }

  it('ties are split only by recorded tiebreaks, and taking one back restores the table', () => {
    let checked = 0;
    for (let n = 3; n <= 12; n++) {
      for (const seed of [2, 5, 8, 13, 21, 34]) {
        const { entries, reports, racks, rows, t } = play(n, seed * 17 + n, 2);
        const groups = groupsOf(t);
        if (groups.length === 0) continue;
        const rand = rng(seed + n);
        const added: OverrideRow[] = groups.map((g) => {
          const order = [...g].sort(() => rand() - 0.5);
          return row({ kind: 'tiebreak', entrants: order, how: rand() < 0.5 ? 'game' : 'coin' });
        });
        const s: Settings = { v: 1, config: { format: 'round-robin', raceTo: 2 } };
        const after = buildTournament(s, entries, reports, racks, [...rows, ...added], NOW);
        const before = t.table ?? [];
        const now = after.table ?? [];
        // The engine's numbers are untouched.
        for (const b of before) {
          const a = now.find((r) => r.entry === b.entry);
          expect([a?.wins, a?.losses, a?.gamesWon, a?.gamesLost, a?.enginePlace]).toEqual([
            b.wins,
            b.losses,
            b.gamesWon,
            b.gamesLost,
            b.enginePlace,
          ]);
        }
        // Each group follows its recorded order, in the places the group held.
        added.forEach((o, i) => {
          const g = groups[i] ?? [];
          const top = Math.min(...g.map((id) => before.find((r) => r.entry === id)?.place ?? 0));
          const order = (o.payload['entrants'] as string[]).slice();
          order.forEach((id, k) => {
            const r = now.find((x) => x.entry === id);
            expect(r?.place).toBe(top + k);
            expect(r?.tied).toBe(false);
          });
        });
        expect(now.some((r) => r.tied)).toBe(false);
        expect(new Set(now.map((r) => r.place)).size).toBe(n);
        // Entries that were not level keep their place and position.
        const level = new Set(groups.flat());
        for (const b of before.filter((r) => !level.has(r.entry))) {
          expect(now.find((r) => r.entry === b.entry)?.place).toBe(b.place);
        }
        // Take the last one back and the table is the same as without it.
        const last = added[added.length - 1];
        if (!last) continue;
        const kept = [...rows, ...added.slice(0, -1)];
        const p = previewChange(s, entries, reports, racks, [...rows, ...added], {
          revert: last.id,
        });
        const expected = buildTournament(s, entries, reports, racks, kept, NOW);
        expect(JSON.stringify(p.after.table)).toBe(JSON.stringify(expected.table));
        expect(p.rankChanges.length).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
    expect(tiesSeen).toBeGreaterThan(0);
  });
});

describe('a tiebreak at the top', () => {
  // Three players, one match each, in a circle: everyone is 1-1 and level, whatever the games.
  const entries = field(3);
  const win = (key: string, a: string, b: string, winner: string): [ReportRow, RackRow[]] => [
    { matchKey: key, entryA: a, entryB: b, reporter: 'x', confirmed: true, disputed: false },
    [1, 2].map((k) => ({
      id: `r${key}${String(k)}`,
      matchKey: key,
      rackNo: k,
      winnerEntry: winner,
      createdAt: '2026-12-28T00:00:00Z',
      voided: false,
    })),
  ];
  const s: Settings = { v: 1, config: { format: 'round-robin', raceTo: 2 } };
  const base = buildTournament(s, entries, [], [], [], NOW);
  const ms = [...base.matches.values()];
  const pairs = ms.map((m) => m.entries as [string, string]);
  // e1 beats e2, e2 beats e3, e3 beats e1, found whichever way the engine ordered the pairs.
  const beats: Record<string, string> = { e01: 'e02', e02: 'e03', e03: 'e01' };
  const done = ms.map((m, i) => {
    const [a, b] = pairs[i] as [string, string];
    return win(m.id, a, b, beats[a] === b ? a : b);
  });
  const reports = done.map((d) => d[0]);
  const racks = done.flatMap((d) => d[1]);

  it('has no winner while three are level, and the tiebreak names one', () => {
    const t = buildTournament(s, entries, reports, racks, [], NOW);
    expect(t.champion).toBeNull();
    expect(t.table?.every((r) => r.tied && r.place === 1)).toBe(true);
    const tb = row({ kind: 'tiebreak', entrants: ['e02', 'e01', 'e03'], how: 'coin' });
    const u = buildTournament(s, entries, reports, racks, [tb], NOW);
    expect(u.champion?.id).toBe('e02');
    expect(u.table?.map((r) => [r.entry, r.place, r.brokenBy])).toEqual([
      ['e02', 1, 'coin'],
      ['e01', 2, 'coin'],
      ['e03', 3, 'coin'],
    ]);
    expect(describeChange({ kind: 'tiebreak', entrants: ['e02', 'e01'], how: 'game' }, namer)).toBe(
      'Tie broken by a game: Player 02, then Player 01',
    );
  });

  it('a later tiebreak replaces an earlier one, and one that names the wrong group does nothing', () => {
    const one = row({ kind: 'tiebreak', entrants: ['e02', 'e01', 'e03'], how: 'coin' });
    const two = row({ kind: 'tiebreak', entrants: ['e03', 'e01', 'e02'], how: 'game' });
    const wrong = row({ kind: 'tiebreak', entrants: ['e01', 'e02'], how: 'game' });
    const u = buildTournament(s, entries, reports, racks, [one, two, wrong], NOW);
    expect(u.champion?.id).toBe('e03');
    expect(u.appliedTiebreaks.has('e03,e01,e02')).toBe(true);
    expect(u.appliedTiebreaks.has('e01,e02')).toBe(false);
    const gone = buildTournament(
      s,
      entries,
      reports,
      racks,
      [{ ...two, revertedAt: 'x' }, one],
      NOW,
    );
    expect(gone.champion?.id).toBe('e02');
  });

  it('says in words what a tiebreak would change before it is saved', () => {
    const p = previewChange(s, entries, reports, racks, [], {
      add: { kind: 'tiebreak', entrants: ['e03', 'e02', 'e01'], how: 'game' },
    });
    const w = diffWords(p, namer);
    expect(w.lines).toContain('Winner: Player 03');
    expect(w.lines.some((l) => l.startsWith('Table: Player 02 is in place 2'))).toBe(true);
  });

  it('is not a winner until every match is done', () => {
    const tb = row({ kind: 'tiebreak', entrants: ['e02', 'e01', 'e03'], how: 'coin' });
    const t = buildTournament(s, entries, reports.slice(0, 2), racks.slice(0, 4), [tb], NOW);
    expect(t.champion).toBeNull();
  });
});

describe('round robin with the default settings object', () => {
  it('has rounds named Round N and nothing named after a bracket', () => {
    const t = buildTournament(settings, field(4), [], [], [], NOW);
    expect(t.rounds.map((r) => r.title)).toEqual(['Round 1', 'Round 2', 'Round 3']);
    expect(t.format).toBe('round-robin');
  });
});
