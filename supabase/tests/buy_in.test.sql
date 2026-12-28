-- Buy-in ledger (ADR 0016). Fake people and numbers only. Everything is rolled back.
begin;
select plan(52);

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_guest() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $$;
create function pg_temp.as_db() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
end $$;

-- d directs T (buy-in) and N (none); d2 directs only X. p1, p2 are in T; o is signed in but not in T.
insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-6000-4000-8000-0000000000d1', '15555559301', 'authenticated', 'authenticated'),
  ('aaaaaaaa-6000-4000-8000-0000000000d2', '15555559302', 'authenticated', 'authenticated'),
  ('aaaaaaaa-6000-4000-8000-000000000001', '15555559303', 'authenticated', 'authenticated'),
  ('aaaaaaaa-6000-4000-8000-000000000002', '15555559304', 'authenticated', 'authenticated'),
  ('aaaaaaaa-6000-4000-8000-0000000000e0', '15555559305', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true
  where id in ('aaaaaaaa-6000-4000-8000-0000000000d1', 'aaaaaaaa-6000-4000-8000-0000000000d2');
insert into public.tournaments (id, name, created_by, format, settings, status, buy_in_cents) values
  ('bbbbbbbb-6000-4000-8000-000000000001', 'T', 'aaaaaaaa-6000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running', 1250),
  ('bbbbbbbb-6000-4000-8000-000000000002', 'N', 'aaaaaaaa-6000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'draft', null),
  ('bbbbbbbb-6000-4000-8000-000000000003', 'X', 'aaaaaaaa-6000-4000-8000-0000000000d2', 'single-elimination', '{"v":1}', 'draft', 500);
insert into public.tournament_directors values
  ('bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-0000000000d1'),
  ('bbbbbbbb-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-0000000000d1'),
  ('bbbbbbbb-6000-4000-8000-000000000003', 'aaaaaaaa-6000-4000-8000-0000000000d2');
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-6000-4000-8000-000000000001', 'bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-000000000001', 1),
  ('cccccccc-6000-4000-8000-000000000002', 'bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-000000000002', 2),
  ('cccccccc-6000-4000-8000-000000000003', 'bbbbbbbb-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-000000000001', 1),
  ('cccccccc-6000-4000-8000-000000000004', 'bbbbbbbb-6000-4000-8000-000000000003', 'aaaaaaaa-6000-4000-8000-000000000002', 1);

-- Who may mark
select pg_temp.as_guest();
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', true)$$,
  '42501', null, 'a signed-out viewer cannot mark');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000e0');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', true)$$,
  'P0001', 'directors only', 'an outsider cannot');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000001');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', true)$$,
  'P0001', 'directors only', 'a player cannot mark themselves paid');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d2');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', true)$$,
  'P0001', 'directors only', 'the director of another tournament cannot');
select throws_ok($$insert into public.buy_in_marks (tournament_id, entry_id, paid, marked_by) values ('bbbbbbbb-6000-4000-8000-000000000003', 'cccccccc-6000-4000-8000-000000000004', true, 'aaaaaaaa-6000-4000-8000-0000000000d2')$$,
  '42501', null, 'nobody writes the table directly');

-- A director, and bad input
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d1');
select lives_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', true)$$, 'a director marks a player paid');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000004', true)$$,
  'P0001', 'that player is not in this tournament', 'an entry of another tournament is refused');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-0000000000ff', true)$$,
  'P0001', 'that player is not in this tournament', 'an unknown entry is refused');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', null)$$,
  'P0001', 'say paid or unpaid', 'null is refused');
select throws_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000002', 'cccccccc-6000-4000-8000-000000000003', true)$$,
  'P0001', 'this tournament has no buy-in', 'a tournament without a buy-in has no ledger');
select lives_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000001', true)$$, 'saying it again is fine');
select is((select count(*) from public.audit_log where action = 'buy_in_mark')::int, 1, 'and logs nothing more');
select lives_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000002', false)$$, 'marking an owed player unpaid changes nothing');
select is((select count(*) from public.buy_in_marks)::int, 1, 'and writes no row');
select lives_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000002', true)$$, 'a second player is marked paid');
select lives_ok($$select public.mark_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 'cccccccc-6000-4000-8000-000000000002', false)$$, 'and can be marked unpaid again');
select is((select paid from public.buy_in_marks where entry_id = 'cccccccc-6000-4000-8000-000000000002'), false, 'the mark says unpaid');
select is((select marked_by from public.buy_in_marks where entry_id = 'cccccccc-6000-4000-8000-000000000002'), 'aaaaaaaa-6000-4000-8000-0000000000d1'::uuid, 'and who marked it');

-- Who may read
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000001');
select is((select count(*) from public.buy_in_marks)::int, 1, 'a player reads only their own mark');
select is((select entry_id from public.buy_in_marks), 'cccccccc-6000-4000-8000-000000000001'::uuid, 'which is their own entry');
select is((select count(*) from public.audit_log where action = 'buy_in_mark')::int, 0, 'and none of the ledger audit rows');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select is((select paid from public.buy_in_marks), false, 'a player marked unpaid reads that, and only that');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000e0');
select is((select count(*) from public.buy_in_marks)::int, 0, 'an outsider reads no marks');
select is((select count(*) from public.audit_log where action = 'buy_in_mark')::int, 0, 'and no ledger audit rows');
select pg_temp.as_db();
insert into public.audit_log (tournament_id, action) values ('bbbbbbbb-6000-4000-8000-000000000001', 'start_tournament');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000e0');
select is((select count(*) from public.audit_log where action = 'start_tournament')::int, 1, 'but the rest of the audit log is still open');
select pg_temp.as_guest();
select throws_ok($$select count(*) from public.buy_in_marks$$, '42501', null, 'a signed-out viewer cannot read the table');
select is((select count(*) from public.audit_log where action = 'buy_in_mark')::int, 0, 'nor the ledger audit rows');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d2');
select is((select count(*) from public.buy_in_marks where tournament_id = 'bbbbbbbb-6000-4000-8000-000000000001')::int, 0, 'another tournament''s director reads nothing of this one');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d1');
select is((select count(*) from public.buy_in_marks)::int, 2, 'the director reads it all');
select is((select count(*) from public.audit_log where action = 'buy_in_mark')::int, 3, 'and the ledger audit rows');

-- Creating with a buy-in
select lives_ok($$select public.create_tournament('B', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}', 1000)$$, 'a tournament is created with a buy-in');
select is((select buy_in_cents from public.tournaments where name = 'B'), 1000, 'the amount is stored');
select lives_ok($$select public.create_tournament('C', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}')$$, 'and without one');
select is((select buy_in_cents from public.tournaments where name = 'C'), null, 'which stores none');
select throws_ok($$select public.create_tournament('D', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}', 0)$$,
  'P0001', 'the buy-in must be more than nothing and at most 10000 dollars', 'zero is refused');
select throws_ok($$select public.create_tournament('D', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}', -5)$$,
  'P0001', 'the buy-in must be more than nothing and at most 10000 dollars', 'a negative amount is refused');
select throws_ok($$select public.create_tournament('D', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}', 1000001)$$,
  'P0001', 'the buy-in must be more than nothing and at most 10000 dollars', 'too much is refused');

-- Changing the amount: a director, in a draft, of a tournament that has a buy-in
select pg_temp.as_guest();
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 700)$$, '42501', null, 'a signed-out viewer cannot change the amount');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 700)$$, 'P0001', 'directors only', 'a player cannot');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d1');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 700)$$, 'P0001', 'directors only', 'another tournament''s director cannot');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000001', 700)$$, 'P0001', 'the buy-in can only change before the tournament starts', 'a started tournament is refused');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000002', 700)$$, 'P0001', 'this tournament has no buy-in', 'a tournament without a buy-in is refused');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d2');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', null)$$, 'P0001', 'the buy-in must be more than nothing and at most 10000 dollars', 'null is refused');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 0)$$, 'P0001', 'the buy-in must be more than nothing and at most 10000 dollars', 'zero is refused');
select throws_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 1000001)$$, 'P0001', 'the buy-in must be more than nothing and at most 10000 dollars', 'too much is refused');
select lives_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 700)$$, 'a director changes the amount of a draft');
select is((select buy_in_cents from public.tournaments where id = 'bbbbbbbb-6000-4000-8000-000000000003'), 700, 'and it is stored');
select lives_ok($$select public.set_buy_in('bbbbbbbb-6000-4000-8000-000000000003', 700)$$, 'saying the same amount is fine');

-- The log holds ids only
select pg_temp.as_db();
select is((select count(*) from public.audit_log where (coalesce(old::text, '') || coalesce(new::text, '')) like '%%5555559%%')::int, 0, 'no audit row holds a phone number');
select is((select count(*) from public.audit_log where action = 'set_buy_in')::int, 1, 'the change is logged once, with old and new');
select is((select old ->> 'buyInCents' || '>' || (new ->> 'buyInCents') from public.audit_log where action = 'set_buy_in'), '500>700', 'as old and new amounts');
select is((select new ->> 'buyInCents' from public.audit_log where action = 'create_tournament' and new ->> 'name' = 'B'), '1000', 'creation logs the amount');

select * from finish();
rollback;
