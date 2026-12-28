-- Tiebreak overrides (ADR 0014). Fake people and numbers only. Everything is rolled back.
begin;
select plan(18);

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
  ('bbbbbbbb-4000-4000-8000-000000000001', 'T', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'round-robin', '{"v":1}', 'running'),
  ('bbbbbbbb-4000-4000-8000-000000000002', 'D', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'draft');
insert into public.tournament_directors values
  ('bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-0000000000d1'),
  ('bbbbbbbb-4000-4000-8000-000000000002', 'aaaaaaaa-4000-4000-8000-0000000000d1');
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-4000-4000-8000-000000000001', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000001', 1),
  ('cccccccc-4000-4000-8000-000000000002', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000002', 2),
  ('cccccccc-4000-4000-8000-000000000003', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000003', 3),
  ('cccccccc-4000-4000-8000-000000000004', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000004', 4);
-- Who may
select pg_temp.as_guest();
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["a","b"]}')$$,
  '42501', null, 'a guest cannot record a tiebreak');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000e0');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["a","b"]}')$$,
  'P0001', 'directors only', 'an outsider cannot');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000001');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"game","entrants":["a","b"]}')$$,
  'P0001', 'directors only', 'a player in the tournament cannot');

-- A director, and the shapes
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["cccccccc-4000-4000-8000-000000000001","cccccccc-4000-4000-8000-000000000002"]}')$$, 'a director records a coin flip');
select lives_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"game","entrants":["cccccccc-4000-4000-8000-000000000001","cccccccc-4000-4000-8000-000000000002","cccccccc-4000-4000-8000-000000000003"]}')$$, 'and a game among three');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"how":"coin","entrants":["a","b"]}')$$,
  'P0001', 'that change is not in the right shape', 'no version is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["a"]}')$$,
  'P0001', 'that change is not in the right shape', 'one entrant is not a tie');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["a","a"]}')$$,
  'P0001', 'that change is not in the right shape', 'the same entrant twice is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["a",""]}')$$,
  'P0001', 'that change is not in the right shape', 'an empty id is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["a",2]}')$$,
  'P0001', 'that change is not in the right shape', 'an id that is not text is refused');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":"a,b"}')$$,
  'P0001', 'that change is not in the right shape', 'entrants must be a list');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"dice","entrants":["a","b"]}')$$,
  'P0001', 'that change is not in the right shape', 'how must be game or coin');
select throws_ok($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'tiebreak', '{"v":1,"entrants":["a","b"]}')$$,
  'P0001', 'that change is not in the right shape', 'how is required');

-- Revert, and the log
select lives_ok($$select public.revert_override((select id from public.overrides where kind = 'tiebreak' and payload ->> 'how' = 'coin'))$$, 'a director takes a tiebreak back');
select ok((select reverted_at is not null from public.overrides where kind = 'tiebreak' and payload ->> 'how' = 'coin'), 'it is marked reverted, not deleted');
select pg_temp.as_db();
select is((select count(*) from public.audit_log where action = 'override:tiebreak')::int, 2, 'each tiebreak is in the audit log');
select is((select count(*) from public.audit_log where action = 'revert_override')::int, 1, 'and so is the take-back');
select is((select count(*) from public.audit_log where (coalesce(old::text, '') || coalesce(new::text, '')) like '%%5555559%%')::int, 0, 'and none holds a phone number');

select * from finish();
rollback;
