-- Fixes from the full-stack tests (migration 20270104000001). Fake people only; rolled back.
begin;
select plan(31);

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
  ('aaaaaaaa-4000-4000-8000-0000000000d1', '15555558101', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-000000000001', '15555558102', 'authenticated', 'authenticated'),
  ('aaaaaaaa-4000-4000-8000-000000000002', '15555558103', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-4000-4000-8000-0000000000d1';
-- T runs, D is a draft, F is finished; the same two players are in all three.
insert into public.tournaments (id, name, created_by, format, settings, status) values
  ('bbbbbbbb-4000-4000-8000-000000000001', 'T', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running'),
  ('bbbbbbbb-4000-4000-8000-000000000002', 'D', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'draft'),
  ('bbbbbbbb-4000-4000-8000-000000000003', 'F', 'aaaaaaaa-4000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running');
insert into public.tournament_directors select id, 'aaaaaaaa-4000-4000-8000-0000000000d1' from public.tournaments
  where id::text like 'bbbbbbbb-4000%';
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-4000-4000-8000-000000000011', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000001', 1),
  ('cccccccc-4000-4000-8000-000000000012', 'bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-000000000002', 2),
  ('cccccccc-4000-4000-8000-000000000021', 'bbbbbbbb-4000-4000-8000-000000000002', 'aaaaaaaa-4000-4000-8000-000000000001', 1),
  ('cccccccc-4000-4000-8000-000000000022', 'bbbbbbbb-4000-4000-8000-000000000002', 'aaaaaaaa-4000-4000-8000-000000000002', 2),
  ('cccccccc-4000-4000-8000-000000000031', 'bbbbbbbb-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-000000000001', 1),
  ('cccccccc-4000-4000-8000-000000000032', 'bbbbbbbb-4000-4000-8000-000000000003', 'aaaaaaaa-4000-4000-8000-000000000002', 2);

-- 1. No player result in a draft
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000001');
select throws_ok($$select public.report_rack('dddddddd-4000-4000-8000-000000000001', 'bbbbbbbb-4000-4000-8000-000000000002', 'm1', 'cccccccc-4000-4000-8000-000000000021', 'cccccccc-4000-4000-8000-000000000022', 1, 'cccccccc-4000-4000-8000-000000000021')$$,
  'P0001', 'this tournament is not running', 'a player cannot report in a draft');

-- 2. A confirm needs something scored
select lives_ok($$select public.report_rack('dddddddd-4000-4000-8000-000000000011', 'bbbbbbbb-4000-4000-8000-000000000001', 'm1', 'cccccccc-4000-4000-8000-000000000011', 'cccccccc-4000-4000-8000-000000000012', 1, 'cccccccc-4000-4000-8000-000000000011')$$,
  'a player reports a rack');
select pg_temp.as_db();
-- a report with every rack voided (the reporter took them back)
update public.rack_events set voided_at = now() where id = 'dddddddd-4000-4000-8000-000000000011';
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000002');
select throws_ok($$select public.confirm_match('bbbbbbbb-4000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'nothing has been scored in this match yet', 'the opponent cannot confirm a match with no live rack');
select pg_temp.as_db();
update public.rack_events set voided_at = null where id = 'dddddddd-4000-4000-8000-000000000011';
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000002');
select lives_ok($$select public.confirm_match('bbbbbbbb-4000-4000-8000-000000000001', 'm1')$$,
  'with a rack scored the opponent can confirm');

-- 3. A rack id used elsewhere is refused, not swallowed
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000001');
select throws_ok($$select public.report_rack('dddddddd-4000-4000-8000-000000000011', 'bbbbbbbb-4000-4000-8000-000000000003', 'm9', 'cccccccc-4000-4000-8000-000000000031', 'cccccccc-4000-4000-8000-000000000032', 1, 'cccccccc-4000-4000-8000-000000000031')$$,
  'P0001', 'that rack id is already used', 'a rack id from another tournament is refused');
select is((select count(*)::int from public.rack_events where tournament_id = 'bbbbbbbb-4000-4000-8000-000000000003'), 0,
  'and nothing was stored there');
select lives_ok($$select public.report_rack('dddddddd-4000-4000-8000-000000000012', 'bbbbbbbb-4000-4000-8000-000000000003', 'm1', 'cccccccc-4000-4000-8000-000000000031', 'cccccccc-4000-4000-8000-000000000032', 1, 'cccccccc-4000-4000-8000-000000000031')$$,
  'a fresh rack id works');
select lives_ok($$select public.report_rack('dddddddd-4000-4000-8000-000000000012', 'bbbbbbbb-4000-4000-8000-000000000003', 'm1', 'cccccccc-4000-4000-8000-000000000031', 'cccccccc-4000-4000-8000-000000000032', 1, 'cccccccc-4000-4000-8000-000000000031')$$,
  'and the same rack sent again is still harmless');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select throws_ok($$select public.director_set_rack('bbbbbbbb-4000-4000-8000-000000000003', 'm2', 'cccccccc-4000-4000-8000-000000000031', 'cccccccc-4000-4000-8000-000000000032', 'dddddddd-4000-4000-8000-000000000011', 1, 'cccccccc-4000-4000-8000-000000000031')$$,
  'P0001', 'that rack id is already used', 'a director entering a rack cannot reuse an id from another match either');

-- 4. After the finish, players' writes stop; a director is never blocked
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select lives_ok($$select public.finish_tournament('bbbbbbbb-4000-4000-8000-000000000003')$$, 'the director finishes F');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000002');
select throws_ok($$select public.dispute_match('bbbbbbbb-4000-4000-8000-000000000003', 'm1')$$,
  'P0001', 'this tournament is not running', 'a player cannot dispute after the finish');
select throws_ok($$select public.confirm_match('bbbbbbbb-4000-4000-8000-000000000003', 'm1')$$,
  'P0001', 'this tournament is not running', 'a player cannot confirm after the finish');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000001');
select throws_ok($$select public.report_rack('dddddddd-4000-4000-8000-000000000013', 'bbbbbbbb-4000-4000-8000-000000000003', 'm1', 'cccccccc-4000-4000-8000-000000000031', 'cccccccc-4000-4000-8000-000000000032', 2, 'cccccccc-4000-4000-8000-000000000031')$$,
  'P0001', 'this tournament is not running', 'a player cannot report after the finish');
select throws_ok($$select public.void_rack('dddddddd-4000-4000-8000-000000000012')$$,
  'P0001', 'this tournament is not running', 'a player cannot void a rack after the finish');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select lives_ok($$select public.director_set_rack('bbbbbbbb-4000-4000-8000-000000000003', 'm2', 'cccccccc-4000-4000-8000-000000000031', 'cccccccc-4000-4000-8000-000000000032', 'dddddddd-4000-4000-8000-000000000014', 1, 'cccccccc-4000-4000-8000-000000000031')$$,
  'a director can still enter a result after the finish');

-- 5. Size limits
select throws_ok(format($$select public.create_tournament('Big', 'single-elimination', %L::jsonb)$$,
  '{"v":1,"config":{"format":"single-elimination","raceTo":2},"junk":"' || repeat('x', 5000) || '"}'),
  'P0001', 'the settings are too large', 'a large settings blob is refused');
select throws_ok(format($$select public.director_override('bbbbbbbb-4000-4000-8000-000000000001', 'withdraw', %L::jsonb)$$,
  '{"v":1,"entrant":"x","junk":"' || repeat('x', 5000) || '"}'),
  'P0001', 'that change is not in the right shape', 'a large override payload is refused');
select pg_temp.as_db();
update public.app_settings set value = true where key = 'link_signin';
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select throws_ok(format($$select * from public.add_invitations('bbbbbbbb-4000-4000-8000-000000000001', %L::jsonb)$$,
  (select jsonb_agg('N' || n)::text from generate_series(1, 61) n)),
  'P0001', 'a tournament can have at most 60 invitations', 'a list of more than 60 names is refused up front');

-- 6. A director cannot make a sign-in link for the owner or another director
select pg_temp.as_db();
update public.app_settings set value = true where key = 'link_signin';
update public.profiles set is_owner = true, is_director_capable = true where id = 'aaaaaaaa-4000-4000-8000-000000000002';
insert into auth.users (id, phone, aud, role) values ('aaaaaaaa-4000-4000-8000-0000000000d2', '15555558190', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-4000-4000-8000-0000000000d2';
-- the director enters the owner and the peer director in their own tournament, which is allowed
insert into public.entries (tournament_id, person_id) values
  ('bbbbbbbb-4000-4000-8000-000000000001', 'aaaaaaaa-4000-4000-8000-0000000000d2');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select throws_ok($$select public.mint_sign_in_link('aaaaaaaa-4000-4000-8000-000000000002')$$,
  'P0001', 'not allowed', 'a director cannot make a link that signs in as the owner');
select throws_ok($$select public.mint_sign_in_link('aaaaaaaa-4000-4000-8000-0000000000d2')$$,
  'P0001', 'not allowed', 'nor one that signs in as another director');
select lives_ok($$select public.mint_sign_in_link('aaaaaaaa-4000-4000-8000-000000000001')$$,
  'but can for an ordinary player in their tournament');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000002');
select lives_ok($$select public.mint_sign_in_link('aaaaaaaa-4000-4000-8000-0000000000d2')$$,
  'the owner can make one for a director');
select lives_ok($$select public.mint_sign_in_link('aaaaaaaa-4000-4000-8000-000000000002')$$,
  'and for themselves');

-- 7. A director clears a stored result; nobody else can
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-000000000001');
select throws_ok($$select public.clear_match_report('bbbbbbbb-4000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'directors only', 'a player cannot clear a result');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select throws_ok($$select public.clear_match_report('bbbbbbbb-4000-4000-8000-000000000001', 'nope')$$,
  'P0001', 'nothing reported for this match yet', 'clearing something that does not exist says so');
select is((select count(*)::int from public.rack_events where match_key = 'm1' and tournament_id = 'bbbbbbbb-4000-4000-8000-000000000001'), 1, 'the result and its rack are there');
select lives_ok($$select public.clear_match_report('bbbbbbbb-4000-4000-8000-000000000001', 'm1')$$,
  'a director clears a confirmed result');
select is((select count(*)::int from public.rack_events where match_key = 'm1' and tournament_id = 'bbbbbbbb-4000-4000-8000-000000000001'), 0, 'its racks go with it');
select is((select count(*)::int from public.audit_log where action = 'clear_match_report' and tournament_id = 'bbbbbbbb-4000-4000-8000-000000000001'), 1, 'and it is audited');

-- A director reads entrants' numbers only.
select pg_temp.as_db();
insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-4000-4000-8000-000000000003', '15555558191', 'authenticated', 'authenticated');
select pg_temp.as_user('aaaaaaaa-4000-4000-8000-0000000000d1');
select is(public.visible_phone('aaaaaaaa-4000-4000-8000-000000000001', 'bbbbbbbb-4000-4000-8000-000000000001'), '15555558102', 'a director reads an entrant''s number');
select is(public.visible_phone('aaaaaaaa-4000-4000-8000-000000000003', 'bbbbbbbb-4000-4000-8000-000000000001'), null, 'but not the number of someone outside the tournament');
select pg_temp.as_db();

select * from finish();
rollback;
