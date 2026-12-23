import { generate, resolve, type Structure, type SlotRef } from '@djwirzz/bracket-engine';
import type { Settings } from './settings.ts';

export interface BracketEntry {
  id: string;
  name: string;
  seed: number | null;
  withdrawn: boolean;
}

export interface MatchCard {
  id: string;
  stage: string;
  round: number;
  raceTo: number;
  status: string;
  /** One label per slot: a name, or where the player will come from. */
  slots: [string, string];
}

export interface Round {
  round: number;
  title: string;
  matches: MatchCard[];
}

/**
 * Seed order: earned seeds first, in order, then the rest by id so every device derives the same
 * bracket. After Start every entry has a seed (the database assigns them), so this only matters
 * for a preview.
 */
export function seedOrder(entries: readonly BracketEntry[]): BracketEntry[] {
  return entries
    .filter((e) => !e.withdrawn)
    .sort((a, b) => {
      const sa = a.seed ?? Number.MAX_SAFE_INTEGER;
      const sb = b.seed ?? Number.MAX_SAFE_INTEGER;
      return sa - sb || a.id.localeCompare(b.id);
    });
}

function refLabel(ref: SlotRef): string {
  switch (ref.kind) {
    case 'seed':
      return `Seed ${String(ref.seed)}`;
    case 'winnerOf':
      return `Winner of ${ref.match}`;
    case 'loserOf':
      return `Loser of ${ref.match}`;
    case 'qualifier':
      return `Qualifier ${String(ref.rank)}`;
  }
}

function roundTitle(structure: Structure, round: number, stage: string): string {
  if (stage === 'third') return 'Third place';
  const left = structure.rounds - round;
  if (left === 0) return 'Final';
  if (left === 1) return 'Semifinals';
  if (left === 2) return 'Quarterfinals';
  return `Round ${String(round)}`;
}

/**
 * The bracket as the engine derives it from the entries (and, in a later slice, the results). No
 * rule is applied here beyond calling `generate` and `resolve` (ADR 0005).
 */
export function buildBracket(settings: Settings, entries: readonly BracketEntry[]): Round[] {
  const ordered = seedOrder(entries);
  const names = new Map(ordered.map((e) => [e.id, e.name]));
  const structure = generate(
    settings.config,
    ordered.map((e) => ({ id: e.id })),
  );
  const state = resolve(structure, [], []);
  const byId = new Map(state.matches.map((m) => [m.id, m]));
  const rounds = new Map<string, Round>();
  for (const spec of structure.matches) {
    const m = byId.get(spec.id);
    if (!m) continue;
    const label = (i: 0 | 1): string => {
      const id = m.slots[i];
      if (id !== null) return names.get(id) ?? 'Player';
      return refLabel(spec.slots[i]);
    };
    const key = `${spec.stage}:${String(spec.round)}`;
    const round = rounds.get(key) ?? {
      round: spec.round,
      title: roundTitle(structure, spec.round, spec.stage),
      matches: [],
    };
    round.matches.push({
      id: spec.id,
      stage: spec.stage,
      round: spec.round,
      raceTo: m.raceTo,
      status: m.status,
      slots: [label(0), label(1)],
    });
    rounds.set(key, round);
  }
  return [...rounds.values()];
}
