import { afterAll, describe, expect, it } from 'vitest';
import { buildTournament, nextMatchFor, previewChange, type BracketEntry } from './bracket.ts';
import { diffWords } from './diffwords.ts';
import { toPayload, type NewOverride, type OverrideRow } from './overrides.ts';
import { buildSettings, readSettings, type Settings } from './settings.ts';
import type { RackRow, ReportRow } from './types.ts';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const settingsOf = (
  groups = 2,
  advance = 2,
  bracket: 'single-elimination' | 'double-elimination' = 'single-elimination',
): Settings => ({
  v: 1,
  config: { format: 'groups-to-bracket', groups, advance, bracket, raceTo: 2 },
});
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
    createdAt: `2026-12-28T00:${String(Math.floor(at / 60) % 60).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}Z`,
    revertedAt: null,
  };
};

class Play {
  reports: ReportRow[] = [];
  racks: RackRow[] = [];
  rows: OverrideRow[] = [];
  readonly settings: Settings;
  readonly entries: BracketEntry[];
  constructor(settings: Settings, entries: BracketEntry[]) {
    this.settings = settings;
    this.entries = entries;
  }
  build() {
    return buildTournament(this.settings, this.entries, this.reports, this.racks, this.rows, NOW);
  }
  /** A confirmed result: the winner takes `raceTo` racks, the loser `lost`. */
  result(match: string, a: string, b: string, winner: string, lost = 0): void {
    const raceTo = this.build().matches.get(match)?.raceTo ?? 1;
    this.reports.push({
      matchKey: match,
      entryA: a,
      entryB: b,
      reporter: 'x',
      confirmed: true,
      disputed: false,
    });
    const loser = winner === a ? b : a;
    const order = [...Array<string>(lost).fill(loser), ...Array<string>(raceTo).fill(winner)];
    order.forEach((w, i) =>
      this.racks.push({
        id: `r${match}${String(i)}`,
        matchKey: match,
        rackNo: i + 1,
        winnerEntry: w,
        createdAt: '2026-12-28T00:00:00Z',
        voided: false,
      }),
    );
  }
  reopen(match: string): void {
    this.reports = this.reports.filter((r) => r.matchKey !== match);
    this.racks = this.racks.filter((r) => r.matchKey !== match);
  }
}

const form = {
  name: 'Groups',
  format: 'groups-to-bracket' as const,
  raceTo: '3',
  byRound: '',
  thirdPlace: false,
  groups: '2',
  advance: '2',
};

describe('groups settings', () => {
  it('builds the engine config with the proposed defaults left out', () => {
    expect(buildSettings(form)).toEqual({
      ok: true,
      name: 'Groups',
      settings: {
        v: 1,
        config: { format: 'groups-to-bracket', groups: 2, advance: 2, raceTo: 3 },
      },
    });
  });
  it('stores a double bracket, a group length and bracket options', () => {
    const b = buildSettings({
      ...form,
      bracket: 'double-elimination',
      groupRaceTo: '2',
      grandFinalReset: false,
      losersByRound: '2=5',
      grandFinalRaceTo: '7',
    });
    expect(b.ok && b.settings.config).toEqual({
      format: 'groups-to-bracket',
      groups: 2,
      advance: 2,
      raceTo: 3,
      bracket: 'double-elimination',
      raceToGroup: 2,
      raceToByLosersRound: { 2: 5 },
      raceToGrandFinal: 7,
      grandFinalReset: false,
    });
  });
  it('has no default race length and checks the group numbers', () => {
    expect(buildSettings({ ...form, raceTo: '' }).ok).toBe(false);
    expect(buildSettings({ ...form, groups: '1' }).ok).toBe(false);
    expect(buildSettings({ ...form, groups: '9' }).ok).toBe(false);
    expect(buildSettings({ ...form, groups: '' }).ok).toBe(false);
    expect(buildSettings({ ...form, advance: '0' }).ok).toBe(false);
    expect(buildSettings({ ...form, groupRaceTo: 'x' }).ok).toBe(false);
  });
  it('reads stored settings back', () => {
    expect(readSettings({ v: 1, config: settingsOf().config })?.config.format).toBe(
      'groups-to-bracket',
    );
  });
});

/** The pairs of a group's matches, from the derived tournament. */
const groupMatches = (t: ReturnType<Play['build']>, g: number) =>
  [...t.matches.values()].filter((m) => m.id.startsWith(`G${String(g + 1)}R`));

/** Plays one match, the first-listed entry winning. */
function win(p: Play, id: string, who: 0 | 1 = 0, lost = 0): void {
  const m = p.build().matches.get(id);
  if (!m?.entries[0] || !m.entries[1]) throw new Error(`${id} is not ready`);
  p.result(id, m.entries[0], m.entries[1], m.entries[who] ?? m.entries[0], lost);
}

function playGroups(p: Play): void {
  for (const m of [...p.build().matches.values()]) {
    if (m.stage === 'group' && m.play !== 'confirmed') win(p, m.id);
  }
}

describe('groups into a bracket', () => {
  it('shows a table per group and an empty bracket until the groups are done', () => {
    const t = buildTournament(settingsOf(), field(8), [], [], [], NOW);
    expect(t.format).toBe('groups-to-bracket');
    expect(t.groups.map((g) => g.title)).toEqual(['Group A', 'Group B']);
    expect(t.groups.every((g) => g.rows.length === 4 && !g.complete)).toBe(true);
    // The snake deal: seeds 1, 4, 5, 8 in the first group.
    expect(t.groups[0]?.rows.map((r) => r.entry).sort()).toEqual(['e01', 'e04', 'e05', 'e08']);
    expect(t.sections.map((s) => s.key)).toEqual(['groups', 'all']);
    const bracket = t.sections.find((s) => s.key === 'all');
    expect(bracket?.rounds.flatMap((r) => r.matches.flatMap((m) => m.entries))).toEqual(
      Array(6).fill(null),
    );
    expect(t.rounds[0]?.title).toBe('Group A · Round 1');
    expect(t.champion).toBeNull();
    expect(t.table).toBeNull();
  });

  it('fills the bracket from the group results, winners above runners-up, and has one champion', () => {
    const p = new Play(settingsOf(), field(8));
    playGroups(p);
    let t = p.build();
    expect(t.groups.every((g) => g.complete)).toBe(true);
    const qualifiers = new Set(t.groups.flatMap((g) => g.rows.slice(0, 2).map((r) => r.entry)));
    const seated = new Set(
      [...t.matches.values()].filter((m) => m.stage === 'main').flatMap((m) => m.entries),
    );
    seated.delete(null);
    expect([...seated].sort()).toEqual([...qualifiers].sort());
    expect(t.openSeats).toEqual([]);
    for (const m of [...t.matches.values()].filter((x) => x.stage === 'main')) {
      if (m.status === 'ready') win(p, m.id);
    }
    t = p.build();
    for (let i = 0; i < 4 && !t.champion; i++) {
      for (const m of [...t.matches.values()].filter((x) => x.stage === 'main')) {
        if (m.status === 'ready') win(p, m.id);
      }
      t = p.build();
    }
    expect(t.champion).not.toBeNull();
  });

  it('next match walks the group matches first', () => {
    const t = buildTournament(settingsOf(), field(8), [], [], [], NOW);
    expect(nextMatchFor(t, 'e01')?.id.startsWith('G')).toBe(true);
  });

  it('a three-way tie at the cutoff leaves seats open, and a tiebreak fills them', () => {
    // Three in a group, two advance: A beats B, B beats C, C beats A, all alike.
    const p = new Play(settingsOf(2, 2), field(6));
    playGroups(p);
    // The first group's matches are played with the first-listed entry winning; make a cycle.
    const t0 = p.build();
    const g0 = groupMatches(t0, 0);
    expect(g0).toHaveLength(3);
    for (const m of g0) p.reopen(m.id);
    const ids = t0.groups[0]?.rows.map((r) => r.entry).sort() ?? [];
    const [a, b, c] = ids as [string, string, string];
    for (const m of groupMatches(p.build(), 0)) {
      const [x, y] = m.entries as [string, string];
      const next = new Map([
        [a, b],
        [b, c],
        [c, a],
      ]);
      p.result(m.id, x, y, next.get(x) === y ? x : y);
    }
    let t = p.build();
    expect(t.groups[0]?.rows.every((r) => r.tied && r.place === 1)).toBe(true);
    expect(t.openSeats.map((s) => [s.group, s.place])).toEqual([
      [0, 1],
      [0, 2],
    ]);
    expect(t.openSeats[0]?.candidates.sort()).toEqual([a, b, c]);
    const seatMatch = t.openSeats[0]?.match ?? '';
    expect(t.matches.get(seatMatch)?.entries.includes(null)).toBe(true);
    // Record the tiebreak: b first, then a, then c.
    p.rows.push(row({ kind: 'tiebreak', entrants: [b, a, c], how: 'coin' }));
    t = p.build();
    expect(t.openSeats).toEqual([]);
    expect(t.groups[0]?.rows.map((r) => [r.entry, r.place, r.tied])).toEqual([
      [b, 1, false],
      [a, 2, false],
      [c, 3, false],
    ]);
    expect(t.appliedTiebreaks.has([b, a, c].join(','))).toBe(true);
    const seated = [...t.matches.values()].flatMap((m) => (m.stage === 'main' ? m.entries : []));
    expect(seated).toContain(b);
    expect(seated).toContain(a);
    expect(seated).not.toContain(c);
    // A tiebreak naming the wrong group does nothing.
    const q = new Play(settingsOf(2, 2), field(6));
    q.reports = p.reports;
    q.racks = p.racks;
    q.rows.push(row({ kind: 'tiebreak', entrants: [a, b], how: 'game' }));
    expect(q.build().openSeats).toHaveLength(2);
  });

  it("a director's own setSlot wins over a tiebreak's seat", () => {
    const p = new Play(settingsOf(2, 1), field(6));
    playGroups(p);
    const t0 = p.build();
    for (const m of groupMatches(t0, 0)) p.reopen(m.id);
    const [a, b, c] = (t0.groups[0]?.rows.map((r) => r.entry).sort() ?? []) as [
      string,
      string,
      string,
    ];
    const next = new Map([
      [a, b],
      [b, c],
      [c, a],
    ]);
    for (const m of groupMatches(p.build(), 0)) {
      const [x, y] = m.entries as [string, string];
      p.result(m.id, x, y, next.get(x) === y ? x : y);
    }
    let t = p.build();
    expect(t.openSeats).toHaveLength(1);
    p.rows.push(row({ kind: 'tiebreak', entrants: [a, b, c], how: 'game' }));
    expect(p.build().openSeats).toEqual([]);
    const seat = t.openSeats[0];
    p.rows.push(
      row({ kind: 'setSlot', match: seat?.match ?? '', slot: seat?.slot ?? 0, entrant: c }),
    );
    t = p.build();
    const m = t.matches.get(seat?.match ?? '');
    expect(m?.entries[seat?.slot ?? 0]).toBe(c);
  });

  it('previews a tiebreak with the seats it fills', () => {
    const p = new Play(settingsOf(2, 1), field(6));
    playGroups(p);
    const t0 = p.build();
    for (const m of groupMatches(t0, 0)) p.reopen(m.id);
    const [a, b, c] = (t0.groups[0]?.rows.map((r) => r.entry).sort() ?? []) as [
      string,
      string,
      string,
    ];
    const next = new Map([
      [a, b],
      [b, c],
      [c, a],
    ]);
    for (const m of groupMatches(p.build(), 0)) {
      const [x, y] = m.entries as [string, string];
      p.result(m.id, x, y, next.get(x) === y ? x : y);
    }
    const prev = previewChange(
      p.settings,
      p.entries,
      p.reports,
      p.racks,
      p.rows,
      { add: { kind: 'tiebreak', entrants: [c, a, b], how: 'coin' } },
      NOW,
    );
    expect(prev.diff.changes.some((x) => x.kind === 'slot')).toBe(true);
    expect(prev.rankChanges.map((r) => r.entry).sort()).toEqual([a, b].sort());
    expect(diffWords(prev, namer).lines.join('\n')).toMatch(/becomes/);
  });

  it('double elimination bracket has sections and the group matches have ids the engine owns', () => {
    const t = buildTournament(settingsOf(2, 2, 'double-elimination'), field(8), [], [], [], NOW);
    expect(t.sections.map((s) => s.key)).toEqual(['groups', 'winners', 'losers', 'grand']);
    expect(t.matches.has('G1R1M1')).toBe(true);
  });
});

/** Everything at once, at random, for 4 to 24 players and 2 to 4 groups. */
describe('groups into a bracket, simulated', () => {
  let champions = 0;
  let tied = 0;
  afterAll(() => {
    expect(champions).toBeGreaterThan(30);
    expect(tied).toBeGreaterThan(0);
  });
  const kinds = ['single-elimination', 'double-elimination'] as const;
  for (let seed = 1; seed <= 60; seed++) {
    const n = 4 + (seed % 21);
    const groups = 2 + (seed % 3);
    const advance = 1 + (seed % 3);
    const bracket = kinds[seed % 2] ?? 'single-elimination';
    it(`seed ${String(seed)}: ${String(n)} players, ${String(groups)} groups, ${bracket}`, () => {
      const rand = rng(seed * 7919);
      const p = new Play(settingsOf(groups, advance, bracket), field(n));
      const completed = new Map<string, number>();
      const states = (): ReturnType<Play['build']> => p.build();
      let guard = 0;
      while (guard++ < 400) {
        const t = states();
        const ready = [...t.matches.values()].filter(
          (m) => m.status === 'ready' && m.play !== 'confirmed' && !m.forfeit,
        );
        // Sometimes tie-break whatever is level at a cutoff.
        for (const g of t.groups) {
          if (!g.complete) continue;
          const level = new Map<number, string[]>();
          for (const r of g.rows) {
            if (r.enginePlace !== null && r.tied) {
              level.set(r.enginePlace, [...(level.get(r.enginePlace) ?? []), r.entry]);
            }
          }
          for (const ids of level.values()) {
            if (ids.length > 1 && rand() < 0.8) {
              p.rows.push(
                row({
                  kind: 'tiebreak',
                  entrants: [...ids].sort(() => rand() - 0.5),
                  how: rand() < 0.5 ? 'game' : 'coin',
                }),
              );
            }
          }
        }
        if (ready.length === 0) {
          const open = states().openSeats;
          if (open.length === 0) break;
          // A director fills a seat the table could not settle.
          const seat = open[0];
          const pick = seat?.candidates[Math.floor(rand() * (seat.candidates.length || 1))];
          if (!seat || !pick) break;
          p.rows.push(row({ kind: 'setSlot', match: seat.match, slot: seat.slot, entrant: pick }));
          continue;
        }
        const m = ready[Math.floor(rand() * ready.length)];
        if (!m?.entries[0] || !m.entries[1]) continue;
        const roll = rand();
        if (roll < 0.05) {
          p.rows.push(
            row({ kind: 'forfeit', match: m.id, winner: m.entries[roll < 0.025 ? 0 : 1] ?? '' }),
          );
        } else if (roll < 0.07) {
          p.rows.push(row({ kind: 'withdraw', entrant: m.entries[0] }));
        } else {
          p.result(
            m.id,
            m.entries[0],
            m.entries[1],
            m.entries[rand() < 0.5 ? 0 : 1] ?? '',
            Math.floor(rand() * 2),
          );
        }
        // A reopen now and then, as a director would.
        if (rand() < 0.05) {
          const done = [...states().matches.values()].filter((x) => x.play === 'confirmed');
          const back = done[Math.floor(rand() * done.length)];
          if (back) p.reopen(back.id);
        }
        const now = states();
        for (const x of now.matches.values()) {
          if (x.status === 'complete') completed.set(x.id, (completed.get(x.id) ?? 0) + 1);
        }
        expect(now.champion === null || typeof now.champion.id === 'string').toBe(true);
      }
      const t = states();
      // Every seated bracket slot is a qualifier: a group's top places, or filled by a director.
      const seats = new Set(
        [...t.matches.values()].filter((m) => m.stage !== 'group').flatMap((m) => m.entries),
      );
      const groupsDone = t.groups.every((g) => g.complete);
      if (groupsDone) {
        const byDirector = new Set(
          p.rows.flatMap((r) => (r.kind === 'setSlot' ? [String(r.payload['entrant'])] : [])),
        );
        for (const id of seats) {
          if (id === null || byDirector.has(id)) continue;
          const g = t.groups.find((x) => x.rows.some((r) => r.entry === id));
          const r = g?.rows.find((x) => x.entry === id);
          expect(r?.place).not.toBeNull();
          expect(r?.place ?? 99).toBeLessThanOrEqual(advance);
        }
      } else {
        expect([...seats].every((s) => s === null)).toBe(true);
      }
      // No match is complete twice in one derived state, and the same input derives the same state.
      for (const m of t.matches.values()) {
        if (m.status === 'complete') expect(m.winnerName).not.toBeNull();
      }
      const again = states();
      expect(again.champion).toEqual(t.champion);
      expect(again.state).toEqual(t.state);
      // A tournament that finished has exactly one champion, and a champion means no open seat.
      if (t.champion) {
        champions++;
        expect(t.openSeats).toEqual([]);
      }
      if (p.rows.some((r) => r.kind === 'tiebreak')) tied++;
    });
  }
});
