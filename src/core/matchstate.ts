import { reduceMatch, type MatchEvent, type MatchState } from '@djwirzz/pool-match';
import type { Result } from '@djwirzz/bracket-engine';
import type { RackRow, ReportRow } from './types.ts';

export interface EntryRef {
  id: string;
  personId: string;
  name: string;
}

/** A match as the app shows it, derived by pool-match from the stored racks (ADR 0005). */
export interface MatchView {
  key: string;
  entryA: string;
  entryB: string;
  /** In the order entryA, entryB. */
  score: [number, number];
  status: 'inProgress' | 'provisional' | 'confirmed';
  winner: string | null;
  disputed: boolean;
  /** The entry that reports it: the reporter's own entry, or entry A when a director entered it. */
  reporterEntry: string;
  /** Live racks, in order, newest last. */
  racks: { id: string; rackNo: number; winner: string }[];
}

/**
 * Turns the stored reports and racks into one view per reported match. The races come from the
 * bracket structure (`raceTo`), never from the database. Racks pool-match rejects (out of order,
 * after the win) are ignored here and are visible only to a director.
 */
export function deriveMatches(
  reports: readonly ReportRow[],
  racks: readonly RackRow[],
  entries: readonly EntryRef[],
  raceTo: (key: string) => number | null,
): Map<string, MatchView> {
  const out = new Map<string, MatchView>();
  const byEntry = new Map(entries.map((e) => [e.id, e]));
  for (const r of reports) {
    const goal = raceTo(r.matchKey);
    const a = byEntry.get(r.entryA);
    const b = byEntry.get(r.entryB);
    if (goal === null || !a || !b) continue;
    const reporterEntry =
      entries.find((e) => e.personId === r.reporter && (e.id === r.entryA || e.id === r.entryB))
        ?.id ?? r.entryA;
    const live = racks
      .filter((k) => k.matchKey === r.matchKey && !k.voided)
      .sort((x, y) => x.rackNo - y.rackNo);
    const events: MatchEvent[] = live.map((k) => ({
      v: 1,
      type: 'rackWon',
      id: k.id,
      matchId: r.matchKey,
      by: reporterEntry,
      at: Date.parse(k.createdAt) || 0,
      rack: k.rackNo,
      winner: k.winnerEntry,
    }));
    const base = {
      v: 1,
      id: r.matchKey,
      players: [
        { id: r.entryA, name: a.name },
        { id: r.entryB, name: b.name },
      ],
      raceTo: goal,
    } as const;
    let state: MatchState = reduceMatch(base, events).state;
    if (r.confirmed && state.status === 'provisional') {
      const other = reporterEntry === r.entryA ? r.entryB : r.entryA;
      state = reduceMatch(base, [
        ...events,
        {
          v: 1,
          type: 'resultConfirmed',
          id: `${r.matchKey}:confirm`,
          matchId: r.matchKey,
          by: other,
          at: 0,
        },
      ]).state;
    }
    out.set(r.matchKey, {
      key: r.matchKey,
      entryA: r.entryA,
      entryB: r.entryB,
      score: [state.score[0], state.score[1]],
      status: state.status,
      winner: state.winner,
      disputed: r.disputed && !r.confirmed,
      reporterEntry,
      racks: state.racks.map((k) => ({
        id: k.eventId,
        rackNo: k.rack,
        winner: k.winner,
      })),
    });
  }
  return out;
}

/** Only confirmed matches are facts for the bracket; provisional ones do not advance it. */
export function toResults(views: ReadonlyMap<string, MatchView>): Result[] {
  const results: Result[] = [];
  for (const v of views.values()) {
    if (v.status !== 'confirmed' || v.winner === null) continue;
    const [sa, sb] = v.score;
    const winnerIsA = v.winner === v.entryA;
    results.push({
      match: v.key,
      winner: v.winner,
      score: { winner: winnerIsA ? sa : sb, loser: winnerIsA ? sb : sa },
    });
  }
  return results;
}

export type Need = { key: string; reason: 'disputed' | 'toConfirm' };

/** What a director must look at: disputes first, then results waiting for the other player. */
export function needsYou(views: ReadonlyMap<string, MatchView>): Need[] {
  const all = [...views.values()];
  return [
    ...all.filter((v) => v.disputed).map((v): Need => ({ key: v.key, reason: 'disputed' })),
    ...all
      .filter((v) => !v.disputed && v.status === 'provisional')
      .map((v): Need => ({ key: v.key, reason: 'toConfirm' })),
  ];
}
