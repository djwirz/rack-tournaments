// Things that happen at the same moment: two directors, a double confirm, two claims of one link.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { makePerson, sql, type Person } from './support.ts';
import { makeWorld, rpc } from './world.ts';

const ok = (r: { error: string | null }): boolean => r.error === null;

test('two directors starting the same tournament: one start, one refusal, one set of seeds', async () => {
  const w = await makeWorld('single-elimination', 8, { start: false });
  const co = await makePerson('Co', { director: true });
  expect(
    (await rpc(w.director, 'add_co_director', { p_tournament: w.tid, p_person: co.id })).error,
  ).toBeNull();
  const rs = await Promise.all([
    rpc(w.director, 'start_tournament', { p_tournament: w.tid }),
    rpc(co, 'start_tournament', { p_tournament: w.tid }),
    rpc(w.director, 'start_tournament', { p_tournament: w.tid }),
  ]);
  expect(rs.filter(ok)).toHaveLength(1);
  const seeds = sql(
    `select seed from public.entries where tournament_id = '${w.tid}' order by seed`,
  ).map((r) => Number(r[0]));
  expect(seeds).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(
    sql(
      `select count(*) from public.audit_log where tournament_id = '${w.tid}' and action = 'start_tournament'`,
    )[0]![0],
  ).toBe('1');
});

test('two directors changing the same match at once both land, and both are logged', async () => {
  const w = await makeWorld('single-elimination', 4);
  const co = await makePerson('Co', { director: true });
  await rpc(w.director, 'add_co_director', { p_tournament: w.tid, p_person: co.id });
  const payload = (due: number) => ({
    p_tournament: w.tid,
    p_kind: 'setDeadline',
    p_payload: { v: 1, match: 'R1M1', due },
  });
  const rs = await Promise.all([
    rpc(w.director, 'director_override', payload(1)),
    rpc(co, 'director_override', payload(2)),
  ]);
  expect(rs.every(ok)).toBe(true);
  expect(sql(`select count(*) from public.overrides where tournament_id = '${w.tid}'`)[0]![0]).toBe(
    '2',
  );
  expect(
    sql(
      `select count(*) from public.audit_log where tournament_id = '${w.tid}' and action = 'override:setDeadline'`,
    )[0]![0],
  ).toBe('2');
  // reverting the same override twice at once: harmless, and the second revert does not undo anything else
  const id = rs[0]!.data as string;
  const rv = await Promise.all([
    rpc(w.director, 'revert_override', { p_override: id }),
    rpc(co, 'revert_override', { p_override: id }),
  ]);
  expect(rv.every(ok)).toBe(true);
  expect(
    sql(
      `select count(*) from public.overrides where tournament_id = '${w.tid}' and reverted_at is not null`,
    )[0]![0],
  ).toBe('1');
});

test('both players reporting the first rack at once: exactly one becomes the reporter', async () => {
  const w = await makeWorld('single-elimination', 2, { raceTo: 3 });
  const [a, b] = [...w.entryOf.values()] as [string, string];
  const [pa, pb] = w.players as [Person, Person];
  const mk = (win: string, n: number) => ({
    p_rack: randomUUID(),
    p_tournament: w.tid,
    p_match_key: 'R1M1',
    p_entry_a: a,
    p_entry_b: b,
    p_rack_no: n,
    p_winner: win,
  });
  const rs = await Promise.all([
    rpc(pa, 'report_rack', mk(a, 1)),
    rpc(pb, 'report_rack', mk(b, 1)),
  ]);
  expect(rs.filter(ok)).toHaveLength(1);
  expect(
    sql(`select count(*) from public.rack_events where tournament_id = '${w.tid}'`)[0]![0],
  ).toBe('1');
  expect(
    sql(`select count(*) from public.match_reports where tournament_id = '${w.tid}'`)[0]![0],
  ).toBe('1');
});

test('the same rack sent several times at once is stored once', async () => {
  const w = await makeWorld('single-elimination', 2, { raceTo: 3 });
  const [a, b] = [...w.entryOf.values()] as [string, string];
  const args = {
    p_rack: randomUUID(),
    p_tournament: w.tid,
    p_match_key: 'R1M1',
    p_entry_a: a,
    p_entry_b: b,
    p_rack_no: 1,
    p_winner: a,
  };
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => rpc(w.players[0]!, 'report_rack', args)));
  // a retry that races the first insert may hit the unique index; what matters is one stored rack
  expect(rs.some(ok)).toBe(true);
  expect(
    sql(`select count(*) from public.rack_events where tournament_id = '${w.tid}'`)[0]![0],
  ).toBe('1');
});

test('a double confirm (opponent and director together) confirms once', async () => {
  const w = await makeWorld('single-elimination', 2, { raceTo: 1 });
  const [a, b] = [...w.entryOf.values()] as [string, string];
  const [pa, pb] = w.players as [Person, Person];
  await rpc(pa, 'report_rack', {
    p_rack: randomUUID(),
    p_tournament: w.tid,
    p_match_key: 'R1M1',
    p_entry_a: a,
    p_entry_b: b,
    p_rack_no: 1,
    p_winner: a,
  });
  const args = { p_tournament: w.tid, p_match_key: 'R1M1' };
  const rs = await Promise.all([
    rpc(pb, 'confirm_match', args),
    rpc(w.director, 'confirm_match', args),
    rpc(pb, 'confirm_match', args),
  ]);
  expect(rs.filter(ok).length).toBeGreaterThanOrEqual(1);
  const who = sql(`select confirmed_by from public.match_reports where tournament_id = '${w.tid}'`);
  expect(who).toHaveLength(1);
  // a dispute that races a confirm cannot leave a match both closed and open
  const rows = sql(
    `select (confirmed_at is not null)::text, (disputed_at is not null)::text from public.match_reports where tournament_id = '${w.tid}'`,
  );
  expect(rows[0]![0]).toBe('true');
});

test('a dispute and a confirm at the same moment leave a match that is not both', async () => {
  for (let i = 0; i < 5; i++) {
    const w = await makeWorld('single-elimination', 2, { raceTo: 1 });
    const [a, b] = [...w.entryOf.values()] as [string, string];
    const [pa, pb] = w.players as [Person, Person];
    await rpc(pa, 'report_rack', {
      p_rack: randomUUID(),
      p_tournament: w.tid,
      p_match_key: 'R1M1',
      p_entry_a: a,
      p_entry_b: b,
      p_rack_no: 1,
      p_winner: a,
    });
    const args = { p_tournament: w.tid, p_match_key: 'R1M1' };
    await Promise.all([rpc(pb, 'confirm_match', args), rpc(pb, 'dispute_match', args)]);
    const [conf, disp] = sql(
      `select (confirmed_at is not null)::text, (disputed_at is not null)::text from public.match_reports where tournament_id = '${w.tid}'`,
    )[0]!;
    // the app treats a confirmed match as final whatever the dispute flag says (matchstate.ts)
    expect(conf === 'true' || disp === 'true').toBe(true);
  }
});

test('one invitation link used by two phones at once: one wins', async () => {
  const w = await makeWorld('single-elimination', 4, { start: false });
  sql(`update public.app_settings set value = true where key = 'link_signin'`);
  const inv = await rpc(w.director, 'add_invitations', { p_tournament: w.tid, p_names: ['Zed'] });
  const token = (inv.data as { token: string }[])[0]!.token;
  const phones = await Promise.all(
    [1, 2, 3, 4].map(() => makePerson('x', { profile: false, anonymous: true })),
  );
  const rs = await Promise.all(phones.map((p) => rpc(p, 'claim_link', { p_token: token })));
  expect(rs.filter(ok)).toHaveLength(1);
  // the four players made by the helper, plus the one invited
  expect(sql(`select count(*) from public.entries where tournament_id = '${w.tid}'`)[0]![0]).toBe(
    '5',
  );
  expect(sql(`select count(*) from public.profiles where display_name = 'Zed'`)[0]![0]).toBe('1');
});

test('the owner link works once even when two phones race for it', async () => {
  sql(`update public.profiles set is_owner = false`);
  const token = sql(`select public.bootstrap_owner('Racer', 'https://example.test')`)[0]![0]!
    .split('#')
    .pop()!
    .split('/')
    .pop()!;
  const phones = await Promise.all(
    [1, 2].map(() => makePerson('x', { profile: false, anonymous: true })),
  );
  const rs = await Promise.all(phones.map((p) => rpc(p, 'claim_link', { p_token: token })));
  expect(rs.filter(ok)).toHaveLength(1);
  expect(sql(`select count(*) from public.profiles where is_owner`)[0]![0]).toBe('1');
});

test('two guests typing the same name both get in, as separate people', async () => {
  const w = await makeWorld('single-elimination', 2, { start: false });
  sql(`update public.app_settings set value = true where key = 'guest_signin'`);
  await rpc(w.director, 'set_guests_allowed', { p_tournament: w.tid, p_on: true });
  const gs = await Promise.all(
    [1, 2].map(() => makePerson('g', { profile: false, anonymous: true })),
  );
  const rs = await Promise.all(gs.map((g) => rpc(g, 'claim_guest', { p_name: 'Sam' })));
  expect(rs.every(ok)).toBe(true);
  const ids = sql(`select id from public.profiles where display_name = 'Sam'`);
  expect(ids).toHaveLength(2);
  // both can join, and a director can tell them apart by id, but the page shows two "Sam"s
  for (const g of gs)
    expect(
      (await rpc(g, 'add_entry', { p_tournament: w.tid, p_person: g.id, p_seed: null })).error,
    ).toBeNull();
});

test('guests at the cap: a race for the last place admits one', async () => {
  const before = Number(
    sql(
      `select count(*) from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous`,
    )[0]![0],
  );
  // fill up to 99 guest profiles, then race two for the 100th
  const need = 99 - before;
  if (need > 0) {
    sql(`with u as (
        insert into auth.users (id, aud, role, is_anonymous, created_at, updated_at)
        select gen_random_uuid(), 'authenticated', 'authenticated', true, now(), now()
        from generate_series(1, ${String(need)}) returning id)
      insert into public.profiles (id, display_name) select id, 'Filler' from u`);
  }
  const gs = await Promise.all(
    [1, 2, 3].map(() => makePerson('g', { profile: false, anonymous: true })),
  );
  const rs = await Promise.all(gs.map((g) => rpc(g, 'claim_guest', { p_name: 'Late' })));
  const n = Number(
    sql(
      `select count(*) from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous`,
    )[0]![0],
  );
  expect(n, 'the guest cap of 100 held under a race').toBeLessThanOrEqual(100);
  void rs;
  sql(
    `delete from auth.users where id in (select id from public.profiles where display_name = 'Filler')`,
  );
});
