import { reduceMatch, type MatchEvent } from '@djwirzz/pool-match';

/**
 * Play now (ADR 0019): the two payloads that cross between this app and the clock, both `v: 1`,
 * both carried in a URL fragment (never sent to a server) and neither holding a credential.
 *
 * - Out: the match as the clock needs it (`encodeOut`).
 * - Back: the racks the clock saved (`parseBack`), checked against the match here before anything is sent.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Longest series pool-match allows is race to 99: 197 racks; a bundle is far below this. */
export const MAX_RACKS = 199;
export const MAX_CODE_LENGTH = 32_000;

export interface OutMatch {
  /** The bracket's match key, opaque to the clock; it comes back unchanged. */
  match: string;
  /** Entry ids are the players' ids in pool-match; the clock treats them as opaque text. */
  players: [{ id: string; name: string }, { id: string; name: string }];
  raceTo: number;
  breakRule?: 'alternate' | 'winnerBreaks' | 'loserBreaks' | 'none';
  /** Where "Send result" goes back to, without the `/r/<code>` part. The clock checks its own allowlist. */
  returnTo: string;
}

export interface BackRack {
  id: string;
  rack: number;
  winner: string;
}

export interface Back {
  v: 1;
  match: string;
  racks: BackRack[];
}

export function toCode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromCode(code: string): unknown {
  if (code.length === 0 || code.length > MAX_CODE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(code))
    throw new Error('bad code');
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/** The fragment the clock opens from: `pm=<code>`; the caller puts it after the clock's address and `#`. */
export function encodeOut(out: OutMatch): string {
  return `pm=${toCode({ v: 1, ...out })}`;
}

export type BackResult = { ok: true; back: Back } | { ok: false; reason: string };

/** Accepts the bare code, or a whole pasted link (the part after `/r/`). Never throws. */
export function parseBack(text: string): BackResult {
  const bad = (reason: string): BackResult => ({ ok: false, reason });
  let code = text.trim();
  const at = code.lastIndexOf('/r/');
  if (at >= 0) code = code.slice(at + 3);
  let raw: unknown;
  try {
    raw = fromCode(code);
  } catch {
    return bad('That is not a result from the clock.');
  }
  if (typeof raw !== 'object' || raw === null) return bad('That is not a result from the clock.');
  const o = raw as Record<string, unknown>;
  if (o['v'] !== 1) return bad('That result is from a newer version. Update this app.');
  if (typeof o['match'] !== 'string' || !Array.isArray(o['racks']))
    return bad('That is not a result from the clock.');
  const racks = o['racks'] as unknown[];
  if (racks.length === 0) return bad('That result has no racks in it.');
  if (racks.length > MAX_RACKS) return bad('That result has too many racks.');
  const out: BackRack[] = [];
  for (const r of racks) {
    const x = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    if (
      typeof x['id'] !== 'string' ||
      !UUID.test(x['id']) ||
      typeof x['winner'] !== 'string' ||
      typeof x['rack'] !== 'number' ||
      !Number.isInteger(x['rack'])
    )
      return bad('That is not a result from the clock.');
    out.push({ id: x['id'], rack: x['rack'], winner: x['winner'] });
  }
  return { ok: true, back: { v: 1, match: o['match'], racks: out } };
}

export interface MatchFacts {
  key: string;
  entryA: string;
  entryB: string;
  raceTo: number;
}

export type CheckResult = { ok: true; racks: BackRack[] } | { ok: false; reason: string };

/**
 * Replays the racks with pool-match against the match as this app has it. The clock's word is a
 * claim, as any player's is (ADR 0006); this only keeps a wrong match, wrong players or a series that
 * runs past the win from being stored.
 */
export function checkBack(back: Back, m: MatchFacts): CheckResult {
  if (back.match !== m.key) return { ok: false, reason: 'That result is for a different match.' };
  const ids = new Set(back.racks.map((r) => r.id));
  if (ids.size !== back.racks.length)
    return { ok: false, reason: 'That result repeats a rack. Play it again on the clock.' };
  const events: MatchEvent[] = back.racks.map((r) => ({
    v: 1,
    type: 'rackWon',
    id: r.id,
    matchId: m.key,
    by: m.entryA,
    at: 0,
    rack: r.rack,
    winner: r.winner,
  }));
  const { rejected } = reduceMatch(
    {
      v: 1,
      id: m.key,
      players: [
        { id: m.entryA, name: 'A' },
        { id: m.entryB, name: 'B' },
      ],
      raceTo: m.raceTo,
    },
    events,
  );
  const first = rejected[0];
  if (!first) return { ok: true, racks: back.racks };
  switch (first.reason) {
    case 'invalidWinner':
    case 'notAPlayer':
      return { ok: false, reason: 'That result has players this match does not have.' };
    case 'matchComplete':
      return {
        ok: false,
        reason: `That result goes on after someone won a race to ${String(m.raceTo)}.`,
      };
    default:
      return { ok: false, reason: 'The racks in that result are out of order.' };
  }
}
