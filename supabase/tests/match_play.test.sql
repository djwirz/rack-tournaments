-- Playing matches (ADR 0010). Fake people and numbers only. Everything is rolled back.
begin;
select plan(44);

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

-- d directs T (running); p1..p4 play; o is outside. Entries e1..e4. T2 is a draft.
insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-3000-4000-8000-0000000000d1', '15555559101', 'authenticated', 'authenticated'),
  ('aaaaaaaa-3000-4000-8000-000000000001', '15555559102', 'authenticated', 'authenticated'),
  ('aaaaaaaa-3000-4000-8000-000000000002', '15555559103', 'authenticated', 'authenticated'),
  ('aaaaaaaa-3000-4000-8000-000000000003', '15555559104', 'authenticated', 'authenticated'),
  ('aaaaaaaa-3000-4000-8000-000000000004', '15555559105', 'authenticated', 'authenticated'),
  ('aaaaaaaa-3000-4000-8000-0000000000e0', '15555559106', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-3000-4000-8000-0000000000d1';
insert into public.tournaments (id, name, created_by, format, settings, status) values
  ('bbbbbbbb-3000-4000-8000-000000000001', 'T', 'aaaaaaaa-3000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running'),
  ('bbbbbbbb-3000-4000-8000-000000000002', 'T2', 'aaaaaaaa-3000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'draft');
insert into public.tournament_directors values
  ('bbbbbbbb-3000-4000-8000-000000000001', 'aaaaaaaa-3000-4000-8000-0000000000d1'),
  ('bbbbbbbb-3000-4000-8000-000000000002', 'aaaaaaaa-3000-4000-8000-0000000000d1');
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-3000-4000-8000-000000000001', 'bbbbbbbb-3000-4000-8000-000000000001', 'aaaaaaaa-3000-4000-8000-000000000001', 1),
  ('cccccccc-3000-4000-8000-000000000002', 'bbbbbbbb-3000-4000-8000-000000000001', 'aaaaaaaa-3000-4000-8000-000000000002', 2),
  ('cccccccc-3000-4000-8000-000000000003', 'bbbbbbbb-3000-4000-8000-000000000001', 'aaaaaaaa-3000-4000-8000-000000000003', 3),
  ('cccccccc-3000-4000-8000-000000000004', 'bbbbbbbb-3000-4000-8000-000000000001', 'aaaaaaaa-3000-4000-8000-000000000004', 4);

-- Reporting
select pg_temp.as_guest();
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000001', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 1, 'cccccccc-3000-4000-8000-000000000001')$$,
  '42501', null, 'a guest cannot report');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-0000000000e0');
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000001', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 1, 'cccccccc-3000-4000-8000-000000000001')$$,
  'P0001', 'you are not a player in this match', 'an outsider cannot report');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000003');
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000001', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 1, 'cccccccc-3000-4000-8000-000000000001')$$,
  'P0001', 'you are not a player in this match', 'a player in another match cannot report this one');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000001');
select lives_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000001', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 1, 'cccccccc-3000-4000-8000-000000000001')$$,
  'a player reports the first rack');
select lives_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000001', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 1, 'cccccccc-3000-4000-8000-000000000001')$$,
  'sending it again is harmless');
select is((select count(*) from public.rack_events where match_key = 'm1')::int, 1, 'and stores it once');
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000003', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 3, 'cccccccc-3000-4000-8000-000000000001')$$,
  'P0001', 'racks go in order', 'a rack number cannot skip ahead');
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000003', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 2, 'cccccccc-3000-4000-8000-000000000003')$$,
  'P0001', 'the winner is not in this match', 'the winner must be one of the two');
select lives_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000002', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 2, 'cccccccc-3000-4000-8000-000000000001')$$,
  'the second rack goes in');
select lives_ok($$select public.void_rack('dddddddd-3000-4000-8000-000000000002')$$, 'the reporter voids their last rack');
select lives_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000004', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 2, 'cccccccc-3000-4000-8000-000000000001')$$,
  'and sends it again as the same rack number');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000002');
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000005', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 3, 'cccccccc-3000-4000-8000-000000000002')$$,
  'P0001', 'another player is reporting this match', 'the other player cannot also report');
select throws_ok($$select public.void_rack('dddddddd-3000-4000-8000-000000000001')$$,
  'P0001', 'only the reporter voids a rack', 'nor void');

-- Confirming and disputing
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000001');
select throws_ok($$select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'the other player confirms', 'the reporter cannot confirm their own match');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000003');
select throws_ok($$select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'you are not a player in this match', 'someone else in the tournament cannot confirm it');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000002');
select lives_ok($$select public.dispute_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$, 'the other player disputes');
select is((select disputed_by from public.match_reports where match_key = 'm1'), 'aaaaaaaa-3000-4000-8000-000000000002'::uuid, 'and it is recorded');

-- The director steps in
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000001');
select throws_ok($$select public.director_set_rack('bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 'dddddddd-3000-4000-8000-000000000006', 3, 'cccccccc-3000-4000-8000-000000000001')$$,
  'P0001', 'directors only', 'a player cannot use the director rack call');
select throws_ok($$select public.reopen_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'directors only', 'nor reopen');
select throws_ok($$select public.finish_tournament('bbbbbbbb-3000-4000-8000-000000000001')$$,
  'P0001', 'directors only', 'nor finish');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-0000000000d1');
select lives_ok($$select public.director_set_rack('bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 'dddddddd-3000-4000-8000-000000000006', 3, 'cccccccc-3000-4000-8000-000000000001')$$,
  'a director adds a rack to a disputed match');
select lives_ok($$select public.director_void_rack('dddddddd-3000-4000-8000-000000000006')$$, 'and voids it');
select lives_ok($$select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$, 'the director confirms it as it stands');
select ok((select confirmed_at is not null from public.match_reports where match_key = 'm1'), 'it is confirmed');

-- Closed means closed, for players
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000001');
select throws_ok($$select public.report_rack('dddddddd-3000-4000-8000-000000000007', 'bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 3, 'cccccccc-3000-4000-8000-000000000001')$$,
  'P0001', 'this match is closed', 'a confirmed match takes no more racks');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000002');
select throws_ok($$select public.dispute_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$,
  'P0001', 'this match is closed; ask a director', 'and no more disputes');

-- Reopen
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-0000000000d1');
select throws_ok($$select public.director_void_rack('dddddddd-3000-4000-8000-000000000001')$$,
  'P0001', 'reopen the match first', 'a director must reopen a confirmed match before changing racks');
select throws_ok($$select public.director_set_rack('bbbbbbbb-3000-4000-8000-000000000001', 'm1', 'cccccccc-3000-4000-8000-000000000001', 'cccccccc-3000-4000-8000-000000000002', 'dddddddd-3000-4000-8000-000000000008', 3, 'cccccccc-3000-4000-8000-000000000001')$$,
  'P0001', 'reopen the match first', 'nor add one');
select lives_ok($$select public.reopen_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$, 'the director reopens it');
select ok((select confirmed_at is null and disputed_at is null from public.match_reports where match_key = 'm1'), 'confirmation and dispute are cleared');
select lives_ok($$select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000001', 'm1')$$, 'and confirms again');

-- A match the director enters, and a normal one
select lives_ok($$select public.director_set_rack('bbbbbbbb-3000-4000-8000-000000000001', 'm2', 'cccccccc-3000-4000-8000-000000000003', 'cccccccc-3000-4000-8000-000000000004', 'dddddddd-3000-4000-8000-000000000010', 1, 'cccccccc-3000-4000-8000-000000000003')$$,
  'a director enters the first rack of a match nobody reported');
select is((select reporter from public.match_reports where match_key = 'm2'), 'aaaaaaaa-3000-4000-8000-0000000000d1'::uuid, 'and is its reporter');
select lives_ok($$select public.director_set_rack('bbbbbbbb-3000-4000-8000-000000000001', 'm2', 'cccccccc-3000-4000-8000-000000000003', 'cccccccc-3000-4000-8000-000000000004', 'dddddddd-3000-4000-8000-000000000011', 2, 'cccccccc-3000-4000-8000-000000000003')$$,
  'and the second');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000004');
select lives_ok($$select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000001', 'm2')$$, 'a player confirms a director-entered match');

-- Finishing
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-0000000000d1');
select throws_ok($$select public.finish_tournament('bbbbbbbb-3000-4000-8000-000000000002')$$,
  'P0001', 'only a running tournament can be finished', 'a draft cannot be finished');
select lives_ok($$select public.finish_tournament('bbbbbbbb-3000-4000-8000-000000000001')$$, 'a director finishes a running tournament');
select is((select status from public.tournaments where id = 'bbbbbbbb-3000-4000-8000-000000000001'), 'finished', 'it is finished');
select throws_ok($$select public.finish_tournament('bbbbbbbb-3000-4000-8000-000000000001')$$,
  'P0001', 'only a running tournament can be finished', 'and not twice');

-- A whole four-player tournament through the functions: two semifinals and a final, each
-- reported by one player and confirmed by the other. (Who wins is not the database's business.)
select pg_temp.as_db();
insert into public.tournaments (id, name, created_by, format, settings, status) values
  ('bbbbbbbb-3000-4000-8000-000000000003', 'T3', 'aaaaaaaa-3000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running');
insert into public.tournament_directors values
  ('bbbbbbbb-3000-4000-8000-000000000003', 'aaaaaaaa-3000-4000-8000-0000000000d1');
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-3000-4000-8000-0000000000f1', 'bbbbbbbb-3000-4000-8000-000000000003', 'aaaaaaaa-3000-4000-8000-000000000001', 1),
  ('cccccccc-3000-4000-8000-0000000000f2', 'bbbbbbbb-3000-4000-8000-000000000003', 'aaaaaaaa-3000-4000-8000-000000000002', 2),
  ('cccccccc-3000-4000-8000-0000000000f3', 'bbbbbbbb-3000-4000-8000-000000000003', 'aaaaaaaa-3000-4000-8000-000000000003', 3),
  ('cccccccc-3000-4000-8000-0000000000f4', 'bbbbbbbb-3000-4000-8000-000000000003', 'aaaaaaaa-3000-4000-8000-000000000004', 4);
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000001');
select public.report_rack('dddddddd-3000-4000-8000-0000000000a1', 'bbbbbbbb-3000-4000-8000-000000000003', 'R1M1', 'cccccccc-3000-4000-8000-0000000000f1', 'cccccccc-3000-4000-8000-0000000000f4', 1, 'cccccccc-3000-4000-8000-0000000000f1');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000004');
select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000003', 'R1M1');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000003');
select public.report_rack('dddddddd-3000-4000-8000-0000000000a2', 'bbbbbbbb-3000-4000-8000-000000000003', 'R1M2', 'cccccccc-3000-4000-8000-0000000000f2', 'cccccccc-3000-4000-8000-0000000000f3', 1, 'cccccccc-3000-4000-8000-0000000000f3');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000002');
select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000003', 'R1M2');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000001');
select public.report_rack('dddddddd-3000-4000-8000-0000000000a3', 'bbbbbbbb-3000-4000-8000-000000000003', 'R2M1', 'cccccccc-3000-4000-8000-0000000000f1', 'cccccccc-3000-4000-8000-0000000000f3', 1, 'cccccccc-3000-4000-8000-0000000000f1');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-000000000003');
select public.confirm_match('bbbbbbbb-3000-4000-8000-000000000003', 'R2M1');
select is((select count(*) from public.match_reports where tournament_id = 'bbbbbbbb-3000-4000-8000-000000000003' and confirmed_at is not null)::int, 3, 'a four-player tournament ends with all three matches confirmed');
select pg_temp.as_user('aaaaaaaa-3000-4000-8000-0000000000d1');
select lives_ok($$select public.finish_tournament('bbbbbbbb-3000-4000-8000-000000000003')$$, 'and the director finishes it');
select is((select status from public.tournaments where id = 'bbbbbbbb-3000-4000-8000-000000000003'), 'finished', 'finished');

-- The log
select pg_temp.as_db();
select ok((select count(*) from public.audit_log where action in
  ('director_set_rack', 'director_void_rack', 'reopen_match', 'director_confirm', 'finish_tournament')) >= 7,
  'every director action is in the audit log');
select is((select count(*) from public.audit_log
  where (coalesce(old::text, '') || coalesce(new::text, '')) like '%5555559%')::int, 0, 'and none holds a phone number');

select * from finish();
rollback;
