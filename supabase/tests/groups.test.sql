-- Groups into a bracket (ADR 0017): the database knows nothing about the format, so a director can
-- make one and record the changes it uses (a tiebreak inside a group, a seat filled by hand).
-- Fake people and numbers only. Everything is rolled back.
begin;
select plan(8);

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-5000-4000-8000-0000000000d1', '15555559301', 'authenticated', 'authenticated'),
  ('aaaaaaaa-5000-4000-8000-0000000000e0', '15555559302', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-5000-4000-8000-0000000000d1';

select pg_temp.as_user('aaaaaaaa-5000-4000-8000-0000000000d1');
select lives_ok($$select public.create_tournament('G', 'groups-to-bracket', '{"v":1,"config":{"format":"groups-to-bracket","groups":2,"advance":2,"raceTo":3}}'::jsonb)$$,
  'a director creates groups into a bracket');
select is((select format from public.tournaments where name = 'G'), 'groups-to-bracket', 'its format is stored as it is');
select is((select settings #>> '{config,advance}' from public.tournaments where name = 'G'), '2', 'its settings are stored as the engine defines them');

-- Make it running, as Start would, to record changes against it.
select set_config('role', 'postgres', true);
update public.tournaments set status = 'running' where name = 'G';
-- Overrides must name entries of this tournament (migration 20270106000001), so seed three.
insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-5000-4000-8000-000000000001', '15555559303', 'authenticated', 'authenticated'),
  ('aaaaaaaa-5000-4000-8000-000000000002', '15555559304', 'authenticated', 'authenticated'),
  ('aaaaaaaa-5000-4000-8000-000000000003', '15555559305', 'authenticated', 'authenticated');
insert into public.entries (id, tournament_id, person_id)
select ('cccccccc-5000-4000-8000-00000000000' || n)::uuid, (select id from public.tournaments where name = 'G'),
  ('aaaaaaaa-5000-4000-8000-00000000000' || n)::uuid from generate_series(1, 3) n;
select pg_temp.as_user('aaaaaaaa-5000-4000-8000-0000000000d1');

select lives_ok($$select public.director_override((select id from public.tournaments where name = 'G'), 'tiebreak',
  '{"v":1,"how":"coin","entrants":["cccccccc-5000-4000-8000-000000000001","cccccccc-5000-4000-8000-000000000002","cccccccc-5000-4000-8000-000000000003"]}')$$,
  'a director records a tiebreak among the level entries of one group');
select lives_ok($$select public.director_override((select id from public.tournaments where name = 'G'), 'setSlot',
  '{"v":1,"match":"R1M1","slot":1,"entrant":"cccccccc-5000-4000-8000-000000000001"}')$$,
  'a director fills an open bracket seat');
select lives_ok($$select public.director_override((select id from public.tournaments where name = 'G'), 'forfeit',
  '{"v":1,"match":"G1R1M1","winner":"cccccccc-5000-4000-8000-000000000001"}')$$,
  'a director records a forfeit in a group match');
select pg_temp.as_user('aaaaaaaa-5000-4000-8000-0000000000e0');
select throws_ok($$select public.director_override((select id from public.tournaments where name = 'G'), 'tiebreak',
  '{"v":1,"how":"game","entrants":["a","b"]}')$$, 'P0001', 'directors only', 'someone else cannot');
select set_config('role', 'postgres', true);
select is((select count(*)::int from public.audit_log where action like 'override:%'), 3, 'each change is in the audit log');

select * from finish();
rollback;
