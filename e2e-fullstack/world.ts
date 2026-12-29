// A tournament world for the full-stack tests: people, a tournament created and started through the
// real functions, and a reader that derives the bracket the way the app does (src/core/bracket.ts).
import { randomUUID } from 'node:crypto';
import { buildTournament, type BracketEntry, type Tournament } from '../src/core/bracket.ts';
import type { OverrideRow } from '../src/core/overrides.ts';
import type { RackRow, ReportRow } from '../src/core/types.ts';
import type { Settings } from '../src/core/settings.ts';
import { makePerson, type Person } from './support.ts';

export type Format =
  'single-elimination' | 'round-robin' | 'double-elimination' | 'groups-to-bracket';

export function settingsFor(format: Format, n: number, raceTo = 2): Settings {
  switch (format) {
    case 'groups-to-bracket': {
      const groups = Math.max(2, Math.min(8, Math.floor(n / 3)));
      const advance = Math.max(1, Math.min(2, Math.floor(n / groups) - 1));
      return { v: 1, config: { format, groups, advance, raceTo } };
    }
    default:
      return { v: 1, config: { format, raceTo } } as Settings;
  }
}

export interface World {
  tid: string;
  settings: Settings;
  owner: Person;
  director: Person;
  players: Person[];
  entryOf: Map<string, string>; // person id -> entry id
  personOfEntry: Map<string, Person>;
}

export async function rpc(p: Person, name: string, args: Record<string, unknown> = {}) {
  const r = await p.db.rpc(name, args);
  return { data: r.data as unknown, error: r.error?.message ?? null };
}

export async function makeWorld(
  format: Format,
  n: number,
  opts: { raceTo?: number; start?: boolean } = {},
): Promise<World> {
  const owner = await makePerson('Owner', { owner: true });
  const director = await makePerson('Director', { director: true });
  const settings = settingsFor(format, n, opts.raceTo ?? 2);
  const c = await rpc(director, 'create_tournament', {
    p_name: `${format} ${String(n)}`,
    p_format: format,
    p_settings: settings,
    p_buy_in_cents: null,
  });
  if (c.error) throw new Error('create_tournament: ' + c.error);
  const tid = c.data as string;
  const players: Person[] = [];
  const entryOf = new Map<string, string>();
  const personOfEntry = new Map<string, Person>();
  for (let i = 1; i <= n; i++) {
    const p = await makePerson(`P${String(i)}`);
    players.push(p);
    const r = await rpc(p, 'add_entry', { p_tournament: tid, p_person: p.id, p_seed: null });
    if (r.error) throw new Error('add_entry: ' + r.error);
    entryOf.set(p.id, r.data as string);
    personOfEntry.set(r.data as string, p);
  }
  if (opts.start !== false) {
    const s = await rpc(director, 'start_tournament', { p_tournament: tid });
    if (s.error) throw new Error('start_tournament: ' + s.error);
  }
  return { tid, settings, owner, director, players, entryOf, personOfEntry };
}

export interface Facts {
  entries: BracketEntry[];
  reports: ReportRow[];
  racks: RackRow[];
  overrides: OverrideRow[];
  status: string;
}

/** Everything stored for a tournament, read the way the app reads it (as a signed-in person). */
export async function readFacts(w: World, as: Person = w.director): Promise<Facts> {
  const db = as.db;
  const [e, rep, rk, ov, t] = await Promise.all([
    db
      .from('entries')
      .select('id,person_id,seed,withdrawn,profiles(display_name)')
      .eq('tournament_id', w.tid),
    db
      .from('match_reports')
      .select('match_key,entry_a,entry_b,reporter,confirmed_at,disputed_at')
      .eq('tournament_id', w.tid),
    db
      .from('rack_events')
      .select('id,match_key,rack_no,winner_entry,created_at,voided_at')
      .eq('tournament_id', w.tid),
    db
      .from('overrides')
      .select('id,kind,payload,created_by,created_at,reverted_at')
      .eq('tournament_id', w.tid)
      .order('created_at'),
    db.from('tournaments').select('status').eq('id', w.tid).single(),
  ]);
  for (const r of [e, rep, rk, ov, t]) if (r.error) throw new Error(r.error.message);
  type E = {
    id: string;
    person_id: string;
    seed: number | null;
    withdrawn: boolean;
    profiles: { display_name: string } | null;
  };
  return {
    entries: (e.data as unknown as E[]).map((x) => ({
      id: x.id,
      personId: x.person_id,
      name: x.profiles?.display_name ?? 'Player',
      seed: x.seed,
      withdrawn: x.withdrawn,
    })),
    reports: (
      rep.data as unknown as {
        match_key: string;
        entry_a: string;
        entry_b: string;
        reporter: string;
        confirmed_at: string | null;
        disputed_at: string | null;
      }[]
    ).map((r) => ({
      matchKey: r.match_key,
      entryA: r.entry_a,
      entryB: r.entry_b,
      reporter: r.reporter,
      confirmed: r.confirmed_at !== null,
      disputed: r.disputed_at !== null,
    })),
    racks: (
      rk.data as unknown as {
        id: string;
        match_key: string;
        rack_no: number;
        winner_entry: string;
        created_at: string;
        voided_at: string | null;
      }[]
    ).map((r) => ({
      id: r.id,
      matchKey: r.match_key,
      rackNo: r.rack_no,
      winnerEntry: r.winner_entry,
      createdAt: r.created_at,
      voided: r.voided_at !== null,
    })),
    overrides: (
      ov.data as unknown as {
        id: string;
        kind: string;
        payload: Record<string, unknown>;
        created_by: string;
        created_at: string;
        reverted_at: string | null;
      }[]
    ).map((r) => ({
      id: r.id,
      kind: r.kind,
      payload: r.payload,
      createdBy: r.created_by,
      createdAt: r.created_at,
      revertedAt: r.reverted_at,
    })),
    status: (t.data as unknown as { status: string }).status,
  };
}

export async function derive(
  w: World,
  as: Person = w.director,
): Promise<{ t: Tournament; facts: Facts }> {
  const facts = await readFacts(w, as);
  return {
    t: buildTournament(w.settings, facts.entries, facts.reports, facts.racks, facts.overrides),
    facts,
  };
}

/** Plays one match through the real functions. Returns the errors seen, if any. */
export async function playMatch(
  w: World,
  key: string,
  a: string,
  b: string,
  opts: {
    winner: string;
    raceTo: number;
    loserRacks?: number;
    confirm?: boolean;
    reporterIsA?: boolean;
  },
): Promise<string[]> {
  const errs: string[] = [];
  const reporterEntry = opts.reporterIsA === false ? b : a;
  const other = reporterEntry === a ? b : a;
  const rp = w.personOfEntry.get(reporterEntry)!;
  const op = w.personOfEntry.get(other)!;
  const loser = opts.winner === a ? b : a;
  const seq: string[] = [];
  const lr = Math.min(opts.loserRacks ?? 0, opts.raceTo - 1);
  for (let i = 0; i < lr; i++) seq.push(loser);
  for (let i = 0; i < opts.raceTo; i++) seq.push(opts.winner);
  let no = 1;
  for (const win of seq) {
    const r = await rpc(rp, 'report_rack', {
      p_rack: randomUUID(),
      p_tournament: w.tid,
      p_match_key: key,
      p_entry_a: a,
      p_entry_b: b,
      p_rack_no: no,
      p_winner: win,
    });
    if (r.error) errs.push('report_rack: ' + r.error);
    no++;
  }
  if (opts.confirm !== false) {
    const c = await rpc(op, 'confirm_match', { p_tournament: w.tid, p_match_key: key });
    if (c.error) errs.push('confirm_match: ' + c.error);
  }
  return errs;
}

/** Plays every match that can be played, the better seed always winning, until none is left. */
export async function playOut(w: World, limit = 500): Promise<number> {
  let played = 0;
  for (let i = 0; i < 500; i++) {
    if (played >= limit) return played;
    const { t, facts } = await derive(w);
    const seed = new Map(facts.entries.map((e) => [e.id, e.seed ?? 999]));
    const ready = [...t.matches.values()].filter(
      (m) => m.status === 'ready' && m.entries[0] && m.entries[1] && m.play !== 'confirmed',
    );
    if (ready.length === 0) return played;
    const m = ready[0]!;
    const [a, b] = m.entries as [string, string];
    const winner = (seed.get(a) ?? 999) <= (seed.get(b) ?? 999) ? a : b;
    const errs = await playMatch(w, m.id, a, b, { winner, raceTo: m.raceTo });
    if (errs.length > 0) throw new Error(`playOut ${m.id}: ${errs.join('; ')}`);
    played++;
  }
  throw new Error('playOut did not finish');
}
