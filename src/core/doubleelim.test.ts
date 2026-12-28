import { describe, expect, it } from 'vitest';
import { buildTournament, nextMatchFor, previewChange, type BracketEntry } from './bracket.ts';
import { diffWords } from './diffwords.ts';
import { toPayload, type NewOverride, type OverrideRow } from './overrides.ts';
import { buildSettings, readSettings, type Settings } from './settings.ts';
import type { RackRow, ReportRow } from './types.ts';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const settingsOf = (raceTo = 2, reset?: boolean): Settings => ({
  v: 1,
  config: {
    format: 'double-elimination',
    raceTo,
    ...(reset === false ? { grandFinalReset: false } : {}),
  },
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

describe('double elimination settings', () => {
  const base = { name: 'Double', format: 'double-elimination' as const, byRound: '' };
  it('builds the engine config, with the reset stored only when off', () => {
    const on = buildSettings({ ...base, raceTo: '3', thirdPlace: false, grandFinalReset: true });
    expect(on).toEqual({
      ok: true,
      name: 'Double',
      settings: { v: 1, config: { format: 'double-elimination', raceTo: 3 } },
    });
    const off = buildSettings({
      ...base,
      raceTo: '3',
      thirdPlace: false,
      grandFinalReset: false,
      losersByRound: '2=5',
      grandFinalRaceTo: '7',
    });
    expect(off.ok && off.settings.config).toEqual({
      format: 'double-elimination',
      raceTo: 3,
      raceToByLosersRound: { 2: 5 },
      raceToGrandFinal: 7,
      grandFinalReset: false,
    });
  });
  it('has no default race length and rejects bad lengths', () => {
    expect(buildSettings({ ...base, raceTo: '', thirdPlace: false }).ok).toBe(false);
    expect(buildSettings({ ...base, raceTo: '3', thirdPlace: false, losersByRound: 'x' }).ok).toBe(
      false,
    );
    expect(
      buildSettings({ ...base, raceTo: '3', thirdPlace: false, grandFinalRaceTo: '0' }).ok,
    ).toBe(false);
  });
  it('reads stored settings back', () => {
    expect(readSettings({ v: 1, config: settingsOf(3).config })?.config.format).toBe(
      'double-elimination',
    );
  });
});

describe('the bracket of a double elimination', () => {
  it('has winners, losers and grand final sections, and hides a reset that is not needed', () => {
    const t = buildTournament(settingsOf(), field(4), [], [], [], NOW);
    expect(t.format).toBe('double-elimination');
    expect(t.sections.map((s) => s.title)).toEqual([
      'Winners bracket',
      'Losers bracket',
      'Championship',
    ]);
    // The reset is not listed until the grand final has been played and calls for it.
    const grand = t.sections[2]?.rounds.map((r) => r.title);
    expect(grand).toEqual(['Grand final']);
    expect(t.sections[0]?.rounds.map((r) => r.title)).toEqual(['Winners round 1', 'Winners final']);
    expect(t.sections[1]?.rounds.at(-1)?.title).toBe('Losers final');
  });

  it('the reset is not a match to play unless the losers-bracket player wins the first final', () => {
    const p = new Play(settingsOf(), field(2));
    p.result('R1M1', 'e01', 'e02', 'e01');
    // The loser drops to the losers bracket and meets the winner again.
    let t = p.build();
    expect(t.matches.get('GF2')?.status).toBe('waiting');
    p.result('GF', 'e01', 'e02', 'e01');
    t = p.build();
    expect(t.matches.get('GF2')?.status).toBe('skipped');
    expect(t.sections.at(-1)?.rounds.map((r) => r.title)).toEqual(['Grand final']);
    expect(t.champion?.id).toBe('e01');
  });

  it('plays the reset when the losers-bracket player wins, and the reset decides', () => {
    const p = new Play(settingsOf(), field(2));
    p.result('R1M1', 'e01', 'e02', 'e01');
    p.result('GF', 'e01', 'e02', 'e02');
    let t = p.build();
    expect(t.champion).toBeNull();
    expect(t.matches.get('GF2')?.status).toBe('ready');
    expect(t.sections.at(-1)?.rounds.map((r) => r.title)).toEqual([
      'Grand final',
      'Grand final reset',
    ]);
    expect(nextMatchFor(t, 'e01')?.id).toBe('GF2');
    p.result('GF2', 'e01', 'e02', 'e02');
    t = p.build();
    expect(t.champion?.id).toBe('e02');
    const off = new Play(settingsOf(2, false), field(2));
    off.result('R1M1', 'e01', 'e02', 'e01');
    off.result('GF', 'e01', 'e02', 'e02');
    expect(off.build().champion?.id).toBe('e02');
    expect(off.build().matches.get('GF2')).toBeUndefined();
  });

  it('a reopened grand final undoes the champion and says so', () => {
    const p = new Play(settingsOf(), field(2));
    p.result('R1M1', 'e01', 'e02', 'e01');
    p.result('GF', 'e01', 'e02', 'e01');
    const rows = p.rows;
    const prev = previewChange(
      p.settings,
      p.entries,
      p.reports,
      p.racks,
      rows,
      { add: { kind: 'forfeit', match: 'GF', winner: 'e02' } },
      NOW,
    );
    const words = diffWords(prev, namer);
    expect(words.lines.join('\n')).toMatch(/no longer decided/);
  });
});

describe('director tools on a double elimination', () => {
  it('a withdrawal shows the opponent advancing and a drop to the losers bracket', () => {
    const entries = field(4);
    const p = new Play(settingsOf(), entries);
    const prev = previewChange(
      p.settings,
      entries,
      [],
      [],
      [],
      { add: { kind: 'withdraw', entrant: 'e01' } },
      NOW,
    );
    const text = diffWords(prev, namer).lines.join('\n');
    expect(text).toMatch(/wins/);
    expect(prev.diff.changes.some((c) => c.kind === 'slot' && c.match.startsWith('L'))).toBe(true);
  });
});

/** Plays a whole field with random results, forfeits, withdrawals and reopens. */
function simulate(n: number, seed: number, reset: boolean) {
  const rand = rng(seed);
  const p = new Play(settingsOf(2, reset), field(n));
  let t = p.build();
  for (let guard = 0; guard < 600; guard++) {
    const ready = [...t.matches.values()].find(
      (m) => m.status === 'ready' && m.entries[0] && m.entries[1] && m.play !== 'confirmed',
    );
    if (!ready?.entries[0] || !ready.entries[1]) break;
    const [a, b] = ready.entries;
    const roll = rand();
    const live = p.entries.filter((e) => !t.withdrawn.has(e.id));
    if (roll < 0.04 && live.length > 2) {
      const out = live[Math.floor(rand() * live.length)];
      if (out) p.rows.push(row({ kind: 'withdraw', entrant: out.id }));
    } else if (roll < 0.12) {
      p.rows.push(row({ kind: 'forfeit', match: ready.id, winner: rand() < 0.5 ? a : b }));
    } else if (roll < 0.17) {
      const done = [...t.matches.values()].filter((m) => m.play === 'confirmed' && !m.forfeit);
      const victim = done[Math.floor(rand() * done.length)];
      if (victim) {
        p.reopen(victim.id);
        // Results below it that no longer match who is in the slots are reopened too: a director
        // sees them as "undone" in the diff and replays them.
        for (let again = true; again;) {
          again = false;
          const now = p.build();
          // A forfeit for someone who is no longer in that match is taken back (it would hide a
          // result that is stored for the match; the director sees it flagged).
          for (const f of p.rows) {
            const pl = f.payload as { match?: string; winner?: string };
            if (f.kind !== 'forfeit' || f.revertedAt !== null) continue;
            const c = now.matches.get(pl.match ?? '');
            if (c && pl.winner && !c.entries.includes(pl.winner)) {
              f.revertedAt = '2026-12-29T00:00:00Z';
              again = true;
            }
          }
          for (const r of [...p.reports]) {
            const c = now.matches.get(r.matchKey);
            const ok = c && [r.entryA, r.entryB].every((e) => c.entries.includes(e));
            if (!ok) {
              p.reopen(r.matchKey);
              again = true;
            }
          }
        }
      }
    } else {
      p.result(ready.id, a, b, rand() < 0.5 ? a : b, Math.floor(rand() * 2));
    }
    t = p.build();
  }
  return { p, t };
}

describe('simulation, 3 to 16 players', () => {
  for (let n = 3; n <= 16; n++) {
    it(`${String(n)} players: one champion, two losses and out, no match twice`, () => {
      for (const seed of [2, 5, 11, 23, 42, 77, 101, 150]) {
        for (const reset of [true, false]) {
          const label = `n=${String(n)} seed=${String(seed)} reset=${String(reset)}`;
          const { p, t } = simulate(n, seed * 31 + n, reset);
          const matches = [...t.state.matches];
          // Finished: every match is complete or not needed, and exactly one champion.
          expect(
            matches.every((m) => m.status === 'complete' || m.status === 'skipped'),
            label,
          ).toBe(true);
          expect(t.champion, label).not.toBeNull();
          // The structure's order is dependency order: walk it and count losses.
          const losses = new Map<string, number>();
          const seen = new Set<string>();
          for (const m of matches) {
            expect(seen.has(m.id), label).toBe(false);
            seen.add(m.id);
            if (m.status !== 'complete') continue;
            for (const e of m.slots) {
              if (e === null) continue;
              // Nobody plays a match after two losses.
              expect(losses.get(e) ?? 0, `${label} ${m.id} ${e}`).toBeLessThan(2);
            }
            if (m.loser) losses.set(m.loser, (losses.get(m.loser) ?? 0) + 1);
          }
          // The champion has at most one loss; everyone else is out with two (or withdrew).
          const champ = t.champion?.id ?? '';
          expect(losses.get(champ) ?? 0, label).toBeLessThanOrEqual(1);
          // GF2 is played exactly when the losers-bracket player won the grand final.
          const gf = t.state.matches.find((m) => m.id === 'GF');
          const gf2 = t.state.matches.find((m) => m.id === 'GF2');
          if (reset && gf && gf2) {
            const lbWon = gf.winner !== null && gf.winner === gf.slots[1];
            expect(gf2.status === 'complete', label).toBe(lbWon);
          }
          // Deterministic: building again from the same facts gives the same state.
          expect(JSON.stringify(p.build().state), label).toBe(JSON.stringify(t.state));
        }
      }
    });
  }
});
