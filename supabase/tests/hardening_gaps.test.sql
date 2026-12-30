-- Gaps from the full-stack report (migration 20270106000001, ADR 0020). Fake people only; rolled back.
begin;
select plan(27);

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_db() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
end $$;

insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-6000-4000-8000-0000000000d1', '15555559101', 'authenticated', 'authenticated'),
  ('aaaaaaaa-6000-4000-8000-000000000001', '15555559102', 'authenticated', 'authenticated'),
  ('aaaaaaaa-6000-4000-8000-000000000002', '15555559103', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-6000-4000-8000-0000000000d1';
insert into public.tournaments (id, name, created_by, format, settings, status) values
  ('bbbbbbbb-6000-4000-8000-000000000001', 'T', 'aaaaaaaa-6000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running'),
  ('bbbbbbbb-6000-4000-8000-000000000002', 'U', 'aaaaaaaa-6000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running');
insert into public.tournament_directors select id, 'aaaaaaaa-6000-4000-8000-0000000000d1' from public.tournaments
  where id::text like 'bbbbbbbb-6000%';
insert into public.entries (id, tournament_id, person_id, seed, withdrawn) values
  ('cccccccc-6000-4000-8000-000000000011', 'bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-000000000001', 1, false),
  ('cccccccc-6000-4000-8000-000000000012', 'bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-000000000002', 2, true),
  ('cccccccc-6000-4000-8000-000000000021', 'bbbbbbbb-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-000000000001', 1, false);

-- 1. Overrides name entries of this tournament
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d1');
select lives_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'setSlot', '{"v":1,"match":"R1M1","slot":0,"entrant":"cccccccc-6000-4000-8000-000000000011"}')$$,
  'a slot may be filled with an entry of this tournament');
select lives_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'setSlot', '{"v":1,"match":"R1M1","slot":1,"entrant":"cccccccc-6000-4000-8000-000000000012"}')$$,
  'even one that was withdrawn');
select throws_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'setSlot', '{"v":1,"match":"R1M1","slot":0,"entrant":"cccccccc-6000-4000-8000-000000000021"}')$$,
  'P0001', 'that player is not in this tournament', 'an entry of another tournament is refused');
select throws_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'setSlot', '{"v":1,"match":"R1M1","slot":0,"entrant":"nobody"}')$$,
  'P0001', 'that player is not in this tournament', 'a made-up id is refused');
select throws_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'withdraw', '{"v":1,"entrant":"cccccccc-6000-4000-8000-000000000021"}')$$,
  'P0001', 'that player is not in this tournament', 'a withdraw of a stranger is refused');
select throws_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'forfeit', '{"v":1,"match":"R1M1","winner":"cccccccc-6000-4000-8000-000000000021"}')$$,
  'P0001', 'that player is not in this tournament', 'a forfeit won by a stranger is refused');
select throws_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["cccccccc-6000-4000-8000-000000000011","cccccccc-6000-4000-8000-000000000021"]}')$$,
  'P0001', 'that player is not in this tournament', 'a tiebreak with a stranger is refused');
select lives_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'tiebreak', '{"v":1,"how":"coin","entrants":["cccccccc-6000-4000-8000-000000000011","cccccccc-6000-4000-8000-000000000012"]}')$$,
  'a tiebreak among entries is accepted');
select lives_ok($$select public.director_override('bbbbbbbb-6000-4000-8000-000000000001', 'setLength', '{"v":1,"match":"R1M1","raceTo":5}')$$,
  'kinds that name no player are unaffected');

-- 2. Format agrees with settings
select throws_ok($$select public.create_tournament('X', 'round-robin', '{"v":1,"config":{"format":"single-elimination","raceTo":5}}')$$,
  'P0001', 'the format and the settings disagree', 'a format that differs from the settings is refused');
select throws_ok($$select public.create_tournament('X', 'single-elimination', '{"v":1,"config":{"raceTo":5}}')$$,
  'P0001', 'the format and the settings disagree', 'settings with no format are refused');
select lives_ok($$select public.create_tournament('X', 'round-robin', '{"v":1,"config":{"format":"round-robin","raceTo":5}}')$$,
  'a matching format is accepted');

-- 3. Display names
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000001');
select throws_ok($$select public.set_profile('   ', false)$$, 'P0001', 'a name must be 1 to 40 characters', 'only spaces is refused');
select throws_ok($$select public.set_profile(E' \t\n ', false)$$, 'P0001', 'a name must be 1 to 40 characters', 'only tabs and line breaks is refused');
select throws_ok($$select public.set_profile('', false)$$, 'P0001', 'a name must be 1 to 40 characters', 'empty is refused');
select throws_ok($$select public.set_profile(null, false)$$, 'P0001', 'a name must be 1 to 40 characters', 'null is refused');
select throws_ok(format($$select public.set_profile(%L, false)$$, repeat('n', 41)), 'P0001', 'a name must be 1 to 40 characters', '41 characters is refused');
select throws_ok($$select public.set_profile(E'Ann\u0007', false)$$, 'P0001', 'a name cannot have control characters', 'a control character is refused');
select lives_ok($$select public.set_profile(E'  Ann Lee \n', true)$$, 'a name with spaces around it is accepted');
select is((select display_name from public.profiles where id = 'aaaaaaaa-6000-4000-8000-000000000001'), 'Ann Lee', 'and stored trimmed');
select lives_ok(format($$select public.set_profile(%L, false)$$, repeat('n', 40)), 'exactly 40 characters is accepted');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select lives_ok($$select public.set_profile('Ann Lee', false)$$, 'two people may share a name (ADR 0009)');

-- 4. A bound on racks in one match
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000001');
select throws_ok($$select public.report_rack('dddddddd-6000-4000-8000-000000000001', 'bbbbbbbb-6000-4000-8000-000000000001', 'm1', 'cccccccc-6000-4000-8000-000000000011', 'cccccccc-6000-4000-8000-000000000012', 1998, 'cccccccc-6000-4000-8000-000000000011')$$,
  'P0001', 'too many racks in one match', 'a rack number above 1997 is refused');
select lives_ok($$select public.report_rack('dddddddd-6000-4000-8000-000000000002', 'bbbbbbbb-6000-4000-8000-000000000001', 'm1', 'cccccccc-6000-4000-8000-000000000011', 'cccccccc-6000-4000-8000-000000000012', 1, 'cccccccc-6000-4000-8000-000000000011')$$,
  'a normal rack is accepted');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d1');
select throws_ok($$select public.director_set_rack('bbbbbbbb-6000-4000-8000-000000000001', 'm9', 'cccccccc-6000-4000-8000-000000000011', 'cccccccc-6000-4000-8000-000000000012', 'dddddddd-6000-4000-8000-000000000003', 1998, 'cccccccc-6000-4000-8000-000000000011')$$,
  'P0001', 'too many racks in one match', 'a director cannot enter rack 1998 either');
select pg_temp.as_db();
-- Racks beyond the bound that got in some other way (a raw insert) stop a player's confirm
insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
select gen_random_uuid(), 'bbbbbbbb-6000-4000-8000-000000000001', 'm1', n, 'cccccccc-6000-4000-8000-000000000011'
from generate_series(2, 1999) n;
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select throws_ok($$select public.confirm_match('bbbbbbbb-6000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'too many racks in one match', 'a player cannot confirm more racks than any race allows');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000d1');
select lives_ok($$select public.confirm_match('bbbbbbbb-6000-4000-8000-000000000001', 'm1')$$,
  'a director can still confirm as it stands');
select pg_temp.as_db();

select * from finish();
rollback;
