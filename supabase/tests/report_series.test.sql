-- report_series (migration 20270105000001, ADR 0019). Fake people only; rolled back.
begin;
select plan(14);

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_db() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); end $$;

insert into auth.users (id, phone, aud, role) values
  ('aaaaaaaa-5000-4000-8000-0000000000d1', '15555559101', 'authenticated', 'authenticated'),
  ('aaaaaaaa-5000-4000-8000-000000000001', '15555559102', 'authenticated', 'authenticated'),
  ('aaaaaaaa-5000-4000-8000-000000000002', '15555559103', 'authenticated', 'authenticated'),
  ('aaaaaaaa-5000-4000-8000-000000000003', '15555559104', 'authenticated', 'authenticated');
update public.profiles set is_director_capable = true where id = 'aaaaaaaa-5000-4000-8000-0000000000d1';
insert into public.tournaments (id, name, created_by, format, settings, status) values
  ('bbbbbbbb-5000-4000-8000-000000000001', 'T', 'aaaaaaaa-5000-4000-8000-0000000000d1', 'single-elimination', '{"v":1}', 'running');
insert into public.tournament_directors values ('bbbbbbbb-5000-4000-8000-000000000001', 'aaaaaaaa-5000-4000-8000-0000000000d1');
insert into public.entries (id, tournament_id, person_id, seed) values
  ('cccccccc-5000-4000-8000-000000000001', 'bbbbbbbb-5000-4000-8000-000000000001', 'aaaaaaaa-5000-4000-8000-000000000001', 1),
  ('cccccccc-5000-4000-8000-000000000002', 'bbbbbbbb-5000-4000-8000-000000000001', 'aaaaaaaa-5000-4000-8000-000000000002', 2),
  ('cccccccc-5000-4000-8000-000000000003', 'bbbbbbbb-5000-4000-8000-000000000001', 'aaaaaaaa-5000-4000-8000-000000000003', 3);

select pg_temp.as_user('aaaaaaaa-5000-4000-8000-000000000001');
select is(public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"},
    {"id":"dddddddd-5000-4000-8000-000000000002","rack":2,"winner":"cccccccc-5000-4000-8000-000000000002"}]'::jsonb),
  2, 'a series of two racks is stored');
select is(public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"},
    {"id":"dddddddd-5000-4000-8000-000000000002","rack":2,"winner":"cccccccc-5000-4000-8000-000000000002"}]'::jsonb),
  0, 'sending it again stores nothing more');
select is(public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"},
    {"id":"dddddddd-5000-4000-8000-000000000002","rack":2,"winner":"cccccccc-5000-4000-8000-000000000002"},
    {"id":"dddddddd-5000-4000-8000-000000000003","rack":3,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb),
  1, 'a longer series adds only the new rack');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-0000000000f1","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb)$$,
  'P0001', 'this match already has different racks', 'different racks for the same numbers are refused');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000002"}]'::jsonb)$$,
  'P0001', 'this match already has different racks', 'a stored rack with another winner is refused');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm2',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb)$$,
  'P0001', 'that rack id is already used', 'a rack id from another match is refused');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm3',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-0000000000a1","rack":2,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb)$$,
  'P0001', 'racks go in order', 'a series that skips rack 1 is refused');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm3',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-0000000000a1","rack":1,"winner":"cccccccc-5000-4000-8000-000000000003"}]'::jsonb)$$,
  'P0001', 'the winner is not in this match', 'a winner from outside the match is refused');
select is((select count(*)::int from public.rack_events where match_key = 'm3'), 0, 'a refused series stores nothing');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm3',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002', '[]'::jsonb)$$,
  'P0001', 'there are no racks to send', 'an empty series is refused');

select pg_temp.as_user('aaaaaaaa-5000-4000-8000-000000000002');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb)$$,
  'P0001', 'another player is reporting this match', 'the opponent cannot send a series for a match someone else reports');
select pg_temp.as_user('aaaaaaaa-5000-4000-8000-000000000003');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb)$$,
  'P0001', 'you are not a player in this match', 'a bystander cannot send a series');
select pg_temp.as_user('aaaaaaaa-5000-4000-8000-000000000002');
select lives_ok($$select public.confirm_match('bbbbbbbb-5000-4000-8000-000000000001', 'm1')$$, 'the opponent confirms');
select pg_temp.as_user('aaaaaaaa-5000-4000-8000-000000000001');
select throws_ok($$select public.report_series('bbbbbbbb-5000-4000-8000-000000000001', 'm1',
  'cccccccc-5000-4000-8000-000000000001', 'cccccccc-5000-4000-8000-000000000002',
  '[{"id":"dddddddd-5000-4000-8000-000000000001","rack":1,"winner":"cccccccc-5000-4000-8000-000000000001"}]'::jsonb)$$,
  'P0001', 'this match is closed', 'a confirmed match is closed to a new series');

select * from finish();
rollback;
