import {
  diff,
  generate,
  resolve,
  type Diff,
  type Flag,
  type State,
  type Structure,
  type SlotRef,
} from '@djwirzz/bracket-engine';
import { toEngine, toPayload, type NewOverride, type OverrideRow } from './overrides.ts';
import { deriveMatches, toResults, type MatchView } from './matchstate.ts';
import type { Settings } from './settings.ts';
import { buildTable, tableWinner, type TableResult, type TableRow } from './table.ts';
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
  /** Milliseconds since 1970, when a director set a deadline. */
  due: number | null;
  overdue: boolean;
  forfeit: boolean;
}

export interface Tournament {
  format: 'single-elimination' | 'round-robin' | 'double-elimination';
  /** Round robin only: the table, with any recorded tiebreaks applied (ADR 0014). */
  table: TableRow[] | null;
  /** Tiebreaks (by their entrants joined with a comma) that apply to a tie as it stands now. */
  appliedTiebreaks: ReadonlySet<string>;
  /** Every round in play order, without matches the engine says are not needed (a skipped reset). */
  rounds: Round[];
  /** The same rounds grouped for the Bracket tab: winners, losers and grand final in a double. */
  sections: Section[];
  champion: { id: string; name: string } | null;
  matches: Map<string, MatchCard>;
  views: Map<string, MatchView>;
  /** The engine's own state, for diffs (reopening a match). */
  state: State;
  /** Entries a director has withdrawn after the start. */
  withdrawn: Set<string>;
  flags: readonly Flag[];
}

export interface Section {
  key: 'all' | 'winners' | 'losers' | 'grand';
  title: string;
  rounds: Round[];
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
  if (structure.format === 'round-robin') return `Round ${String(round)}`;
  if (structure.format === 'double-elimination') {
    if (stage === 'grand') return round === 1 ? 'Grand final' : 'Grand final reset';
    if (stage === 'losers') {
      const last = Math.max(
        ...structure.matches.filter((m) => m.stage === 'losers').map((m) => m.round),
      );
      return round === last ? 'Losers final' : `Losers round ${String(round)}`;
    }
    return round === structure.rounds ? 'Winners final' : `Winners round ${String(round)}`;
  }
  const left = structure.rounds - round;
  if (left === 0) return 'Final';
  if (left === 1) return 'Semifinals';
  if (left === 2) return 'Quarterfinals';
  return `Round ${String(round)}`;
}

const SECTION_TITLES = {
  all: 'Bracket',
  winners: 'Winners bracket',
  losers: 'Losers bracket',
  grand: 'Championship',
} as const;

function sectionKey(structure: Structure, stage: string): Section['key'] {
  if (structure.format !== 'double-elimination') return 'all';
  return stage === 'losers' ? 'losers' : stage === 'grand' ? 'grand' : 'winners';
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
  overrideRows: readonly OverrideRow[] = [],
  now: number = Date.now(),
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
  const { overrides, forfeits, tiebreaks } = toEngine(overrideRows);
  // A forfeit is the director's word for that match, so it replaces any result stored for it.
  const forfeited = new Set(forfeits.map((f) => f.match));
  const results = [...toResults(views).filter((r) => !forfeited.has(r.match)), ...forfeits];
  const state = resolve(structure, results, overrides, now);
  const byId = new Map(state.matches.map((m) => [m.id, m]));
  const rounds = new Map<string, Round>();
  const cards = new Map<string, MatchCard>();
  const sectionOf = new Map<string, Section['key']>();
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
      due: m.due,
      overdue: m.overdue,
      forfeit: m.forfeit,
    };
    cards.set(card.id, card);
    // A match the engine says is not needed (the grand-final reset before it is called for) is
    // kept for lookups but never listed.
    // Nor is one that depends on a result that is not in yet (`playedIf`): it shows only once the
    // engine calls for it.
    if (m.status === 'skipped' || (spec.playedIf && m.status === 'waiting')) continue;
    round.matches.push(card);
    rounds.set(key, round);
    sectionOf.set(key, sectionKey(structure, spec.stage));
  }
  const sections = new Map<Section['key'], Section>();
  for (const [key, round] of rounds) {
    const k = sectionOf.get(key) ?? 'all';
    const sec = sections.get(k) ?? { key: k, title: SECTION_TITLES[k], rounds: [] };
    sec.rounds.push(round);
    sections.set(k, sec);
  }
  const withdrawn = new Set(overrides.flatMap((o) => (o.kind === 'withdraw' ? [o.entrant] : [])));
  const roundRobin = structure.format === 'round-robin';
  const table: TableResult | null = roundRobin
    ? buildTable(structure, state, names, tiebreaks, withdrawn)
    : null;
  // In a round robin the winner is the sole first place, after any recorded tiebreak.
  const champ = table ? (tableWinner(table)?.entry ?? null) : state.champion;
  return {
    format: roundRobin
      ? 'round-robin'
      : structure.format === 'double-elimination'
        ? 'double-elimination'
        : 'single-elimination',
    table: table?.rows ?? null,
    appliedTiebreaks: table?.applied ?? new Set<string>(),
    rounds: [...rounds.values()],
    sections: [...sections.values()],
    champion: champ ? { id: champ, name: names.get(champ) ?? 'Player' } : null,
    matches: cards,
    views,
    state,
    withdrawn,
    flags: state.flags,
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

export interface Preview {
  diff: Diff;
  after: Tournament;
  /** Things the engine noticed, such as the same player twice. Shown, never blocking. */
  flags: readonly Flag[];
  /** Round robin: entries whose place in the table changes, and the winner before and after. */
  rankChanges: { entry: string; before: number | null; after: number | null }[];
  winnerChange: { before: string | null; after: string | null } | null;
}

/**
 * What a change would do, before it is saved: the engine's own diff of the bracket without it and
 * with it. `add` is a new change; `revert` is the id of one to take back.
 */
export function previewChange(
  settings: Settings,
  entries: readonly BracketEntry[],
  reports: readonly ReportRow[],
  racks: readonly RackRow[],
  overrideRows: readonly OverrideRow[],
  change: { add: NewOverride } | { revert: string },
  now: number = Date.now(),
): Preview {
  const before = buildTournament(settings, entries, reports, racks, overrideRows, now);
  const rows =
    'add' in change
      ? [
          ...overrideRows,
          {
            id: 'preview',
            kind: change.add.kind,
            payload: toPayload(change.add),
            createdBy: '',
            createdAt: '9999-12-31T00:00:00Z',
            revertedAt: null,
          },
        ]
      : overrideRows.map((r) =>
          r.id === change.revert ? { ...r, revertedAt: '9999-12-31T00:00:00Z' } : r,
        );
  const after = buildTournament(settings, entries, reports, racks, rows, now);
  const rankOf = (t: Tournament): Map<string, number | null> =>
    new Map((t.table ?? []).map((r) => [r.entry, r.place]));
  const rb = rankOf(before);
  const ra = rankOf(after);
  const rankChanges = [...ra]
    .filter(([id, place]) => rb.get(id) !== place)
    .map(([entry, after]) => ({ entry, before: rb.get(entry) ?? null, after }));
  const winnerChange =
    after.format === 'round-robin' && before.champion?.id !== after.champion?.id
      ? { before: before.champion?.id ?? null, after: after.champion?.id ?? null }
      : null;
  return {
    diff: diff(before.state, after.state),
    after,
    flags: after.flags,
    rankChanges,
    winnerChange,
  };
}
