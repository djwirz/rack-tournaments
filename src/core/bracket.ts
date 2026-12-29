import {
  diff,
  generate,
  resolve,
  type Diff,
  type Flag,
  type MatchState,
  type Override,
  type Result,
  type State,
  type Structure,
  type SlotRef,
} from '@djwirzz/bracket-engine';
import {
  toEngine,
  toPayload,
  type NewOverride,
  type OverrideRow,
  type Tiebreak,
} from './overrides.ts';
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
  /**
   * A result was stored for this match with two other players than the ones the bracket has in it
   * (a mistaken or hostile report). It does not count, and blocks the real players until a director
   * clears it.
   */
  misreported: boolean;
}

export interface Tournament {
  format: 'single-elimination' | 'round-robin' | 'double-elimination' | 'groups-to-bracket';
  /** Groups into a bracket (ADR 0017): one table per group; empty for every other format. */
  groups: GroupView[];
  /** Groups into a bracket: bracket seats the groups left open, for a director to fill. */
  openSeats: OpenSeat[];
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

/** One group of a groups-into-a-bracket tournament, with its table (ADR 0017). */
export interface GroupView {
  index: number;
  title: string;
  /** How many from this group go on to the bracket. */
  advance: number;
  rows: TableRow[];
  /** Every match of this group is done. */
  complete: boolean;
}

/** A bracket seat that needs a director: the groups are done and a tie could not be broken. */
export interface OpenSeat {
  /** The engine's qualifier rank (the seat in the bracket's seeding). */
  rank: number;
  group: number;
  /** The place in the group that this seat is for. */
  place: number;
  /** Entries still level for it. */
  candidates: string[];
  match: string;
  slot: 0 | 1;
}

export interface Section {
  key: 'all' | 'winners' | 'losers' | 'grand' | 'groups';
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

/** The format of the bracket itself: the groups format plays a single or double elimination. */
function bracketKind(structure: Structure): Structure['format'] {
  return structure.format === 'groups-to-bracket'
    ? (structure.bracket ?? 'single-elimination')
    : structure.format;
}

const groupName = (g: number): string =>
  `Group ${g < 26 ? String.fromCharCode(65 + g) : String(g + 1)}`;

function roundTitle(structure: Structure, round: number, stage: string, group?: number): string {
  if (stage === 'group') return `${groupName(group ?? 0)} · Round ${String(round)}`;
  if (stage === 'third') return 'Third place';
  if (structure.format === 'round-robin') return `Round ${String(round)}`;
  if (bracketKind(structure) === 'double-elimination') {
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
  groups: 'Groups',
} as const;

function sectionKey(structure: Structure, stage: string): Section['key'] {
  if (stage === 'group') return 'groups';
  if (bracketKind(structure) !== 'double-elimination') return 'all';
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
  const { overrides: given, forfeits, tiebreaks } = toEngine(overrideRows);
  // A director's race-length change must count when the score is read, not only on the card: the
  // engine's own answer (with no results yet) carries each match's length with overrides applied.
  const raceTo = new Map(resolve(structure, [], given, now).matches.map((m) => [m.id, m.raceTo]));
  const views = deriveMatches(
    reports,
    racks,
    entries.map((e) => ({ id: e.id, personId: e.personId, name: e.name })),
    (key) => raceTo.get(key) ?? null,
  );
  const withdrawn = new Set(given.flatMap((o) => (o.kind === 'withdraw' ? [o.entrant] : [])));
  // A forfeit is the director's word for that match, so it replaces any result stored for it.
  const forfeited = new Set(forfeits.map((f) => f.match));
  const results = [...toResults(views).filter((r) => !forfeited.has(r.match)), ...forfeits];
  const grouped = structure.format === 'groups-to-bracket';
  let overrides: Override[] = given;
  let groups: GroupView[] = [];
  let groupApplied = new Set<string>();
  let openSeats: OpenSeat[] = [];
  let state = resolve(structure, results, overrides, now);
  if (grouped) {
    const g = deriveGroups(structure, results, given, tiebreaks, names, withdrawn, now);
    groups = g.groups;
    groupApplied = g.applied;
    // A tiebreak fills the seat the engine left open; a director's own setSlot still wins.
    overrides = [...g.fills, ...given];
    state = resolve(structure, results, overrides, now);
    openSeats = g.open.filter((o) => {
      const m = state.matches.find((x) => x.id === o.match);
      return m !== undefined && m.slots[o.slot] === null;
    });
  }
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
    const key = `${spec.stage}:${String(spec.group ?? '')}:${String(spec.round)}`;
    const round = rounds.get(key) ?? {
      round: spec.round,
      title: roundTitle(structure, spec.round, spec.stage, spec.group),
      matches: [],
    };
    const misreported =
      view !== undefined &&
      m.slots[0] !== null &&
      m.slots[1] !== null &&
      !(
        (view.entryA === m.slots[0] && view.entryB === m.slots[1]) ||
        (view.entryA === m.slots[1] && view.entryB === m.slots[0])
      );
    const card: MatchCard = {
      id: spec.id,
      stage: spec.stage,
      round: spec.round,
      raceTo: m.raceTo,
      status: m.status,
      slots: [label(0), label(1)],
      entries: [m.slots[0], m.slots[1]],
      play:
        view && !misreported
          ? view.status === 'inProgress' && view.racks.length === 0
            ? 'none'
            : view.status
          : 'none',
      score: view && !misreported ? view.score : null,
      disputed: !misreported && (view?.disputed ?? false),
      misreported,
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
        : grouped
          ? 'groups-to-bracket'
          : 'single-elimination',
    groups,
    openSeats,
    table: table?.rows ?? null,
    appliedTiebreaks: table?.applied ?? groupApplied,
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

/**
 * Groups into a bracket: a table for each group, and the bracket seats a recorded tiebreak fills.
 * The engine ranks each group and leaves a seat open where a place is shared or missing; this
 * reads that, lays recorded tiebreaks over each group's table (as for a round robin, ADR 0014) and
 * proposes a `setSlot` for each open seat that a tiebreak settles. No rule is decided here.
 */
function deriveGroups(
  structure: Structure,
  results: readonly Result[],
  given: readonly Override[],
  tiebreaks: readonly Tiebreak[],
  names: ReadonlyMap<string, string>,
  withdrawn: ReadonlySet<string>,
  now: number,
): { groups: GroupView[]; applied: Set<string>; fills: Override[]; open: OpenSeat[] } {
  const advance = structure.advance ?? 1;
  // The engine's own answer, before any seat is filled by hand, tells which seats are open.
  const base = resolve(
    structure,
    results,
    given.filter((o) => o.kind !== 'setSlot' || /^G\d/.test(o.match)),
    now,
  );
  const groupMatches = base.matches.filter((m) => m.stage === 'group');
  const groupsDone = groupMatches.every((m) => m.status === 'complete' || m.status === 'skipped');
  const applied = new Set<string>();
  const views: GroupView[] = [];
  const seats: { group: number; place: number; rows: TableRow[] }[] = [];
  (structure.groups ?? []).forEach((members, g) => {
    const prefix = `G${String(g + 1)}`;
    const own: MatchState[] = groupMatches
      .filter((m) => m.id.startsWith(`${prefix}R`))
      .map((m) => ({ ...m, id: m.id.slice(prefix.length), stage: 'main' as const }));
    const sub = generate(
      { format: 'round-robin', raceTo: 1 },
      members.map((id) => ({ id })),
    );
    const subState: State = { v: 1, matches: own, champion: null, flags: [] };
    const table = buildTable(sub, subState, names, tiebreaks, withdrawn);
    for (const k of table.applied) applied.add(k);
    views.push({
      index: g,
      title: groupName(g),
      advance,
      rows: table.rows,
      complete: table.complete,
    });
    for (let place = 1; place <= Math.min(advance, members.length); place++) {
      seats.push({ group: g, place, rows: table.rows });
    }
  });
  const fills: Override[] = [];
  const open: OpenSeat[] = [];
  if (!groupsDone) return { groups: views, applied, fills, open };
  // Open ranks: the bracket slots the engine left empty with no help from a director.
  const slotOf = new Map<number, { match: string; slot: 0 | 1 }>();
  for (const spec of structure.matches) {
    spec.slots.forEach((ref, i) => {
      if (ref.kind === 'qualifier') slotOf.set(ref.rank, { match: spec.id, slot: i === 0 ? 0 : 1 });
    });
  }
  const baseSlots = new Map(base.matches.map((m) => [m.id, m.slots]));
  const openRanks = [...slotOf]
    .filter(([, at]) => baseSlots.get(at.match)?.[at.slot] === null)
    .map(([rank]) => rank)
    .sort((a, b) => a - b);
  // A seat is open where its place is not held by exactly one entry in the engine's table. The
  // engine ranks open seats after the filled ones of the same place, then by group.
  const unsettled = seats
    .filter((s) => s.rows.filter((r) => r.enginePlace === s.place).length !== 1)
    .sort((a, b) => a.place - b.place || a.group - b.group);
  if (unsettled.length !== openRanks.length) return { groups: views, applied, fills, open };
  unsettled.forEach((seat, i) => {
    const rank = openRanks[i];
    const at = rank === undefined ? undefined : slotOf.get(rank);
    if (rank === undefined || !at) return;
    const holders = seat.rows.filter((r) => r.place === seat.place);
    const candidates = seat.rows.filter((r) => r.enginePlace === seat.place).map((r) => r.entry);
    const only = holders.length === 1 ? holders[0] : undefined;
    if (only && !only.tied) {
      fills.push({ kind: 'setSlot', match: at.match, slot: at.slot, entrant: only.entry });
    } else {
      open.push({ rank, group: seat.group, place: seat.place, candidates, ...at });
    }
  });
  return { groups: views, applied, fills, open };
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
    new Map(
      [...(t.table ?? []), ...t.groups.flatMap((g) => g.rows)].map((r) => [r.entry, r.place]),
    );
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
