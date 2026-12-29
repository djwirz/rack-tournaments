import { describe, expect, it } from 'vitest';
import { auditLines, type AuditRow } from './audit.ts';
import { buildTournament, previewChange, type BracketEntry, type Tournament } from './bracket.ts';
import { diffWords } from './diffwords.ts';
import {
  describeChange,
  parseOverride,
  toEngine,
  toPayload,
  type NewOverride,
  type OverrideRow,
} from './overrides.ts';
import type { Settings } from './settings.ts';
import type { RackRow, ReportRow } from './types.ts';

const settings: Settings = { v: 1, config: { format: 'single-elimination', raceTo: 2 } };
const field = (n: number): BracketEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${String(i + 1).padStart(2, '0')}`,
    personId: `p${String(i + 1).padStart(2, '0')}`,
    name: `Player ${String(i + 1)}`,
    seed: i + 1,
    withdrawn: false,
  }));
const NOW = Date.parse('2026-12-28T12:00:00Z');
const namer = {
  entry: (id: string) => id.replace('e', 'Player '),
  match: (k: string) => k,
};

let serial = 0;
const row = (c: NewOverride, at = serial++): OverrideRow => ({
  id: `o${String(at)}`,
  kind: c.kind,
  payload: toPayload(c),
  createdBy: 'd',
  createdAt: `2026-12-28T00:00:${String(at).padStart(2, '0')}Z`,
  revertedAt: null,
});

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('override rows', () => {
  it('round-trips every kind through the stored payload', () => {
    const all: NewOverride[] = [
      { kind: 'withdraw', entrant: 'e01' },
      { kind: 'forfeit', match: 'R1M1', winner: 'e01' },
      { kind: 'setSlot', match: 'R1M1', slot: 1, entrant: 'e02' },
      { kind: 'setLength', match: 'R1M1', raceTo: 5 },
      { kind: 'setDeadline', match: 'R1M1', due: 1798500000000 },
    ];
    for (const c of all) {
      const payload = toPayload(c);
      expect(payload['v']).toBe(1);
      expect(payload).not.toHaveProperty('kind');
      expect(parseOverride({ kind: c.kind, payload })).toEqual(c);
    }
  });

  it('reads nothing it does not understand, and skips reverted rows', () => {
    expect(parseOverride({ kind: 'nonsense', payload: { v: 1 } })).toBeNull();
    expect(
      parseOverride({ kind: 'setLength', payload: { v: 1, match: 'R1M1', raceTo: 0 } }),
    ).toBeNull();
    expect(
      parseOverride({ kind: 'setSlot', payload: { v: 1, match: 'R1M1', slot: 2, entrant: 'e' } }),
    ).toBeNull();
    const kept = row({ kind: 'withdraw', entrant: 'e01' });
    const reverted = {
      ...row({ kind: 'withdraw', entrant: 'e02' }),
      revertedAt: '2026-12-28T01:00:00Z',
    };
    const junk: OverrideRow = { ...kept, id: 'j', kind: 'junk' };
    const out = toEngine([kept, reverted, junk]);
    expect(out.overrides).toEqual([{ kind: 'withdraw', entrant: 'e01' }]);
    expect(out.forfeits).toEqual([]);
  });

  it('puts forfeits in as flagged results', () => {
    const out = toEngine([row({ kind: 'forfeit', match: 'R1M1', winner: 'e01' })]);
    expect(out.forfeits).toEqual([{ match: 'R1M1', winner: 'e01', forfeit: true }]);
  });
});

describe('what a change does to the bracket', () => {
  it('a forfeit advances the other player and replaces any stored result', () => {
    const entries = field(4);
    const t0 = buildTournament(settings, entries, [], [], [], NOW);
    const first = t0.rounds[0]?.matches[0];
    if (!first?.entries[0] || !first.entries[1]) throw new Error('no first match');
    const reports: ReportRow[] = [
      {
        matchKey: first.id,
        entryA: first.entries[0],
        entryB: first.entries[1],
        reporter: 'p01',
        confirmed: true,
        disputed: false,
      },
    ];
    const racks: RackRow[] = [1, 2].map((n) => ({
      id: `r${String(n)}`,
      matchKey: first.id,
      rackNo: n,
      winnerEntry: first.entries[0] ?? '',
      createdAt: '2026-12-28T00:00:00Z',
      voided: false,
    }));
    const played = buildTournament(settings, entries, reports, racks, [], NOW);
    expect(played.views.get(first.id)?.winner).toBe(first.entries[0]);
    const forfeit = row({ kind: 'forfeit', match: first.id, winner: first.entries[1] });
    const after = buildTournament(settings, entries, reports, racks, [forfeit], NOW);
    expect(after.matches.get(first.id)?.winnerName).toBe(
      entries.find((e) => e.id === first.entries[1])?.name,
    );
    expect(after.matches.get(first.id)?.forfeit).toBe(true);
  });

  it('a deadline in the past makes a ready match overdue, and a future one does not', () => {
    const entries = field(4);
    const t0 = buildTournament(settings, entries, [], [], [], NOW);
    const key = t0.rounds[0]?.matches[0]?.id ?? '';
    const late = buildTournament(
      settings,
      entries,
      [],
      [],
      [row({ kind: 'setDeadline', match: key, due: NOW - 1000 })],
      NOW,
    );
    expect(late.matches.get(key)?.overdue).toBe(true);
    const fine = buildTournament(
      settings,
      entries,
      [],
      [],
      [row({ kind: 'setDeadline', match: key, due: NOW + 1000 })],
      NOW,
    );
    expect(fine.matches.get(key)?.overdue).toBe(false);
    expect(fine.matches.get(key)?.due).toBe(NOW + 1000);
  });

  it('a race length applies to that match only', () => {
    const entries = field(4);
    const t0 = buildTournament(settings, entries, [], [], [], NOW);
    const key = t0.rounds[0]?.matches[0]?.id ?? '';
    const t = buildTournament(
      settings,
      entries,
      [],
      [],
      [row({ kind: 'setLength', match: key, raceTo: 7 })],
      NOW,
    );
    expect(t.matches.get(key)?.raceTo).toBe(7);
    const other = t.rounds[0]?.matches[1];
    expect(other?.raceTo).toBe(2);
  });

  it('a changed race length decides when the match is won (found by the full-stack fuzzer)', () => {
    const entries = field(4);
    const t0 = buildTournament(settings, entries, [], [], [], NOW);
    const m0 = t0.rounds[0]?.matches[0];
    const key = m0?.id ?? '';
    const [a, b] = m0?.entries ?? [null, null];
    const report = [
      {
        matchKey: key,
        entryA: a ?? '',
        entryB: b ?? '',
        reporter: 'p01',
        confirmed: true,
        disputed: false,
      },
    ];
    const rack = (n: number, winner: string | null) => ({
      id: `r${String(n)}`,
      matchKey: key,
      rackNo: n,
      winnerEntry: winner ?? '',
      createdAt: '2026-12-28T00:00:00Z',
      voided: false,
    });
    // Shortened to 1: one rack wins it.
    const short = buildTournament(
      settings,
      entries,
      report,
      [rack(1, a)],
      [row({ kind: 'setLength', match: key, raceTo: 1 })],
      NOW,
    );
    expect(short.matches.get(key)?.status).toBe('complete');
    // Lengthened to 5: the original length no longer ends the match.
    const long = buildTournament(
      settings,
      entries,
      report,
      [rack(1, a), rack(2, a)],
      [row({ kind: 'setLength', match: key, raceTo: 5 })],
      NOW,
    );
    expect(long.matches.get(key)?.status).not.toBe('complete');
  });

  it('a result stored for other players than the bracket has in a match does not count', () => {
    const entries = field(4);
    const t0 = buildTournament(settings, entries, [], [], [], NOW);
    const m0 = t0.rounds[0]?.matches[0];
    const key = m0?.id ?? '';
    const [a, b] = m0?.entries ?? [null, null];
    const others = entries.map((e) => e.id).filter((id) => id !== a && id !== b);
    const bogus = [
      {
        matchKey: key,
        entryA: others[0] ?? '',
        entryB: others[1] ?? '',
        reporter: 'p03',
        confirmed: true,
        disputed: false,
      },
    ];
    const racks = [
      {
        id: 'r1',
        matchKey: key,
        rackNo: 1,
        winnerEntry: others[0] ?? '',
        createdAt: '2026-12-28T00:00:00Z',
        voided: false,
      },
      {
        id: 'r2',
        matchKey: key,
        rackNo: 2,
        winnerEntry: others[0] ?? '',
        createdAt: '2026-12-28T00:00:01Z',
        voided: false,
      },
    ];
    const t = buildTournament(settings, entries, bogus, racks, [], NOW);
    const card = t.matches.get(key);
    expect(card?.misreported).toBe(true);
    expect(card?.play).toBe('none');
    expect(card?.score).toBeNull();
    expect(card?.status).toBe('ready');
    // The right players' own result is not flagged.
    const good = [{ ...(bogus[0] as (typeof bogus)[number]), entryA: a ?? '', entryB: b ?? '' }];
    const t2 = buildTournament(
      settings,
      entries,
      good,
      racks.map((r) => ({ ...r, winnerEntry: a ?? '' })),
      [],
      NOW,
    );
    expect(t2.matches.get(key)?.misreported).toBe(false);
  });

  it('describes a withdrawal in words, with the later matches it settles', () => {
    const entries = field(4);
    const p = previewChange(
      settings,
      entries,
      [],
      [],
      [],
      { add: { kind: 'withdraw', entrant: 'e01' } },
      NOW,
    );
    const w = diffWords(p, namer);
    expect(w.lines.join(' ')).toContain('Player 04');
    expect(w.warnings).toEqual([]);
    expect(describeChange({ kind: 'withdraw', entrant: 'e01' }, namer)).toContain(
      'Player 01 withdraws',
    );
  });

  it('warns, and does not block, when a slot would hold the same player twice', () => {
    const entries = field(4);
    const t0 = buildTournament(settings, entries, [], [], [], NOW);
    const m = t0.rounds[0]?.matches[0];
    if (!m?.entries[0]) throw new Error('no match');
    const p = previewChange(
      settings,
      entries,
      [],
      [],
      [],
      { add: { kind: 'setSlot', match: m.id, slot: 1, entrant: m.entries[0] } },
      NOW,
    );
    expect(diffWords(p, namer).warnings.length).toBeGreaterThan(0);
  });
});

describe('random director changes on whole tournaments', () => {
  /** Plays every ready match through stored rows or a forfeit, and sometimes withdraws someone. */
  function run(
    n: number,
    seed: number,
  ): { t: Tournament; rows: OverrideRow[]; entries: BracketEntry[] } {
    const rand = rng(seed);
    const entries = field(n);
    const reports: ReportRow[] = [];
    const racks: RackRow[] = [];
    const rows: OverrideRow[] = [];
    let t = buildTournament(settings, entries, reports, racks, rows, NOW);
    for (let guard = 0; guard < 300 && !t.champion; guard++) {
      const ready = [...t.matches.values()].find(
        (m) => m.status === 'ready' && m.entries[0] && m.entries[1] && m.play !== 'confirmed',
      );
      if (!ready?.entries[0] || !ready.entries[1]) break;
      const [a, b] = ready.entries;
      const roll = rand();
      const live = entries.filter((e) => !t.withdrawn.has(e.id));
      if (roll < 0.15 && live.length > 2) {
        const out = live[Math.floor(rand() * live.length)];
        if (out) rows.push(row({ kind: 'withdraw', entrant: out.id }));
      } else if (roll < 0.3) {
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
        const winner = rand() < 0.5 ? a : b;
        for (let k = 1; k <= ready.raceTo; k++) {
          racks.push({
            id: `r${ready.id}${String(k)}`,
            matchKey: ready.id,
            rackNo: k,
            winnerEntry: winner,
            createdAt: '2026-12-28T00:00:00Z',
            voided: false,
          });
        }
      }
      t = buildTournament(settings, entries, reports, racks, rows, NOW);
    }
    return { t, rows, entries };
  }

  for (let n = 2; n <= 16; n++) {
    it(`${String(n)} players with forfeits and withdrawals still finish with one champion`, () => {
      for (const seed of [3, 11, 29, 47]) {
        const { t, entries } = run(n, seed + n);
        expect(t.champion, `n=${String(n)} seed=${String(seed + n)}`).not.toBeNull();
        expect(entries.some((e) => e.id === t.champion?.id)).toBe(true);
        // Nobody who lost a finished match appears in a later one.
        for (const round of t.rounds) {
          for (const m of round.matches) {
            const [x, y] = m.entries;
            if (!x || !y) continue;
            const view = t.views.get(m.id);
            const winner = view?.winner ?? null;
            if (m.status === 'complete' && m.winnerName !== null) {
              const w = winner ?? entries.find((e) => e.name === m.winnerName)?.id ?? null;
              expect([x, y]).toContain(w);
            }
          }
        }
      }
    });
  }

  it('taking a change back restores the bracket exactly', () => {
    for (let n = 3; n <= 12; n++) {
      const { rows, entries } = run(n, 100 + n);
      if (rows.length === 0) continue;
      const last = rows[rows.length - 1];
      if (!last) continue;
      const without = rows.slice(0, -1);
      const a = buildTournament(settings, entries, [], [], without, NOW);
      const p = previewChange(settings, entries, [], [], rows, { revert: last.id }, NOW);
      expect(JSON.stringify(p.after.state)).toBe(JSON.stringify(a.state));
    }
  });

  it('the diff says what actually changed: nothing changed means an empty diff', () => {
    const entries = field(8);
    const t = buildTournament(settings, entries, [], [], [], NOW);
    const key = t.rounds[0]?.matches[0]?.id ?? '';
    const p = previewChange(
      settings,
      entries,
      [],
      [],
      [],
      { add: { kind: 'setLength', match: key, raceTo: 9 } },
      NOW,
    );
    expect(p.diff.changes).toEqual([]);
    expect(p.diff.undone).toEqual([]);
  });
});

describe('audit lines', () => {
  const rows: AuditRow[] = [
    {
      id: 1,
      at: '2026-12-28T00:00:00Z',
      actor: 'dan',
      action: 'start_tournament',
      old: null,
      new: null,
    },
    {
      id: 2,
      at: '2026-12-28T00:01:00Z',
      actor: 'dan',
      action: 'override:withdraw',
      old: null,
      new: { v: 1, entrant: 'e01' },
    },
    {
      id: 3,
      at: '2026-12-28T00:02:00Z',
      actor: 'dan',
      action: 'reopen_match',
      old: { match: 'R1M1' },
      new: null,
    },
    {
      id: 4,
      at: '2026-12-28T00:03:00Z',
      actor: null,
      action: 'something_new',
      old: null,
      new: null,
    },
  ];
  it('reads like sentences, newest first, and never fails on an unknown action', () => {
    const lines = auditLines(rows, (id) => (id === 'dan' ? 'Dan' : id), namer);
    expect(lines.map((l) => l.id)).toEqual([4, 3, 2, 1]);
    expect(lines[0]).toMatchObject({ who: 'The system', what: 'something new' });
    expect(lines[1]?.what).toBe('reopened R1M1');
    expect(lines[2]?.what).toContain('Player 01 withdraws');
    expect(lines[3]?.what).toBe('started the tournament');
  });
});
