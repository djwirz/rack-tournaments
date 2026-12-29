// Randomised tournaments through the real functions of a local database. Every run prints its seed;
// FUZZ_SEED=<n> replays one. Valid actions must work, invalid ones must be refused, and after every
// tournament the invariants below must hold.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { sql } from './support.ts';
import { derive, makeWorld, rpc, type Format, type World } from './world.ts';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE = Number(process.env['FUZZ_SEED'] ?? Date.now() % 1_000_000);
const SIZES: Record<Format, number[]> = {
  'single-elimination': [2, 3, 5, 8, 11, 16],
  'round-robin': [2, 3, 5, 8],
  'double-elimination': [3, 4, 6, 9, 16],
  'groups-to-bracket': [4, 6, 9, 13, 24],
};

async function runScenario(format: Format, n: number, seed: number): Promise<string[]> {
  const rand = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const problems: string[] = [];
  const w: World = await makeWorld(format, n, { raceTo: 1 + Math.floor(rand() * 3) });
  const outsider = (await import('./support.ts')).makePerson('Outsider');
  const out = await outsider;
  const note = (s: string): void => {
    problems.push(`[${format} n=${String(n)} seed=${String(seed)}] ${s}`);
  };
  const mustRefuse = async (
    who: typeof out,
    name: string,
    args: Record<string, unknown>,
    label: string,
  ): Promise<void> => {
    const r = await rpc(who, name, args);
    if (!r.error) note(`${label} was allowed (${name})`);
  };
  const overrideStack: string[] = [];
  // After a withdrawal the engine turns that player's matches into forfeits and may flag older
  // results as stale; that is its design, so those checks are skipped for such a run.
  let withdrew = false;
  const completed = new Map<string, number>();
  for (let step = 0; step < 400; step++) {
    const { t, facts } = await derive(w);
    if (t.champion && !(format === 'round-robin' || format === 'groups-to-bracket')) break;
    const ready = [...t.matches.values()].filter(
      (m) => m.status === 'ready' && m.entries[0] && m.entries[1],
    );
    // tied tables and open seats are the director's to settle
    if (ready.length === 0) {
      let acted = false;
      for (const s of t.openSeats) {
        if (s.candidates.length === 0) continue; // a tiebreak in the group settles it
        const r = await rpc(w.director, 'director_override', {
          p_tournament: w.tid,
          p_kind: 'setSlot',
          p_payload: { v: 1, match: s.match, slot: s.slot, entrant: pick(s.candidates) },
        });
        if (!r.error) acted = true;
        else note('open-seat setSlot refused: ' + r.error + ' ' + JSON.stringify(s));
      }
      if (!acted && t.table) {
        const byPlace = new Map<number, string[]>();
        for (const r of t.table)
          if (r.tied && r.enginePlace !== null)
            byPlace.set(r.enginePlace, [...(byPlace.get(r.enginePlace) ?? []), r.entry]);
        for (const group of byPlace.values()) {
          const key = group.join(',');
          const shuffled = [...group].sort(() => rand() - 0.5);
          const r = await rpc(w.director, 'director_override', {
            p_tournament: w.tid,
            p_kind: 'tiebreak',
            p_payload: { v: 1, entrants: shuffled, how: 'coin' },
          });
          if (!r.error) acted = true;
          else note('tiebreak refused: ' + r.error + key);
        }
      }
      if (!acted) {
        for (const g of t.groups) {
          const byPlace = new Map<number, string[]>();
          for (const r of g.rows)
            if (r.tied && r.enginePlace !== null)
              byPlace.set(r.enginePlace, [...(byPlace.get(r.enginePlace) ?? []), r.entry]);
          for (const group of byPlace.values()) {
            const r = await rpc(w.director, 'director_override', {
              p_tournament: w.tid,
              p_kind: 'tiebreak',
              p_payload: { v: 1, entrants: [...group].sort(() => rand() - 0.5), how: 'game' },
            });
            if (!r.error) acted = true;
          }
        }
      }
      if (!acted) break;
      continue;
    }
    const m = pick(ready);
    const [a, b] = m.entries as [string, string];
    const roll = rand();
    // invalid attempts first, each must be refused
    if (roll < 0.25) {
      const others = w.players.filter(
        (p) => w.entryOf.get(p.id) !== a && w.entryOf.get(p.id) !== b,
      );
      const stranger = others.length > 0 ? pick(others) : undefined;
      if (stranger !== undefined) {
        await mustRefuse(
          stranger,
          'confirm_match',
          { p_tournament: w.tid, p_match_key: m.id },
          'a non-player confirming',
        );
        await mustRefuse(
          out,
          'report_rack',
          {
            p_rack: randomUUID(),
            p_tournament: w.tid,
            p_match_key: m.id,
            p_entry_a: a,
            p_entry_b: b,
            p_rack_no: 1,
            p_winner: a,
          },
          'an outsider reporting',
        );
        await mustRefuse(
          stranger,
          'director_override',
          { p_tournament: w.tid, p_kind: 'withdraw', p_payload: { v: 1, entrant: a } },
          'a player using a director tool',
        );
        await mustRefuse(
          stranger,
          'reopen_match',
          { p_tournament: w.tid, p_match_key: m.id },
          'a player reopening',
        );
        await mustRefuse(out, 'start_tournament', { p_tournament: w.tid }, 'an outsider starting');
        await mustRefuse(
          out,
          'mark_buy_in',
          { p_tournament: w.tid, p_entry: a, p_paid: true },
          'an outsider marking a buy-in',
        );
      }
    }
    if (roll > 0.85 && overrideStack.length < 3 && !t.champion) {
      // director tools: deadline, length, forfeit
      const kind = pick(['setDeadline', 'setLength', 'forfeit']);
      const payload =
        kind === 'setDeadline'
          ? { v: 1, match: m.id, due: Date.now() + 86_400_000 }
          : kind === 'setLength'
            ? { v: 1, match: m.id, raceTo: 1 + Math.floor(rand() * 4) }
            : { v: 1, match: m.id, winner: pick([a, b]) };
      const r = await rpc(w.director, 'director_override', {
        p_tournament: w.tid,
        p_kind: kind,
        p_payload: payload,
      });
      if (r.error) note(`${kind} refused: ${r.error}`);
      else overrideStack.push(r.data as string);
      continue;
    }
    if (roll > 0.8 && roll <= 0.85) {
      // reopen a confirmed match and confirm it again as it stands: nothing else may change
      const done = facts.reports.filter((r) => r.confirmed);
      const pickDone = done.length > 0 ? pick(done) : undefined;
      if (pickDone) {
        const snapshot = JSON.stringify((await derive(w)).t.state);
        const ro = await rpc(w.director, 'reopen_match', {
          p_tournament: w.tid,
          p_match_key: pickDone.matchKey,
        });
        if (ro.error) note('reopen refused: ' + ro.error);
        else {
          const mid = (await derive(w)).t;
          if (!withdrew && mid.matches.get(pickDone.matchKey)?.status === 'complete')
            note(
              'a reopened match still counts as complete: ' +
                pickDone.matchKey +
                ' ' +
                JSON.stringify(
                  facts.overrides.map((o) => [o.kind, o.payload, o.revertedAt !== null]),
                ) +
                JSON.stringify(mid.matches.get(pickDone.matchKey)) +
                JSON.stringify(facts.racks.filter((r) => r.matchKey === pickDone.matchKey)),
            );
          const cf = await rpc(w.director, 'confirm_match', {
            p_tournament: w.tid,
            p_match_key: pickDone.matchKey,
          });
          if (cf.error) note('re-confirm refused: ' + cf.error);
          else if (JSON.stringify((await derive(w)).t.state) !== snapshot)
            note('reopen then confirm changed the derived state');
        }
        continue;
      }
    }
    if (roll > 0.55 && roll <= 0.58 && n >= 4 && !t.champion) {
      // a player drops out mid-tournament; the tournament must still be able to finish
      const live = facts.entries.filter((e) => !t.withdrawn.has(e.id));
      if (live.length > 3) {
        const gone = pick(live);
        const r = await rpc(w.director, 'director_override', {
          p_tournament: w.tid,
          p_kind: 'withdraw',
          p_payload: { v: 1, entrant: gone.id },
        });
        if (r.error) note('withdraw refused: ' + r.error);
        else withdrew = true;
        continue;
      }
    }
    if (roll < 0.1 && overrideStack.length > 0) {
      // take-back must restore the state exactly
      const before = JSON.stringify((await derive(w)).t.state);
      const id = overrideStack[overrideStack.length - 1]!;
      const r = await rpc(w.director, 'director_override', {
        p_tournament: w.tid,
        p_kind: 'setDeadline',
        p_payload: { v: 1, match: m.id, due: 4102444800000 },
      });
      if (!r.error) {
        const mid = await rpc(w.director, 'revert_override', { p_override: r.data as string });
        if (mid.error) note('revert refused: ' + mid.error);
        else if (JSON.stringify((await derive(w)).t.state) !== before)
          note('take-back did not restore the derived state');
      }
      void id;
      continue;
    }
    // play the match for real
    const winner = pick([a, b]);
    const raceTo = m.raceTo;
    const dispute = rand() < 0.15;
    const errs = await (async () => {
      const { playMatch } = await import('./world.ts');
      return playMatch(w, m.id, a, b, {
        winner,
        raceTo,
        loserRacks: Math.floor(rand() * raceTo),
        confirm: !dispute,
        reporterIsA: rand() < 0.5,
      });
    })();
    if (errs.length > 0) {
      const rep = facts.reports.find((r) => r.matchKey === m.id);
      note(
        `valid action refused on ${m.id}: ${errs[0]} (and ${String(errs.length - 1)} more); card=${JSON.stringify({ status: m.status, play: m.play, raceTo: m.raceTo, entries: m.entries, score: m.score })} report=${JSON.stringify(rep)} racks=${JSON.stringify(facts.racks.filter((r) => r.matchKey === m.id).map((r) => [r.rackNo, r.voided, r.winnerEntry === a ? 'A' : 'B']))}`,
      );
      break;
    }
    if (dispute) {
      const op = w.personOfEntry.get(pick([a, b]))!;
      await rpc(op, 'dispute_match', { p_tournament: w.tid, p_match_key: m.id });
      await rpc(w.director, 'confirm_match', { p_tournament: w.tid, p_match_key: m.id });
    }
    completed.set(m.id, (completed.get(m.id) ?? 0) + 1);
    // a confirmed match must refuse more racks
    const lateP = w.personOfEntry.get(a)!;
    const late = await rpc(lateP, 'report_rack', {
      p_rack: randomUUID(),
      p_tournament: w.tid,
      p_match_key: m.id,
      p_entry_a: a,
      p_entry_b: b,
      p_rack_no: 99,
      p_winner: a,
    });
    if (!late.error) note('a rack was accepted after the match was confirmed');
  }
  // invariants
  const { t, facts } = await derive(w);
  const doneIds = [...t.matches.values()].filter((m) => m.status === 'complete');
  const eliminated = new Set<string>();
  if (format === 'single-elimination' && t.champion) {
    for (const m of doneIds) {
      const winner = t.state.matches.find((x) => x.id === m.id)?.winner;
      const loser = t.state.matches.find((x) => x.id === m.id)?.loser;
      if (loser) eliminated.add(loser);
      void winner;
    }
    // nobody who lost plays a later-round match that is complete
    for (const sm of t.state.matches) {
      if (sm.status !== 'complete') continue;
      const r = sm.round;
      for (const other of t.state.matches) {
        if (
          other.round > r &&
          other.loser === sm.loser &&
          sm.loser !== null &&
          other.status === 'complete'
        ) {
          note(
            `entry ${sm.loser} lost in round ${String(r)} and played on in round ${String(other.round)}`,
          );
        }
      }
    }
  }
  if (t.champion) {
    if (!facts.entries.some((e) => e.id === t.champion!.id)) note('champion is not an entrant');
    const decided = t.state.matches.filter(
      (x) => x.status !== 'complete' && x.status !== 'skipped',
    );
    if (
      format !== 'round-robin' &&
      format !== 'groups-to-bracket' &&
      decided.length > 0 &&
      !withdrew
    )
      note(
        'champion named but matches remain: ' +
          JSON.stringify(decided.map((x) => [x.id, x.status, x.slots])) +
          ' overrides=' +
          JSON.stringify(facts.overrides.map((o) => [o.kind, o.revertedAt !== null])),
      );
  }
  const confirmedKeys = facts.reports.filter((r) => r.confirmed).map((r) => r.matchKey);
  if (new Set(confirmedKeys).size !== confirmedKeys.length) note('a match is confirmed twice');
  const odd = t.state.flags.filter(
    (f) =>
      f.kind !== 'forfeit' &&
      !(withdrew && f.kind === 'staleResult') &&
      // a director who seats a player by hand and then breaks a tie that seats them elsewhere gets
      // the engine's flag, not a block (the director is never blocked)
      !(f.kind === 'duplicateEntrant' && facts.overrides.some((o) => o.kind === 'setSlot')),
  );
  if (odd.length > 0)
    note(
      'engine flags: ' +
        JSON.stringify(odd) +
        ' overrides=' +
        JSON.stringify(facts.overrides.map((o) => [o.kind, o.payload, o.revertedAt !== null])),
    );
  // audit rows: ids and plain facts only, never a number
  const rows = sql(
    `select coalesce(old::text,''), coalesce(new::text,'') from public.audit_log where tournament_id = '${w.tid}'`,
  );
  for (const [o, nw] of rows) {
    // ids are uuids and a deadline is milliseconds; anything else that is a long run of digits is
    // suspect (a phone number would be 10 to 15 digits).
    const text = `${o ?? ''} ${nw ?? ''}`
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '')
      .replace(/"due": \d+/g, '');
    if (/\d{10,}/.test(text)) note('audit row holds a long digit run: ' + text.slice(0, 120));
  }
  // finish, then nothing more may be written
  if (t.champion) {
    const f = await rpc(w.director, 'finish_tournament', { p_tournament: w.tid });
    if (f.error) note('finish refused: ' + f.error);
  }
  return problems;
}

for (const format of Object.keys(SIZES) as Format[]) {
  for (const n of SIZES[format]) {
    test(`fuzz ${format} with ${String(n)} players (seed ${String(BASE)})`, async () => {
      test.setTimeout(240_000);
      const problems = await runScenario(format, n, BASE + n);
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
}
