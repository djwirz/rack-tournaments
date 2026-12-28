import { standings, type State, type Structure } from '@djwirzz/bracket-engine';
import type { Tiebreak } from './overrides.ts';

/** One line of a round robin's table, as the engine reports it plus any recorded tiebreak. */
export interface TableRow {
  entry: string;
  name: string;
  played: number;
  wins: number;
  losses: number;
  gamesWon: number;
  gamesLost: number;
  gameDifference: number;
  /** The place shown: the engine's, or the position a recorded tiebreak gave inside a tie. */
  place: number | null;
  /** The engine's own place (shared when entries are level). */
  enginePlace: number | null;
  /** Still level with another entry after any tiebreak. */
  tied: boolean;
  brokenBy: 'game' | 'coin' | null;
  withdrawn: boolean;
}

export interface TableResult {
  rows: TableRow[];
  /** Tiebreaks that applied to a tied group, by their entrants joined with a comma. */
  applied: Set<string>;
  /** Everyone is done: no match is waiting or ready. */
  complete: boolean;
}

/** The key a tiebreak is known by, for "applied" checks. */
export const tiebreakKey = (t: Pick<Tiebreak, 'entrants'>): string => t.entrants.join(',');

/**
 * The engine's table with recorded tiebreaks laid over it (ADR 0013). A tiebreak only orders the
 * entries the engine reports with one shared place, and only when it names exactly that group; a
 * result that has since changed the tie makes it inapplicable. A later tiebreak for the same
 * group replaces an earlier one. The engine's numbers are never changed.
 */
export function buildTable(
  structure: Structure,
  state: State,
  names: ReadonlyMap<string, string>,
  tiebreaks: readonly Tiebreak[],
  withdrawn: ReadonlySet<string> = new Set(),
): TableResult {
  const played = new Map<string, number>();
  for (const m of state.matches) {
    if (m.status !== 'complete') continue;
    for (const id of m.slots) if (id !== null) played.set(id, (played.get(id) ?? 0) + 1);
  }
  const engine = standings(structure, state);
  const groups = new Map<number | null, string[]>();
  engine.forEach((r, i) => {
    const key = r.place ?? -(i + 1);
    const g = groups.get(key) ?? [];
    g.push(r.entrant);
    groups.set(key, g);
  });
  const order = new Map<string, { place: number | null; broken: 'game' | 'coin' | null }>();
  const applied = new Set<string>();
  for (const [place, ids] of groups) {
    if (place === null || place < 0 || ids.length < 2) continue;
    const want = [...ids].sort().join(',');
    let chosen: Tiebreak | null = null;
    for (const t of tiebreaks) {
      if (t.entrants.length === ids.length && [...t.entrants].sort().join(',') === want) chosen = t;
    }
    if (!chosen) continue;
    applied.add(tiebreakKey(chosen));
    chosen.entrants.forEach((id, i) => order.set(id, { place: place + i, broken: chosen.how }));
  }
  const rows: TableRow[] = engine.map((r) => {
    const o = order.get(r.entrant);
    const level = r.place !== null && (groups.get(r.place)?.length ?? 1) > 1;
    return {
      entry: r.entrant,
      name: names.get(r.entrant) ?? 'Player',
      played: played.get(r.entrant) ?? 0,
      wins: r.wins,
      losses: r.losses,
      gamesWon: r.gamesWon,
      gamesLost: r.gamesLost,
      gameDifference: r.gameDifference,
      place: o ? o.place : r.place,
      enginePlace: r.place,
      tied: level && !o,
      brokenBy: o?.broken ?? null,
      withdrawn: withdrawn.has(r.entrant),
    };
  });
  // Best first: by shown place; entries level keep the engine's order.
  const index = new Map(engine.map((r, i) => [r.entrant, i]));
  rows.sort(
    (a, b) =>
      (a.place ?? Number.MAX_SAFE_INTEGER) - (b.place ?? Number.MAX_SAFE_INTEGER) ||
      (index.get(a.entry) ?? 0) - (index.get(b.entry) ?? 0),
  );
  const complete = state.matches.every((m) => m.status === 'complete' || m.status === 'skipped');
  return { rows, applied, complete };
}

/** The winner of a round robin: everyone done and one entry alone in first place. */
export function tableWinner(t: TableResult): TableRow | null {
  if (!t.complete) return null;
  const first = t.rows.filter((r) => r.place === 1);
  return first.length === 1 ? (first[0] ?? null) : null;
}
