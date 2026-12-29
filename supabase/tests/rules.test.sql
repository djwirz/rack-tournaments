-- Row-level security and the write functions (ADR 0003, 0004, 0006). Fake people and fake numbers
-- only. Runs with `supabase test db`; everything is rolled back.
begin;
select plan(39);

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

-- People: a1 owner, a2 director (granted below), a3..a5 players, a6 outsider, a7 hides their number.
insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '15555559001', 'authenticated', 'authenticated'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '15555559002', 'authenticated', 'authenticated'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '15555559003', 'authenticated', 'authenticated'),
  ('aaaaaaaa-0000-4000-8000-000000000004', '15555559004', 'authenticated', 'authenticated'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '15555559005', 'authenticated', 'authenticated'),
  ('aaaaaaaa-0000-4000-8000-000000000006', '15555559006', 'authenticated', 'authenticated'),
  ('aaaaaaaa-0000-4000-8000-000000000007', '15555559007', 'authenticated', 'authenticated');
update public.profiles set is_owner = true where id = 'aaaaaaaa-0000-4000-8000-000000000001';

-- A tournament by a2 with entries for a3, a4, a5, a7 (set up as the database owner).
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-0000-4000-8000-000000000002';
insert into public.tournaments (id, name, created_by, format, settings) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'Test', 'aaaaaaaa-0000-4000-8000-000000000002',
   'single-elimination', '{"v":1}');
-- Players' results need a running tournament (migration 20270104000001).
update public.tournaments set status = 'running' where id = 'bbbbbbbb-0000-4000-8000-000000000001';
insert into public.tournament_directors values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002');
insert into public.entries (id, tournament_id, person_id) values
  ('cccccccc-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000003'),
  ('cccccccc-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000004'),
  ('cccccccc-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000005'),
  ('cccccccc-0000-4000-8000-000000000007', 'bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000007');

-- Phone numbers (ADR 0004)
select pg_temp.as_guest();
select throws_ok($$select public.visible_phone('aaaaaaaa-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001')$$,
  '42501', null, 'a guest cannot call visible_phone');
select is((select count(*) from public.tournaments)::int, 1, 'a guest can read the tournament');
select throws_ok($$select phone from auth.users$$, '42501', null, 'a guest cannot read auth.users');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000007');
select public.set_profile('Hidden', true);

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000003');
select is(public.visible_phone('aaaaaaaa-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001'),
  '15555559004', 'a player sees a same-tournament player''s number');
select is(public.visible_phone('aaaaaaaa-0000-4000-8000-000000000007', 'bbbbbbbb-0000-4000-8000-000000000001'),
  null, 'a player does not see a hidden number');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000006');
select is(public.visible_phone('aaaaaaaa-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001'),
  null, 'someone outside the tournament sees no number');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
select is(public.visible_phone('aaaaaaaa-0000-4000-8000-000000000007', 'bbbbbbbb-0000-4000-8000-000000000001'),
  '15555559007', 'a director sees a hidden number');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000007');
select is(public.visible_phone('aaaaaaaa-0000-4000-8000-000000000007', 'bbbbbbbb-0000-4000-8000-000000000001'),
  '15555559007', 'a person sees their own number');

-- Roles (ADR 0003)
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000003');
select throws_ok($$select public.grant_director('aaaaaaaa-0000-4000-8000-000000000003', true)$$,
  'P0001', 'only the owner grants director', 'a player cannot grant director');
select throws_ok($$select public.create_tournament('X', 'single-elimination', '{"v":1}')$$,
  'P0001', 'only a director-capable person creates a tournament', 'a player cannot create a tournament');
select throws_ok($$insert into public.tournaments (name, created_by, format, settings)
  values ('Sneaky', 'aaaaaaaa-0000-4000-8000-000000000003', 'x', '{"v":1}')$$,
  '42501', null, 'tables cannot be written directly');
select throws_ok($$update public.profiles set is_owner = true where id = 'aaaaaaaa-0000-4000-8000-000000000003'$$,
  '42501', null, 'a person cannot make themselves owner');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000001');
select lives_ok($$select public.grant_director('aaaaaaaa-0000-4000-8000-000000000005', true)$$, 'the owner grants director');
reset role;
select is((select count(*) from public.audit_log where action = 'grant_director')::int, 1, 'the grant is in the audit log');
select throws_ok($$delete from public.audit_log$$, 'P0001', 'audit_log is append-only', 'the audit log cannot be changed');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
select lives_ok($$select public.create_tournament('Mine', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}')$$, 'a director creates a tournament');
select throws_ok($$select public.add_co_director('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000003')$$,
  'P0001', 'a co-director must be director-capable', 'a co-director must be director-capable');

-- Reporting (ADR 0006): a3 reports, a4 confirms.
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000003');
select lives_ok($$select public.report_rack('dddddddd-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'r1m1',
  'cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000004', 1, 'cccccccc-0000-4000-8000-000000000003')$$,
  'the first player reports a rack');
select lives_ok($$select public.report_rack('dddddddd-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'r1m1',
  'cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000004', 1, 'cccccccc-0000-4000-8000-000000000003')$$,
  'sending the same rack again is harmless');
select is((select count(*) from public.rack_events)::int, 1, 'the retry made no second rack');
select throws_ok($$select public.report_rack('dddddddd-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000001', 'r1m1',
  'cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000004', 1, 'cccccccc-0000-4000-8000-000000000004')$$,
  'P0001', 'racks go in order', 'a different rack with the same number is refused');
select throws_ok($$select public.confirm_match('bbbbbbbb-0000-4000-8000-000000000001', 'r1m1')$$,
  'P0001', 'the other player confirms', 'the reporter cannot confirm');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000004');
select throws_ok($$select public.report_rack('dddddddd-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 'r1m1',
  'cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000004', 2, 'cccccccc-0000-4000-8000-000000000004')$$,
  'P0001', 'another player is reporting this match', 'the other player cannot report');
select lives_ok($$select public.confirm_match('bbbbbbbb-0000-4000-8000-000000000001', 'r1m1')$$, 'the other player confirms');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000003');
select throws_ok($$select public.report_rack('dddddddd-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001', 'r1m1',
  'cccccccc-0000-4000-8000-000000000003', 'cccccccc-0000-4000-8000-000000000004', 2, 'cccccccc-0000-4000-8000-000000000003')$$,
  'P0001', 'this match is closed', 'a rack after confirmation is rejected');
select throws_ok($$select public.director_override('bbbbbbbb-0000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"cccccccc-0000-4000-8000-000000000003"}')$$,
  'P0001', 'directors only', 'a player cannot edit');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
select lives_ok($$select public.director_override('bbbbbbbb-0000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"cccccccc-0000-4000-8000-000000000003"}')$$,
  'a director edits a confirmed match');
reset role;
select is((select count(*) from public.audit_log where action = 'override:withdraw')::int, 1, 'the edit is audited');

-- Creating and starting a tournament (slice 3a)
select throws_ok($$select public.create_tournament('No race', 'single-elimination', '{"v":1,"config":{"format":"single-elimination"}}')$$,
  'P0001', 'choose how many games a match is played to', 'a tournament must choose a race length');
select throws_ok($$select public.create_tournament('Zero', 'single-elimination', '{"v":1,"config":{"format":"single-elimination","raceTo":0}}')$$,
  'P0001', 'choose how many games a match is played to', 'a race length of zero is rejected');
select set_config('t.id', public.create_tournament('Seeded', 'single-elimination',
  '{"v":1,"config":{"format":"single-elimination","raceTo":5}}')::text, true);
select is((select status from public.tournaments where id = current_setting('t.id')::uuid), 'draft',
  'a new tournament is a draft');
select public.add_entry(current_setting('t.id')::uuid, 'aaaaaaaa-0000-4000-8000-000000000003', null);
select public.add_entry(current_setting('t.id')::uuid, 'aaaaaaaa-0000-4000-8000-000000000004', 1);
select public.add_entry(current_setting('t.id')::uuid, 'aaaaaaaa-0000-4000-8000-000000000005', null);
select public.add_entry(current_setting('t.id')::uuid, 'aaaaaaaa-0000-4000-8000-000000000007', null);
select set_config('t.lonely', public.create_tournament('Lonely', 'single-elimination',
  '{"v":1,"config":{"format":"single-elimination","raceTo":3}}')::text, true);
select public.add_entry(current_setting('t.lonely')::uuid, 'aaaaaaaa-0000-4000-8000-000000000003', null);
select throws_ok($$select public.start_tournament(current_setting('t.lonely')::uuid)$$,
  'P0001', 'a tournament needs at least two players', 'one player is not a tournament');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000003');
select throws_ok($$select public.start_tournament(current_setting('t.id')::uuid)$$,
  'P0001', 'directors only', 'a player cannot start the tournament');

select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
select lives_ok($$select public.start_tournament(current_setting('t.id')::uuid)$$, 'the director starts it');
select is((select status from public.tournaments where id = current_setting('t.id')::uuid), 'running',
  'it is running');
select is((select array_agg(seed order by seed) from public.entries where tournament_id = current_setting('t.id')::uuid),
  array[1,2,3,4], 'every player has a distinct seed from 1');
select is((select seed from public.entries where tournament_id = current_setting('t.id')::uuid
  and person_id = 'aaaaaaaa-0000-4000-8000-000000000004'), 1, 'the earned seed stays first');
select throws_ok($$select public.start_tournament(current_setting('t.id')::uuid)$$,
  'P0001', 'the tournament has already started', 'it cannot start twice');
select is((select count(*) from public.audit_log where action = 'start_tournament')::int, 1,
  'starting is audited');

select * from finish();
rollback;
