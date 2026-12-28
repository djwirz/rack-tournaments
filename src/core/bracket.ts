import {
  generate,
  resolve,
  type State,
  type Structure,
  type SlotRef,
} from '@djwirzz/bracket-engine';
import { deriveMatches, toResults, type MatchView } from './matchstate.ts';
import type { Settings } from './settings.ts';
import type { RackRow, ReportRow } from './types.ts';

export interface BracketEntry {
  id: string;
  personId: string;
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
  /** The entries in the slots, once known. */
  entries: [string | null, string | null];
  /** How the play stands: nothing reported yet, in progress, provisional or confirmed. */
  play: 'none' | 'inProgress' | 'provisional' | 'confirmed';
  score: [number, number] | null;
  disputed: boolean;
  winnerName: string | null;
}

export interface Tournament {
  rounds: Round[];
  champion: { id: string; name: string } | null;
  matches: Map<string, MatchCard>;
  views: Map<string, MatchView>;
  /** The engine's own state, for diffs (reopening a match). */
  state: State;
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
 * The bracket as the engine derives it from the entries and the confirmed results. No rule is
 * applied here beyond calling `generate`, pool-match's `reduceMatch` and `resolve` (ADR 0005).
 */
export function buildTournament(
  settings: Settings,
  entries: readonly BracketEntry[],
  reports: readonly ReportRow[] = [],
  racks: readonly RackRow[] = [],
): Tournament {
  const ordered = seedOrder(entries);
  const names = new Map(entries.map((e) => [e.id, e.name]));
  const structure = generate(
    settings.config,
    ordered.map((e) => ({ id: e.id })),
  );
  const raceTo = new Map(structure.matches.map((m) => [m.id, m.raceTo]));
  const views = deriveMatches(
    reports,
    racks,
    entries.map((e) => ({ id: e.id, personId: e.personId, name: e.name })),
    (key) => raceTo.get(key) ?? null,
  );
  const state = resolve(structure, toResults(views), []);
  const byId = new Map(state.matches.map((m) => [m.id, m]));
  const rounds = new Map<string, Round>();
  const cards = new Map<string, MatchCard>();
  for (const spec of structure.matches) {
    const m = byId.get(spec.id);
    if (!m) continue;
    const label = (i: 0 | 1): string => {
      const id = m.slots[i];
      if (id !== null) return names.get(id) ?? 'Player';
      return refLabel(spec.slots[i]);
    };
    const view = views.get(spec.id);
    const key = `${spec.stage}:${String(spec.round)}`;
    const round = rounds.get(key) ?? {
      round: spec.round,
      title: roundTitle(structure, spec.round, spec.stage),
      matches: [],
    };
    const card: MatchCard = {
      id: spec.id,
      stage: spec.stage,
      round: spec.round,
      raceTo: m.raceTo,
      status: m.status,
      slots: [label(0), label(1)],
      entries: [m.slots[0], m.slots[1]],
      play: view
        ? view.status === 'inProgress' && view.racks.length === 0
          ? 'none'
          : view.status
        : 'none',
      score: view ? view.score : null,
      disputed: view?.disputed ?? false,
      winnerName: m.winner ? (names.get(m.winner) ?? null) : null,
    };
    round.matches.push(card);
    cards.set(card.id, card);
    rounds.set(key, round);
  }
  const champ = state.champion;
  return {
    rounds: [...rounds.values()],
    champion: champ ? { id: champ, name: names.get(champ) ?? 'Player' } : null,
    matches: cards,
    views,
    state,
  };
}

/** The rounds only, for callers with no results yet. */
export function buildBracket(settings: Settings, entries: readonly BracketEntry[]): Round[] {
  return buildTournament(settings, entries).rounds;
}

/** The first match, in bracket order, that is ready and has this entry in it. */
export function nextMatchFor(t: Tournament, entryId: string): MatchCard | null {
  for (const round of t.rounds) {
    for (const m of round.matches) {
      if (m.status === 'ready' && m.entries.includes(entryId) && m.play !== 'confirmed') return m;
    }
  }
  return null;
}
