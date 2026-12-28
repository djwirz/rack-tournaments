-- Director tools (ADR 0012). Fake people and numbers only. Everything is rolled back.
begin;
select plan(29);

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

-- d directs T (running); p1..p4 are in it; n is a new person not in it; o is outside.
insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-4000-4000-8000-0000000000d1', '15555559201', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-000000000001', '15555559202', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-000000000002', '15555559203', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-000000000003', '15555559204', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-000000000004', '15555559205', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-0000000000e0', '15555559206', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-4000-4000-8000-0000000000d1';
insert into public.tournaments (id, name, created_by, format, settings, status) values
  ('bbbbbbbb-4000-4000-8000-000000000001', 'T', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running'),
  ('bbbbbbbb-4000-4000-8000-000000000002', 'D', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'draft');
insert into public.tournament_directors values
  ('bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-0000000000d1'),
  ('bbbbbbbb-4000-4000-8000-000000000002', 'aaaaaaaa-4000-4000-8000-0000000000d1');
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-4000-4000-8000-000000000001', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000001', 1),
  ('cccccccc-4000-4000-8000-000000000002', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000002', 2),
  ('cccccccc-4000-4000-8000-000000000003', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000003', 3),
  ('cccccccc-4000-4000-8000-000000000004', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000004', 4);
insert into public.match_reports (tournament_id, match_key, entry_a, entry_b, reporter) values
  ('bbbbbbbb-4000-4000-8000-000000000001', 'R1M2', 'cccccccc-4000-4000-8000-000000000002', 'cccccccc-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-000000000002');

-- Who may use the tools
select pg_temp.as_guest();
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"x"}')$$,
  '42501', null, 'a guest cannot make a change');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000e0');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"x"}')$$,
  'P0001', 'directors only', 'an outsider cannot');
select throws_ok($$select public.replace_player('bbbbbbbb-4000-4000-8000-000000000001', 'cccccccc-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-0000000000e0')$$,
  'P0001', 'directors only', 'an outsider cannot replace a player');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000001');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"cccccccc-4000-4000-8000-000000000003"}')$$,
  'P0001', 'directors only', 'a player cannot withdraw someone');
select throws_ok($$select public.replace_player('bbbbbbbb-4000-4000-8000-000000000001', 'cccccccc-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-0000000000e0')$$,
  'P0001', 'directors only', 'a player cannot replace a player');
select throws_ok($$select public.revert_override('00000000-0000-4000-8000-000000000000')$$,
  'P0001', 'no such override', 'reverting nothing is an error');

-- The five kinds, and their shapes
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"cccccccc-4000-4000-8000-000000000003"}')$$, 'a director withdraws a player');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'forfeit', '{"v":1,"match":"R1M2","winner":"cccccccc-4000-4000-8000-000000000002"}')$$, 'forfeits a match');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setSlot', '{"v":1,"match":"R1M1","slot":0,"entrant":"cccccccc-4000-4000-8000-000000000002"}')$$, 'puts a player in a slot');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setLength', '{"v":1,"match":"R1M1","raceTo":5}')$$, 'sets a race length');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setDeadline', '{"v":1,"match":"R1M1","due":1798500000000}')$$, 'sets a deadline');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'set_result', '{"v":1}')$$,
  'P0001', 'unknown kind of change', 'an unknown kind is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'withdraw', '{"v":1}')$$,
  'P0001', 'that change is not in the right shape', 'a withdraw with no player is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setSlot', '{"v":1,"match":"R1M1","slot":2,"entrant":"x"}')$$,
  'P0001', 'that change is not in the right shape', 'a slot other than 0 or 1 is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setLength', '{"v":1,"match":"R1M1","raceTo":0}')$$,
  'P0001', 'that change is not in the right shape', 'a race length of zero is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setLength', '{"v":1,"match":"R1M1","raceTo":2.5}')$$,
  'P0001', 'that change is not in the right shape', 'and so is a part of a game');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'setDeadline', '{"v":1,"match":"R1M1","due":"soon"}')$$,
  'P0001', 'that change is not in the right shape', 'a deadline must be a number');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'forfeit', '{"match":"R1M2","winner":"x"}')$$,
  'P0001', 'that change is not in the right shape', 'a payload with no version is refused');

-- Revert
select lives_ok($$select public.revert_override((select id from public.overrides where kind = 'setLength' limit 1))$$, 'a director reverts a change');
select ok((select reverted_at is not null from public.overrides where kind = 'setLength'), 'and it is marked reverted, not deleted');

-- Replacing a player
select throws_ok($$select public.replace_player('bbbbbbbb-4000-4000-8000-000000000001', 'cccccccc-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-000000000001')$$,
  'P0001', 'that person is already in this tournament', 'a person already in cannot take another place');
select throws_ok($$select public.replace_player('bbbbbbbb-4000-4000-8000-000000000001', 'cccccccc-4000-4000-8000-0000000000ff', 'aaaaaaaa-4000-4000-8000-0000000000e0')$$,
  'P0001', 'no such player in this tournament', 'the entry must be in this tournament');
select lives_ok($$select public.replace_player('bbbbbbbb-4000-4000-8000-000000000001', 'cccccccc-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-0000000000e0')$$,
  'a director replaces a player with someone new');
select is((select person_id from public.entries where id = 'cccccccc-4000-4000-8000-000000000003'), 'aaaaaaaa-4000-4000-8000-0000000000e0'::uuid, 'the place now belongs to the new person');
select is((select entry_b from public.match_reports where match_key = 'R1M2'), 'cccccccc-4000-4000-8000-000000000003'::uuid, 'and the match report still points at the same place');

-- No new entries once running; the draft still works
select throws_ok($$select public.add_entry('bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-0000000000d1', null)$$,
  'P0001', 'the tournament has started; ask a director', 'a director cannot add an entry to a running tournament');
select lives_ok($$select public.add_entry('bbbbbbbb-4000-4000-8000-000000000002', 'aaaaaaaa-4000-4000-8000-000000000001', null)$$, 'but can add to a draft');

-- The log
select pg_temp.as_db();
select ok((select count(*) from public.audit_log where action in ('override:withdraw', 'override:forfeit', 'override:setSlot', 'override:setLength', 'override:setDeadline', 'revert_override', 'replace_player')) >= 7, 'every change is in the audit log');
select is((select count(*) from public.audit_log where (coalesce(old::text, '') || coalesce(new::text, '')) like '%5555559%')::int, 0, 'and none holds a phone number');

select * from finish();
rollback;
