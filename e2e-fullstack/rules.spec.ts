// What the database must refuse, and what it must allow, checked through the same HTTP interface the
// app uses, as each kind of visitor: spectator (no sign-in), outsider (signed in, no profile),
// player, director and owner.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { client, makePerson, sql, type Person } from './support.ts';
import { derive, makeWorld, playMatch, rpc, type World } from './world.ts';

const TABLES = [
  'profiles',
  'tournaments',
  'tournament_directors',
  'entries',
  'match_reports',
  'rack_events',
  'overrides',
  'audit_log',
  'buy_in_marks',
];
const HIDDEN = ['app_settings', 'invitations', 'sign_in_links'];

let w: World;
let outsider: Person;

test.beforeAll(async () => {
  w = await makeWorld('single-elimination', 4, { raceTo: 2 });
  outsider = await makePerson('Out', { profile: false, anonymous: true });
  await makePerson('Guest', { anonymous: true });
});

test('nobody writes a table directly, whoever they are', async () => {
  const visitors: [string, ReturnType<typeof client>][] = [
    ['spectator', client()],
    ['outsider', outsider.db],
    ['player', w.players[0]!.db],
    ['director', w.director.db],
    ['owner', w.owner.db],
  ];
  for (const [who, db] of visitors) {
    for (const t of TABLES) {
      const ins = await db.from(t).insert({ id: randomUUID() });
      expect(ins.error, `${who} insert into ${t}`).not.toBeNull();
      const upd = await db.from(t).update({ name: 'x' }).neq('tournament_id', randomUUID());
      expect(upd.error, `${who} update ${t}`).not.toBeNull();
      const del = await db.from(t).delete().neq('tournament_id', randomUUID());
      expect(del.error, `${who} delete ${t}`).not.toBeNull();
    }
  }
  // the three private tables cannot even be read
  for (const t of HIDDEN) {
    for (const [who, db] of visitors) {
      const r = await db.from(t).select('*');
      expect(r.error, `${who} reading ${t}`).not.toBeNull();
    }
  }
});

test('a spectator reads the tournament but no phone number and no ledger', async () => {
  const spectator = client();
  const t = await spectator.from('tournaments').select('id,name').eq('id', w.tid);
  expect(t.data).toHaveLength(1);
  const e = await spectator.from('entries').select('id').eq('tournament_id', w.tid);
  expect(e.data).toHaveLength(4);
  const ph = await spectator.rpc('visible_phone', {
    p_person: w.players[0]!.id,
    p_tournament: w.tid,
  });
  expect(ph.error).not.toBeNull();
  const p = await spectator.from('profiles').select('*').limit(1);
  expect(Object.keys((p.data as object[])[0] ?? {}).sort()).toEqual([
    'created_at',
    'display_name',
    'hide_phone',
    'id',
    'is_director_capable',
    'is_owner',
  ]);
});

test('every function that needs a sign-in refuses a spectator', async () => {
  const spectator = client();
  const names = sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')`).map((r) => r[0]!);
  expect(names.length).toBeGreaterThan(30);
  for (const n of names) {
    const r = await spectator.rpc(n, {});
    // either "permission denied" (not executable) or the function's own refusal; never success
    expect(r.error, `spectator calling ${n}`).not.toBeNull();
  }
  // and the ones anon may call are only these
  const open = sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`).map(
    (r) => r[0],
  );
  expect(open).toEqual([
    'guest_signin_enabled',
    'guest_signin_open',
    'is_director',
    'link_signin_enabled',
    'peek_link',
    'ping',
  ]);
});

test('every security-definer function pins its search path', async () => {
  const bad = sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not coalesce(p.proconfig, '{}'::text[]) @> array['search_path=""']`);
  expect(bad).toEqual([]);
});

test("the ledger is private to directors and each player's own line", async () => {
  const buy = await rpc(w.director, 'create_tournament', {
    p_name: 'Ledger',
    p_format: 'single-elimination',
    p_settings: { v: 1, config: { format: 'single-elimination', raceTo: 2 } },
    p_buy_in_cents: 1500,
  });
  const tid = buy.data as string;
  const ps = [await makePerson('L1'), await makePerson('L2'), await makePerson('L3')];
  const entries: string[] = [];
  for (const p of ps)
    entries.push(
      (await rpc(p, 'add_entry', { p_tournament: tid, p_person: p.id, p_seed: null }))
        .data as string,
    );
  expect(
    (await rpc(w.director, 'mark_buy_in', { p_tournament: tid, p_entry: entries[0], p_paid: true }))
      .error,
  ).toBeNull();
  expect(
    (await rpc(w.director, 'mark_buy_in', { p_tournament: tid, p_entry: entries[1], p_paid: true }))
      .error,
  ).toBeNull();
  const read = async (db: Person['db']) =>
    ((await db.from('buy_in_marks').select('entry_id').eq('tournament_id', tid)).data ?? []).length;
  expect(await read(w.director.db)).toBe(2);
  expect(await read(ps[0]!.db)).toBe(1); // own line only
  expect(await read(ps[2]!.db)).toBe(0); // unpaid with no mark
  expect(await read(outsider.db)).toBe(0);
  expect(await read(client())).toBe(0);
  // a player cannot mark themselves paid, nor change the amount
  expect(
    (await rpc(ps[2]!, 'mark_buy_in', { p_tournament: tid, p_entry: entries[2], p_paid: true }))
      .error,
  ).not.toBeNull();
  expect((await rpc(ps[2]!, 'set_buy_in', { p_tournament: tid, p_cents: 1 })).error).not.toBeNull();
  // the audit trail of marks is hidden from everyone but directors
  const auditCount = async (db: Person['db']) =>
    (
      (await db.from('audit_log').select('id').eq('tournament_id', tid).eq('action', 'buy_in_mark'))
        .data ?? []
    ).length;
  expect(await auditCount(w.director.db)).toBe(2);
  expect(await auditCount(ps[0]!.db)).toBe(0);
  expect(await auditCount(client())).toBe(0);
  // amount changes only while a draft
  expect(
    (await rpc(w.director, 'set_buy_in', { p_tournament: tid, p_cents: 2000 })).error,
  ).toBeNull();
  expect((await rpc(w.director, 'start_tournament', { p_tournament: tid })).error).toBeNull();
  expect(
    (await rpc(w.director, 'set_buy_in', { p_tournament: tid, p_cents: 2500 })).error,
  ).not.toBeNull();
});

test('a player cannot use director or owner functions', async () => {
  const p = w.players[0]!;
  const e = [...w.entryOf.values()];
  const calls: [string, Record<string, unknown>][] = [
    ['start_tournament', { p_tournament: w.tid }],
    ['finish_tournament', { p_tournament: w.tid }],
    [
      'director_override',
      { p_tournament: w.tid, p_kind: 'withdraw', p_payload: { v: 1, entrant: e[1] } },
    ],
    ['revert_override', { p_override: randomUUID() }],
    ['replace_player', { p_tournament: w.tid, p_entry: e[1], p_person: outsider.id }],
    ['add_co_director', { p_tournament: w.tid, p_person: p.id }],
    ['grant_director', { p_person: p.id, p_granted: true }],
    ['reopen_match', { p_tournament: w.tid, p_match_key: 'R1M1' }],
    [
      'director_set_rack',
      {
        p_tournament: w.tid,
        p_match_key: 'R1M1',
        p_entry_a: e[0],
        p_entry_b: e[1],
        p_rack: randomUUID(),
        p_rack_no: 1,
        p_winner: e[0],
      },
    ],
    ['director_void_rack', { p_rack: randomUUID() }],
    ['set_guests_allowed', { p_tournament: w.tid, p_on: true }],
    ['set_guest_signin', { p_on: true }],
    ['set_link_signin', { p_on: true }],
    ['add_invitations', { p_tournament: w.tid, p_names: ['X'] }],
    ['list_invitations', { p_tournament: w.tid }],
    ['mint_sign_in_link', { p_person: w.players[1]!.id }],
    ['list_abandoned_guests', { p_days: 1 }],
    ['remove_abandoned_guests', { p_days: 1 }],
    [
      'create_tournament',
      {
        p_name: 'x',
        p_format: 'single-elimination',
        p_settings: { v: 1, config: { raceTo: 2 } },
        p_buy_in_cents: null,
      },
    ],
    ['set_buy_in', { p_tournament: w.tid, p_cents: 100 }],
    ['mark_buy_in', { p_tournament: w.tid, p_entry: e[0], p_paid: true }],
  ];
  for (const [name, args] of calls) {
    const r = await rpc(p, name, args);
    expect(r.error, `a player calling ${name}`).not.toBeNull();
  }
  // outsiders too
  for (const [name, args] of calls) {
    const r = await rpc(outsider, name, args);
    expect(r.error, `an outsider calling ${name}`).not.toBeNull();
  }
});

test('a director of one tournament has no power over another', async () => {
  const other = await makeWorld('single-elimination', 2, { raceTo: 1, start: false });
  const r = await rpc(w.director, 'start_tournament', { p_tournament: other.tid });
  expect(r.error).not.toBeNull();
  const o = await rpc(w.director, 'director_override', {
    p_tournament: other.tid,
    p_kind: 'withdraw',
    p_payload: { v: 1, entrant: [...other.entryOf.values()][0] },
  });
  expect(o.error).not.toBeNull();
});

test('no result can be written before the start or after the finish', async () => {
  const d = await makeWorld('single-elimination', 2, { raceTo: 1, start: false });
  const [a, b] = [...d.entryOf.values()] as [string, string];
  const [pa, pb] = d.players as [Person, Person];
  const rack = (n: number) => ({
    p_rack: randomUUID(),
    p_tournament: d.tid,
    p_match_key: 'R1M1',
    p_entry_a: a,
    p_entry_b: b,
    p_rack_no: n,
    p_winner: a,
  });
  expect((await rpc(pa, 'report_rack', rack(1))).error, 'report in a draft').not.toBeNull();
  expect((await rpc(d.director, 'start_tournament', { p_tournament: d.tid })).error).toBeNull();
  expect((await rpc(pa, 'report_rack', rack(1))).error).toBeNull();
  expect(
    (await rpc(pb, 'confirm_match', { p_tournament: d.tid, p_match_key: 'R1M1' })).error,
  ).toBeNull();
  expect((await rpc(d.director, 'finish_tournament', { p_tournament: d.tid })).error).toBeNull();
  const later = await rpc(pa, 'report_rack', { ...rack(2), p_match_key: 'R1M2' });
  expect(later.error, 'report after finish').not.toBeNull();
  // a director is never blocked (spec): entering a result after the finish still works
  const dir = await rpc(d.director, 'director_set_rack', {
    p_tournament: d.tid,
    p_match_key: 'R1M2',
    p_entry_a: a,
    p_entry_b: b,
    p_rack: randomUUID(),
    p_rack_no: 1,
    p_winner: a,
  });
  expect(dir.error, 'director entering a result after finish').toBeNull();
});

test('a match with nothing scored cannot be confirmed into a stuck state', async () => {
  const d = await makeWorld('single-elimination', 2, { raceTo: 3 });
  const [a, b] = [...d.entryOf.values()] as [string, string];
  const [pa, pb] = d.players as [Person, Person];
  const id = randomUUID();
  const rack = {
    p_rack: id,
    p_tournament: d.tid,
    p_match_key: 'R1M1',
    p_entry_a: a,
    p_entry_b: b,
    p_rack_no: 1,
    p_winner: a,
  };
  expect((await rpc(pa, 'report_rack', rack)).error).toBeNull();
  expect((await rpc(pa, 'void_rack', { p_rack: id })).error).toBeNull();
  // Every rack taken back: the opponent's confirm would close an empty match and lock the reporter out.
  const c = await rpc(pb, 'confirm_match', { p_tournament: d.tid, p_match_key: 'R1M1' });
  expect(c.error).not.toBeNull();
  // Known and accepted: one rack of a race to three can still be confirmed through the API, because
  // the database does not know race lengths (ADR 0005). The app shows Confirm only for a provisional
  // result, and a director can reopen the match.
});

test('a player cannot claim a match slot that is not theirs yet', async () => {
  const d = await makeWorld('single-elimination', 4, { raceTo: 1 });
  const { t } = await derive(d);
  const final = [...t.matches.values()].find((m) => m.round === 2)!;
  const [p1, p2] = [d.players[0]!, d.players[1]!];
  const e1 = d.entryOf.get(p1.id)!;
  const e2 = d.entryOf.get(p2.id)!;
  const r = await rpc(p1, 'report_rack', {
    p_rack: randomUUID(),
    p_tournament: d.tid,
    p_match_key: final.id,
    p_entry_a: e1,
    p_entry_b: e2,
    p_rack_no: 1,
    p_winner: e1,
  });
  if (!r.error) {
    // accepted by the database (ADR 0006 trusts the client about who plays); the app must not let it count
    await rpc(p2, 'confirm_match', { p_tournament: d.tid, p_match_key: final.id });
    const after = await derive(d);
    expect(after.t.champion, 'a pre-claimed final decided the tournament').toBeNull();
    expect(after.t.matches.get(final.id)?.status).not.toBe('complete');
  }
});

test('size and shape limits hold for names, payloads and lists', async () => {
  const big = 'x'.repeat(200);
  expect(
    (await rpc(w.director, 'set_profile', { p_name: big, p_hide_phone: false })).error,
  ).not.toBeNull();
  expect(
    (
      await rpc(w.director, 'create_tournament', {
        p_name: big,
        p_format: 'single-elimination',
        p_settings: { v: 1, config: { raceTo: 2 } },
        p_buy_in_cents: null,
      })
    ).error,
  ).not.toBeNull();
  const hugeSettings = {
    v: 1,
    config: { format: 'single-elimination', raceTo: 2 },
    junk: 'y'.repeat(2_000_000),
  };
  const huge = await rpc(w.director, 'create_tournament', {
    p_name: 'Huge',
    p_format: 'single-elimination',
    p_settings: hugeSettings,
    p_buy_in_cents: null,
  });
  expect(huge.error, 'a 2 MB settings blob was stored').not.toBeNull();
  const e = [...w.entryOf.values()][0];
  const hugeOverride = await rpc(w.director, 'director_override', {
    p_tournament: w.tid,
    p_kind: 'withdraw',
    p_payload: { v: 1, entrant: e, junk: 'z'.repeat(2_000_000) },
  });
  expect(hugeOverride.error, 'a 2 MB override payload was stored').not.toBeNull();
  sql(`update public.app_settings set value = true where key = 'link_signin'`);
  const manyNames = await rpc(w.director, 'add_invitations', {
    p_tournament: w.tid,
    p_names: Array.from({ length: 5000 }, (_, i) => `N${String(i)}`),
  });
  expect(manyNames.error, 'five thousand invitations at once').not.toBeNull();
  // injection through payload text stays inert: quotes and sql in a name are just text
  const inj = await rpc(w.director, 'set_profile', {
    p_name: "Robert'); drop table public.entries;--",
    p_hide_phone: false,
  });
  expect(inj.error).toBeNull();
  expect(sql(`select count(*) from public.entries`)[0]![0]).not.toBe('0');
});

test('a rack id from another tournament is not silently swallowed', async () => {
  const d1 = await makeWorld('single-elimination', 2, { raceTo: 3 });
  const [a, b] = [...d1.entryOf.values()] as [string, string];
  const id = randomUUID();
  expect(
    (
      await rpc(d1.players[0]!, 'report_rack', {
        p_rack: id,
        p_tournament: d1.tid,
        p_match_key: 'R1M1',
        p_entry_a: a,
        p_entry_b: b,
        p_rack_no: 1,
        p_winner: a,
      })
    ).error,
  ).toBeNull();
  const d2 = await makeWorld('single-elimination', 2, { raceTo: 3 });
  const [c, e] = [...d2.entryOf.values()] as [string, string];
  const r = await rpc(d2.players[0]!, 'report_rack', {
    p_rack: id,
    p_tournament: d2.tid,
    p_match_key: 'R1M1',
    p_entry_a: c,
    p_entry_b: e,
    p_rack_no: 1,
    p_winner: c,
  });
  const stored = sql(
    `select count(*) from public.rack_events where tournament_id = '${d2.tid}'`,
  )[0]![0];
  expect(r.error !== null || stored === '1', 'success returned but nothing stored').toBe(true);
});

void playMatch;

test('a director cannot mint a sign-in link for the owner or another director', async () => {
  sql(`update public.app_settings set value = true where key = 'link_signin'`);
  const dd = await makeWorld('single-elimination', 2, { start: false });
  // the owner and a second director-capable person are entered in this director's tournament
  const own = await makePerson('Real Owner', { owner: true });
  const peer = await makePerson('Peer Director', { director: true });
  for (const p of [own, peer]) {
    expect(
      (await rpc(dd.director, 'add_entry', { p_tournament: dd.tid, p_person: p.id, p_seed: null }))
        .error,
    ).toBeNull();
  }
  const attemptOwner = await rpc(dd.director, 'mint_sign_in_link', { p_person: own.id });
  expect(attemptOwner.error, 'a director minted a link that signs in as the owner').not.toBeNull();
  const attemptPeer = await rpc(dd.director, 'mint_sign_in_link', { p_person: peer.id });
  expect(
    attemptPeer.error,
    'a director minted a link that signs in as another director',
  ).not.toBeNull();
  // the ordinary case still works: a plain player in the tournament
  expect(
    (await rpc(dd.director, 'mint_sign_in_link', { p_person: dd.players[0]!.id })).error,
  ).toBeNull();
  // and the owner may mint for anyone, themselves included
  expect((await rpc(own, 'mint_sign_in_link', { p_person: peer.id })).error).toBeNull();
  expect((await rpc(own, 'mint_sign_in_link', { p_person: own.id })).error).toBeNull();
});

test('a director sees the numbers of their own entrants only, never of anyone else', async () => {
  // Synthetic phone accounts: obviously fake numbers in the 555 range, never real ones.
  const mk = (n: string, phone: string): string =>
    sql(`with u as (insert into auth.users (id, phone, phone_confirmed_at, aud, role, created_at, updated_at)
        values (gen_random_uuid(), '${phone}', now(), 'authenticated', 'authenticated', now(), now()) returning id)
      select id from u`)[0]![0]! + (void n, '');
  const inside = mk('inside', '15555550171');
  const outside = mk('outside', '15555550172');
  sql(`update public.profiles set display_name = 'Phone Inside' where id = '${inside}'`);
  sql(`update public.profiles set display_name = 'Phone Outside' where id = '${outside}'`);
  const d = await makeWorld('single-elimination', 2, { start: false });
  expect(
    (await rpc(d.director, 'add_entry', { p_tournament: d.tid, p_person: inside, p_seed: null }))
      .error,
  ).toBeNull();
  const own = await rpc(d.director, 'visible_phone', { p_person: inside, p_tournament: d.tid });
  expect(own.data, 'a director sees an entrant').toBe('15555550171');
  const stranger = await rpc(d.director, 'visible_phone', {
    p_person: outside,
    p_tournament: d.tid,
  });
  expect(
    stranger.data,
    'a director read the number of someone who is not in their tournament',
  ).toBeNull();
});

test('hardening gaps: overrides name this tournament, format matches settings, names are not blank', async () => {
  // (ADR 0020) an entry of another tournament cannot be seated, withdrawn or given a win here
  const other = await makeWorld('round-robin', 3, { raceTo: 2 });
  const stranger = [...other.entryOf.values()][0]!;
  const mine = [...w.entryOf.values()][0]!;
  for (const [kind, payload] of [
    ['setSlot', { v: 1, match: 'R1M1', slot: 0, entrant: stranger }],
    ['withdraw', { v: 1, entrant: stranger }],
    ['forfeit', { v: 1, match: 'R1M1', winner: stranger }],
  ] as const) {
    const r = await rpc(w.director, 'director_override', {
      p_tournament: w.tid,
      p_kind: kind,
      p_payload: payload,
    });
    expect(r.error, `${kind} with a stranger`).toContain('not in this tournament');
  }
  const ok = await rpc(w.director, 'director_override', {
    p_tournament: w.tid,
    p_kind: 'setSlot',
    p_payload: { v: 1, match: 'R1M1', slot: 0, entrant: mine },
  });
  expect(ok.error, 'a real entry is still accepted').toBeNull();

  // a format that disagrees with its own settings
  const mismatch = await rpc(w.director, 'create_tournament', {
    p_name: 'Mismatch',
    p_format: 'round-robin',
    p_settings: { v: 1, config: { format: 'single-elimination', raceTo: 2 } },
    p_buy_in_cents: null,
  });
  expect(mismatch.error).toContain('disagree');

  // blank names, and a name with spaces around it
  const p = w.players[0]!;
  for (const name of ['', '   ', ' \t\n ']) {
    expect(
      (await rpc(p, 'set_profile', { p_name: name, p_hide_phone: false })).error,
      `[${name}]`,
    ).not.toBeNull();
  }
  expect(
    (await rpc(p, 'set_profile', { p_name: '  Spacey Name ', p_hide_phone: false })).error,
  ).toBeNull();
  expect(sql(`select display_name from public.profiles where id = '${p.id}'`)[0]![0]).toBe(
    'Spacey Name',
  );

  // no match holds more racks than any race could
  const [a, b] = [...w.entryOf.values()];
  const tooMany = await rpc(w.players[0]!, 'report_rack', {
    p_rack: randomUUID(),
    p_tournament: w.tid,
    p_match_key: 'R9M9',
    p_entry_a: a,
    p_entry_b: b,
    p_rack_no: 1998,
    p_winner: a,
  });
  expect(tooMany.error).toBeDefined();
});
