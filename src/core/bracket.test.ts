import { describe, expect, it } from 'vitest';
import { buildBracket, seedOrder, type BracketEntry } from './bracket.ts';
import type { Settings } from './settings.ts';

const settings: Settings = { v: 1, config: { format: 'single-elimination', raceTo: 5 } };
const field = (n: number): BracketEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${String(i + 1).padStart(2, '0')}`,
    personId: `p${String(i + 1)}`,
    name: `Player ${String(i + 1)}`,
    seed: i + 1,
    withdrawn: false,
  }));

describe('seedOrder', () => {
  it('puts earned seeds first and breaks ties by id', () => {
    const e: BracketEntry[] = [
      { id: 'b', personId: 'pb', name: 'B', seed: null, withdrawn: false },
      { id: 'a', personId: 'pa', name: 'A', seed: null, withdrawn: false },
      { id: 'c', personId: 'pc', name: 'C', seed: 1, withdrawn: false },
      { id: 'd', personId: 'pd', name: 'D', seed: 2, withdrawn: true },
    ];
    expect(seedOrder(e).map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('buildBracket', () => {
  it('makes three rounds for eight players, all names in round one', () => {
    const rounds = buildBracket(settings, field(8));
    expect(rounds.map((r) => r.title)).toEqual(['Quarterfinals', 'Semifinals', 'Final']);
    expect(rounds[0]?.matches).toHaveLength(4);
    const first = rounds[0]?.matches.flatMap((m) => m.slots) ?? [];
    expect(first.sort()).toEqual(
      field(8)
        .map((e) => e.name)
        .sort(),
    );
    expect(rounds[2]?.matches[0]?.slots[0]).toMatch(/^Winner of /);
  });

  it('gives byes to the top seeds with five players', () => {
    const rounds = buildBracket(settings, field(5));
    expect(rounds[0]?.matches).toHaveLength(1);
    const later = rounds.slice(1).flatMap((r) => r.matches.flatMap((m) => m.slots));
    expect(later).toContain('Player 1');
  });

  it('handles two players and three players', () => {
    expect(buildBracket(settings, field(2))).toHaveLength(1);
    expect(buildBracket(settings, field(3)).flatMap((r) => r.matches)).toHaveLength(2);
  });

  it('adds a third-place match when asked, only with four or more', () => {
    const withThird: Settings = {
      v: 1,
      config: { format: 'single-elimination', raceTo: 5, thirdPlaceMatch: true },
    };
    expect(buildBracket(withThird, field(8)).some((r) => r.title === 'Third place')).toBe(true);
    expect(buildBracket(withThird, field(3)).some((r) => r.title === 'Third place')).toBe(false);
  });

  it('uses a different length for a later round', () => {
    const s: Settings = {
      v: 1,
      config: { format: 'single-elimination', raceTo: 5, raceToByRound: { 3: 7 } },
    };
    const rounds = buildBracket(s, field(8));
    expect(rounds[0]?.matches[0]?.raceTo).toBe(5);
    expect(rounds[2]?.matches[0]?.raceTo).toBe(7);
  });

  it('makes nothing for an empty field', () => {
    expect(buildBracket(settings, [])).toEqual([]);
  });
});
