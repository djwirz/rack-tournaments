import type { Override, Result } from '@djwirzz/bracket-engine';

/** An override as stored (ADR 0012): a kind and a versioned payload, set by a director. */
export interface OverrideRow {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  createdBy: string;
  createdAt: string;
  revertedAt: string | null;
}

export type NewOverride =
  | { kind: 'withdraw'; entrant: string }
  | { kind: 'forfeit'; match: string; winner: string }
  | { kind: 'setSlot'; match: string; slot: 0 | 1; entrant: string }
  | { kind: 'setLength'; match: string; raceTo: number }
  | { kind: 'setDeadline'; match: string; due: number }
  /** Round robin (ADR 0013): the order of entries still level, best first, and how it was settled. */
  | { kind: 'tiebreak'; entrants: string[]; how: 'game' | 'coin' };

/** The payload that goes to the database: the fields plus the version. */
export function toPayload(o: NewOverride): Record<string, unknown> {
  const payload: Record<string, unknown> = { v: 1, ...o };
  delete payload['kind'];
  return payload;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Reads a stored row back into a typed change, or null for one this version cannot read. */
export function parseOverride(row: Pick<OverrideRow, 'kind' | 'payload'>): NewOverride | null {
  const p = row.payload;
  switch (row.kind) {
    case 'withdraw':
      return str(p['entrant']) ? { kind: 'withdraw', entrant: p['entrant'] } : null;
    case 'forfeit':
      return str(p['match']) && str(p['winner'])
        ? { kind: 'forfeit', match: p['match'], winner: p['winner'] }
        : null;
    case 'setSlot':
      return str(p['match']) && str(p['entrant']) && (p['slot'] === 0 || p['slot'] === 1)
        ? { kind: 'setSlot', match: p['match'], slot: p['slot'], entrant: p['entrant'] }
        : null;
    case 'setLength':
      return str(p['match']) && typeof p['raceTo'] === 'number' && p['raceTo'] >= 1
        ? { kind: 'setLength', match: p['match'], raceTo: p['raceTo'] }
        : null;
    case 'setDeadline':
      return str(p['match']) && typeof p['due'] === 'number'
        ? { kind: 'setDeadline', match: p['match'], due: p['due'] }
        : null;
    case 'tiebreak': {
      const e = p['entrants'];
      return Array.isArray(e) &&
        e.length >= 2 &&
        e.every(str) &&
        new Set(e).size === e.length &&
        (p['how'] === 'game' || p['how'] === 'coin')
        ? { kind: 'tiebreak', entrants: e, how: p['how'] }
        : null;
    }
    default:
      return null;
  }
}

/** A recorded tiebreak (ADR 0013). The engine never sees these. */
export interface Tiebreak {
  entrants: string[];
  how: 'game' | 'coin';
}

/**
 * What the engine gets: its own overrides, and forfeits as results (flagged, no score). Reverted
 * rows and rows this version cannot read are left out. Order is the order stored.
 */
export function toEngine(rows: readonly OverrideRow[]): {
  overrides: Override[];
  forfeits: Result[];
  tiebreaks: Tiebreak[];
} {
  const overrides: Override[] = [];
  const forfeits: Result[] = [];
  const tiebreaks: Tiebreak[] = [];
  const sorted = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const row of sorted) {
    if (row.revertedAt !== null) continue;
    const o = parseOverride(row);
    if (!o) continue;
    switch (o.kind) {
      case 'forfeit':
        forfeits.push({ match: o.match, winner: o.winner, forfeit: true });
        break;
      case 'withdraw':
        overrides.push({ kind: 'withdraw', entrant: o.entrant });
        break;
      case 'setSlot':
        overrides.push({ kind: 'setSlot', match: o.match, slot: o.slot, entrant: o.entrant });
        break;
      case 'setLength':
        overrides.push({ kind: 'setLength', match: o.match, raceTo: o.raceTo });
        break;
      case 'setDeadline':
        overrides.push({ kind: 'setDeadline', match: o.match, due: o.due });
        break;
      case 'tiebreak':
        tiebreaks.push({ entrants: o.entrants, how: o.how });
        break;
    }
  }
  return { overrides, forfeits, tiebreaks };
}

export interface Namer {
  entry: (id: string) => string;
  match: (key: string) => string;
}

/** A change in plain words, for the override list, the diff panel and the audit view. */
export function describeChange(o: NewOverride, n: Namer): string {
  switch (o.kind) {
    case 'withdraw':
      return `${n.entry(o.entrant)} withdraws; their unplayed matches go to the other player`;
    case 'forfeit':
      return `${n.match(o.match)}: ${n.entry(o.winner)} wins by forfeit`;
    case 'setSlot':
      return `${n.entry(o.entrant)} goes in place ${String(o.slot + 1)} of ${n.match(o.match)}`;
    case 'setLength':
      return `${n.match(o.match)} is first to ${String(o.raceTo)}`;
    case 'setDeadline':
      return `${n.match(o.match)} is due ${new Date(o.due).toLocaleString()}`;
    case 'tiebreak':
      return `Tie broken by ${o.how === 'game' ? 'a game' : 'a coin flip'}: ${o.entrants.map((id) => n.entry(id)).join(', then ')}`;
  }
}
