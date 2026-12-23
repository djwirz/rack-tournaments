-- Personal invite links (ADR 0007). Fake names only. Everything is rolled back.
begin;
select plan(32);

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.as_anon(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p, 'role', 'authenticated', 'is_anonymous', true)::text, true);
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

-- d1 directs T1 (a draft); d2 directs T2; p1 is a phone user; a1, a2, a3 are anonymous sign-ins.
insert into auth.users (id, phone, aud, role, is_anonymous) values
  ('aaaaaaaa-2000-4000-8000-000000000001', '15555550301', 'authenticated', 'authenticated', false),
  ('aaaaaaaa-2000-4000-8000-000000000002', '15555550302', 'authenticated', 'authenticated', false),
  ('aaaaaaaa-2000-4000-8000-000000000003', '15555550303', 'authenticated', 'authenticated', false),
  ('aaaaaaaa-2000-4000-8000-0000000000a1', null, 'authenticated', 'authenticated', true),
  ('aaaaaaaa-2000-4000-8000-0000000000a2', null, 'authenticated', 'authenticated', true),
  ('aaaaaaaa-2000-4000-8000-0000000000a3', null, 'authenticated', 'authenticated', true);
update public.profiles set is_director_capable = true
  where id in ('aaaaaaaa-2000-4000-8000-000000000001', 'aaaaaaaa-2000-4000-8000-000000000002');
insert into public.tournaments (id, name, created_by, format, settings) values
  ('bbbbbbbb-2000-4000-8000-000000000001', 'T1', 'aaaaaaaa-2000-4000-8000-000000000001', 'single-elimination', '{"v":1}'),
  ('bbbbbbbb-2000-4000-8000-000000000002', 'T2', 'aaaaaaaa-2000-4000-8000-000000000002', 'single-elimination', '{"v":1}');
insert into public.tournament_directors values
  ('bbbbbbbb-2000-4000-8000-000000000001', 'aaaaaaaa-2000-4000-8000-000000000001'),
  ('bbbbbbbb-2000-4000-8000-000000000002', 'aaaaaaaa-2000-4000-8000-000000000002');

select is((select count(*) from public.profiles where id::text like 'aaaaaaaa-2000-4000-8000-0000000000a%')::int, 0,
  'an anonymous sign-in has no profile');

-- Who may add
select pg_temp.as_guest();
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  '42501', null, 'a guest cannot add invitations');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  'P0001', 'directors only', 'a player cannot add invitations');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  'P0001', 'directors only', 'another tournament''s director cannot add');

-- The director adds, and bad input is refused
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select is(public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"," Ed ","Di"]'::jsonb), 3,
  'a director adds three names');
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["  "]'::jsonb)$$,
  'P0001', 'a name must be 1 to 40 characters', 'an empty name is refused');
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["This name is well over forty characters long ok"]'::jsonb)$$,
  'P0001', 'a name must be 1 to 40 characters', 'a long name is refused');
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '{"a":1}'::jsonb)$$,
  'P0001', 'invitations must be a list', 'a non-list is refused');
select is((select count(*) from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where status = 'invited')::int, 3,
  'all three are invited, and Ed''s spaces are trimmed');
select is((select count(*) from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Ed')::int, 1,
  'the trimmed name is stored');
select set_config('t.cy', (select token from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Cy'), true);

-- Who may read
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select * from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001')$$,
  'P0001', 'directors only', 'another director cannot list');
select throws_ok($$select count(*) from public.invitations$$, '42501', null, 'nobody reads the table directly');
select pg_temp.as_guest();
select throws_ok($$select * from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001')$$,
  '42501', null, 'a guest cannot list');

-- The link page: open to anyone, for a real token only
select is((select invitee from public.peek_invitation(current_setting('t.cy'))), 'Cy', 'peek shows the invitee''s name');
select is((select count(*) from public.peek_invitation('nope'))::int, 0, 'peek shows nothing for a bad token');

-- Claiming
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a1');
select throws_ok($$select public.add_entry('bbbbbbbb-2000-4000-8000-000000000001', 'aaaaaaaa-2000-4000-8000-0000000000a1', null)$$,
  'P0001', 'join with your invite link, or sign in with your phone', 'an anonymous person cannot join on their own');
select throws_ok($$select public.claim_invitation('nope')$$, 'P0001', 'this link is not valid', 'a bad token is refused');
select is(public.claim_invitation(current_setting('t.cy')), 'bbbbbbbb-2000-4000-8000-000000000001'::uuid,
  'a claim returns the tournament');
select is((select display_name from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000a1'), 'Cy',
  'the claim made their profile with the invited name');
select is((select count(*) from public.entries where person_id = 'aaaaaaaa-2000-4000-8000-0000000000a1')::int, 1,
  'and their entry');
select is(public.claim_invitation(current_setting('t.cy')), 'bbbbbbbb-2000-4000-8000-000000000001'::uuid,
  'the same person coming back is let through');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a2');
select throws_ok($$select public.claim_invitation(current_setting('t.cy'))$$,
  'P0001', 'this link was already used', 'a second person cannot use the same link');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select is((select status from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Cy'),
  'in_tournament', 'the director sees them in the tournament');

-- Reissue: the next claim takes over the entry
select set_config('t.cy2', public.reissue_invitation((select id from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Cy')), true);
select isnt(current_setting('t.cy2'), current_setting('t.cy'), 'a reissue makes a new token');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a2');
select throws_ok($$select public.claim_invitation(current_setting('t.cy'))$$,
  'P0001', 'this link is not valid', 'the old link no longer works');
select public.claim_invitation(current_setting('t.cy2'));
select is((select array_agg(person_id::text order by person_id) from public.entries where tournament_id = 'bbbbbbbb-2000-4000-8000-000000000001'),
  array['aaaaaaaa-2000-4000-8000-0000000000a2'], 'the entry moved to the new account');

-- A started tournament: the claim binds the person but makes no entry
select pg_temp.as_db();
update public.tournaments set status = 'running' where id = 'bbbbbbbb-2000-4000-8000-000000000001';
select set_config('t.di', (select token from public.invitations where name = 'Di'), true);
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a3');
select public.claim_invitation(current_setting('t.di'));
select is((select count(*) from public.entries where person_id = 'aaaaaaaa-2000-4000-8000-0000000000a3')::int, 0,
  'after the start a claim makes no entry');

-- Remove, audit, a phone login still joins, the cap, and finishing
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select public.remove_invitation((select id from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Ed'));
select is((select count(*) from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Ed')::int, 0,
  'a director removes an invitation');
select pg_temp.as_db();
select is((select count(*) from public.audit_log
  where (coalesce(old::text, '') || coalesce(new::text, '')) ~ ('Cy|Ed|Di|' || current_setting('t.cy') || '|' || current_setting('t.cy2')))::int, 0,
  'the audit log holds no names or tokens');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select lives_ok($$select public.add_entry('bbbbbbbb-2000-4000-8000-000000000002', 'aaaaaaaa-2000-4000-8000-000000000003', null)$$,
  'a phone login still joins a draft on their own');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select public.add_invitations('bbbbbbbb-2000-4000-8000-000000000002',
  (select jsonb_agg('P' || n) from generate_series(1, 61) n))$$,
  'P0001', 'a tournament can have at most 60 invitations', 'more than 60 in a tournament is refused');
select pg_temp.as_db();
update public.tournaments set status = 'finished' where id = 'bbbbbbbb-2000-4000-8000-000000000001';
select is((select count(*) from public.invitations where tournament_id = 'bbbbbbbb-2000-4000-8000-000000000001')::int, 0,
  'finishing the tournament deletes its invitations');

select * from finish();
rollback;
