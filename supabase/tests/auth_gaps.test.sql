-- Owner recovery, abandoned-guest clean-up and the per-tournament guest switch (ADR 0013).
-- Fake names and test numbers only. Everything is rolled back.
begin;
select plan(70);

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
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

-- 01 will be the owner, 02 directs T1, 03 is a player, 04 directs T2 (all phone users, so profiles
-- are made by the trigger). n1 to n4 are anonymous sign-ins with no profile. g1 to g6 are anonymous
-- guests with profiles.
insert into auth.users (id, phone, aud, role, is_anonymous, created_at, last_sign_in_at) values
  ('aaaaaaaa-6000-4000-8000-000000000001', '15555550601', 'authenticated', 'authenticated', false, now(), null),
  ('aaaaaaaa-6000-4000-8000-000000000002', '15555550602', 'authenticated', 'authenticated', false, now(), null),
  ('aaaaaaaa-6000-4000-8000-000000000003', '15555550603', 'authenticated', 'authenticated', false, now() - interval '90 days', null),
  ('aaaaaaaa-6000-4000-8000-000000000004', '15555550604', 'authenticated', 'authenticated', false, now(), null),
  ('aaaaaaaa-6000-4000-8000-0000000000a1', null, 'authenticated', 'authenticated', true, now(), null),
  ('aaaaaaaa-6000-4000-8000-0000000000a2', null, 'authenticated', 'authenticated', true, now(), null),
  ('aaaaaaaa-6000-4000-8000-0000000000a3', null, 'authenticated', 'authenticated', true, now(), null),
  ('aaaaaaaa-6000-4000-8000-0000000000a4', null, 'authenticated', 'authenticated', true, now(), null),
  ('aaaaaaaa-6000-4000-8000-0000000000b1', null, 'authenticated', 'authenticated', true, now() - interval '60 days', null),
  ('aaaaaaaa-6000-4000-8000-0000000000b2', null, 'authenticated', 'authenticated', true, now() - interval '60 days', null),
  ('aaaaaaaa-6000-4000-8000-0000000000b3', null, 'authenticated', 'authenticated', true, now() - interval '5 days', null),
  ('aaaaaaaa-6000-4000-8000-0000000000b4', null, 'authenticated', 'authenticated', true, now() - interval '60 days', now() - interval '5 days'),
  ('aaaaaaaa-6000-4000-8000-0000000000b5', null, 'authenticated', 'authenticated', true, now() - interval '60 days', null),
  ('aaaaaaaa-6000-4000-8000-0000000000b6', null, 'authenticated', 'authenticated', true, now() - interval '60 days', null);
insert into public.profiles (id, display_name, created_at)
  select id, 'Guest ' || right(id::text, 2), created_at from auth.users
  where id::text like 'aaaaaaaa-6000-4000-8000-0000000000b%';
update public.profiles set is_director_capable = true
  where id in ('aaaaaaaa-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-000000000004');
update public.profiles set created_at = now() - interval '90 days'
  where id = 'aaaaaaaa-6000-4000-8000-000000000003';
insert into public.tournaments (id, name, created_by, format, settings) values
  ('bbbbbbbb-6000-4000-8000-000000000001', 'T1', 'aaaaaaaa-6000-4000-8000-000000000002', 'single-elimination', '{"v":1}'),
  ('bbbbbbbb-6000-4000-8000-000000000002', 'T2', 'aaaaaaaa-6000-4000-8000-000000000004', 'single-elimination', '{"v":1}');
insert into public.tournament_directors values
  ('bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-000000000002'),
  ('bbbbbbbb-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-000000000004');
-- b2 is in a tournament; b5 has an unused sign-in link of their own (a cascade, so no obstacle);
-- b6 was invited by a director, so a row elsewhere still points at them.
insert into public.entries (tournament_id, person_id)
  values ('bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-0000000000b2');
insert into public.sign_in_links (kind, token_hash, person_id, created_by, expires_at)
  values ('signin', 'hash-b5', 'aaaaaaaa-6000-4000-8000-0000000000b5', 'aaaaaaaa-6000-4000-8000-0000000000b5', now() + interval '1 day');
insert into public.invitations (tournament_id, name, token_hash, invited_by, claimed_by, claimed_at)
  values ('bbbbbbbb-6000-4000-8000-000000000001', 'x', 'hash-b6', 'aaaaaaaa-6000-4000-8000-000000000002',
          'aaaaaaaa-6000-4000-8000-0000000000b6', now());

-- ---------------------------------------------------------------- 1. owner recovery
select pg_temp.as_db();
-- The seed makes an owner and may switch links on; start from a bare database.
update public.profiles set is_owner = false;
update public.app_settings set value = false;
select throws_ok($$select public.recover_owner()$$, 'P0001', 'there is no owner yet; run bootstrap_owner',
  'recovery refuses while there is no owner');
update public.profiles set is_owner = true, is_director_capable = true
  where id = 'aaaaaaaa-6000-4000-8000-000000000001';
update public.tournaments set created_by = 'aaaaaaaa-6000-4000-8000-000000000001'
  where id = 'bbbbbbbb-6000-4000-8000-000000000002';

select is(has_function_privilege('anon', 'public.recover_owner(text)', 'execute'), false, 'anyone not signed in cannot run recovery');
select is(has_function_privilege('authenticated', 'public.recover_owner(text)', 'execute'), false, 'nor can a signed-in person');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000001');
select throws_ok($$select public.recover_owner()$$, '42501', null, 'not even the owner, from the app');
select pg_temp.as_db();

select is((select value from public.app_settings where key = 'link_signin'), false, 'links start off in this test');
select lives_ok($$select set_config('t.first', public.recover_owner('https://example.test/'), true)$$,
  'the database owner can run recovery');
select matches(current_setting('t.first'), '^https://example\.test/#/i/[0-9a-f]{64}$', 'it prints one link, with a long token');
select is((select value from public.app_settings where key = 'link_signin'), true, 'and turns link sign-in on');
select is((select count(*)::int from public.sign_in_links where kind = 'signin'
           and person_id = 'aaaaaaaa-6000-4000-8000-000000000001' and used_at is null), 1, 'one unused link for the owner');
select lives_ok($$select set_config('t.link', public.recover_owner('https://example.test/'), true)$$, 'running it again');
select is((select count(*)::int from public.sign_in_links where kind = 'signin'
           and person_id = 'aaaaaaaa-6000-4000-8000-000000000001' and used_at is null), 1, 'replaces the earlier unused link');
select is((select count(*)::int from public.sign_in_links where token_hash = substring(current_setting('t.link') from '[0-9a-f]{64}$')),
  0, 'the token itself is not stored');
select is((select count(*)::int from public.sign_in_links where token_hash = public.hash_token(substring(current_setting('t.link') from '[0-9a-f]{64}$'))),
  1, 'only its hash is');
select ok((select expires_at from public.sign_in_links where kind = 'signin' and person_id = 'aaaaaaaa-6000-4000-8000-000000000001' and used_at is null)
  between now() + interval '55 minutes' and now() + interval '1 hour', 'it expires within the hour');
select is((select count(*)::int from public.audit_log where action = 'recover_owner'), 2, 'each run is audited');
select is((select count(*)::int from public.audit_log where action = 'recover_owner'
  and actor is null and old is null and (new - 'link') = '{}'::jsonb), 2, 'with the link id only: no token, name or number');
select is((select count(*)::int from public.audit_log where (coalesce(new::text, '') || coalesce(old::text, ''))
  like '%' || substring(current_setting('t.link') from '[0-9a-f]{64}$') || '%'), 0, 'the token is in no audit row');

-- Expired links fail, even for the right phone
update public.sign_in_links set expires_at = now() - interval '1 minute'
  where kind = 'signin' and person_id = 'aaaaaaaa-6000-4000-8000-000000000001' and used_at is null;
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a1');
select throws_ok(format($$select public.claim_link(%L)$$, substring(current_setting('t.link') from '[0-9a-f]{64}$')),
  'P0001', 'this link has expired', 'an expired recovery link fails');
select pg_temp.as_db();
select lives_ok($$select set_config('t.link', public.recover_owner('https://example.test/'), true)$$, 'a fresh one is made');

-- Using it on a new phone
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a1');
select is((select kind from public.claim_link(substring(current_setting('t.link') from '[0-9a-f]{64}$'))), 'signin',
  'the new phone signs the owner in');
select pg_temp.as_db();
select is((select is_owner from public.profiles where id = 'aaaaaaaa-6000-4000-8000-0000000000a1'), true, 'it is now the owner account');
select is((select count(*)::int from public.profiles where id = 'aaaaaaaa-6000-4000-8000-000000000001'), 0, 'the old account is gone');
select is((select created_by from public.tournaments where id = 'bbbbbbbb-6000-4000-8000-000000000002'),
  'aaaaaaaa-6000-4000-8000-0000000000a1'::uuid, 'and the owner''s rows moved with them');
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a2');
select throws_ok(format($$select public.claim_link(%L)$$, substring(current_setting('t.link') from '[0-9a-f]{64}$')),
  'P0001', 'this link was already used', 'the link works once');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000a1');
select is(public.is_owner(), true, 'is_owner holds for the new account');

-- ---------------------------------------------------------------- 2. abandoned guests
-- Owner is a1 now. Listed: b1 (old, nothing else) and b5 (old, only a cascading link). Not listed:
-- b2 (in a tournament), b3 (recent), b4 (signed in recently), b6 (invited), the phone user 03 (old),
-- the owner, and the new anonymous sign-ins with no profile.
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000003');
select throws_ok($$select * from public.list_abandoned_guests(30)$$, 'P0001', 'only the owner can do this', 'a player cannot list');
select throws_ok($$select public.remove_abandoned_guests(30)$$, 'P0001', 'only the owner can do this', 'a player cannot remove');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select throws_ok($$select public.remove_abandoned_guests(30)$$, 'P0001', 'only the owner can do this', 'nor can a director');
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000b1');
select throws_ok($$select public.remove_abandoned_guests(30)$$, 'P0001', 'only the owner can do this', 'nor a guest');
select pg_temp.as_guest();
select throws_ok($$select * from public.list_abandoned_guests(30)$$, '42501', null, 'nor anyone not signed in');
select is(has_function_privilege('authenticated', 'public.abandoned_guest_ids(integer, integer)', 'execute'), false,
  'the helper is not callable from the app');

select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000a1');
select throws_ok($$select * from public.list_abandoned_guests(3)$$, 'P0001', 'days must be at least 7', 'a very short window is refused');
select throws_ok($$select public.remove_abandoned_guests(null)$$, 'P0001', 'days must be at least 7', 'and so is none');
select is((select total from public.list_abandoned_guests(30)), 2, 'the owner sees two abandoned guests');
select is((select ids from public.list_abandoned_guests(30)),
  array['aaaaaaaa-6000-4000-8000-0000000000b1', 'aaaaaaaa-6000-4000-8000-0000000000b5']::uuid[], 'b1 and b5, by id');
select is((select total from public.list_abandoned_guests(100)), 0, 'a longer window finds none');
select is(public.remove_abandoned_guests(30), 2, 'removing reports how many');
select pg_temp.as_db();
select is((select count(*)::int from public.profiles where id::text like 'aaaaaaaa-6000-4000-8000-0000000000b%'), 4,
  'four guests remain: in a tournament, recent, recently signed in, invited');
select is((select count(*)::int from auth.users where id in ('aaaaaaaa-6000-4000-8000-0000000000b1', 'aaaaaaaa-6000-4000-8000-0000000000b5')), 0,
  'the two accounts are gone');
select is((select count(*)::int from public.sign_in_links where token_hash = 'hash-b5'), 0, 'a removed guest''s own link went with them');
select is((select count(*)::int from public.entries where person_id = 'aaaaaaaa-6000-4000-8000-0000000000b2'), 1, 'someone in a tournament is untouched');
select is((select count(*)::int from public.profiles where id = 'aaaaaaaa-6000-4000-8000-000000000003'), 1, 'a phone user is untouched however old');
select is((select count(*)::int from public.profiles where id = 'aaaaaaaa-6000-4000-8000-0000000000a1' and is_owner), 1, 'the owner is untouched');
select is((select count(*)::int from public.audit_log where action = 'remove_abandoned_guests'
  and actor = 'aaaaaaaa-6000-4000-8000-0000000000a1'), 1, 'the removal is audited');
select is((select new from public.audit_log where action = 'remove_abandoned_guests'),
  jsonb_build_object('days', 30, 'count', 2,
    'ids', jsonb_build_array('aaaaaaaa-6000-4000-8000-0000000000b1', 'aaaaaaaa-6000-4000-8000-0000000000b5')),
  'with the days, the count and the ids');
select is((select count(*)::int from public.audit_log where action = 'remove_abandoned_guests'
  and new::text like '%Guest %'), 0, 'and no names');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000a1');
select is(public.remove_abandoned_guests(30), 0, 'nothing left to remove');

-- ---------------------------------------------------------------- 3. per-tournament guests
select pg_temp.as_db();
select is((select guests_allowed from public.tournaments where id = 'bbbbbbbb-6000-4000-8000-000000000001'), false, 'a tournament starts closed to guests');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000003');
select throws_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000001', true)$$, 'P0001', 'directors only', 'a player cannot change it');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000004');
select throws_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000001', true)$$, 'P0001', 'directors only', 'nor a director of another tournament');
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a3');
select throws_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000001', true)$$, 'P0001', 'directors only', 'nor a guest');
select pg_temp.as_guest();
select throws_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000001', true)$$, '42501', null, 'nor anyone not signed in');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select throws_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000099', true)$$, 'P0001', 'no such tournament', 'an unknown tournament is refused');

-- Master switch off: nothing opens
select pg_temp.as_db();
update public.app_settings set value = false where key = 'guest_signin';
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select lives_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000001', true)$$, 'a director turns guests on for their tournament');
select pg_temp.as_guest();
select is(public.guest_signin_open(), false, 'the owner''s master switch off keeps it closed');
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a3');
select throws_ok($$select public.claim_guest('Sam')$$, 'P0001', 'guests are switched off', 'and a guest cannot sign up');

-- Master on, tournament open
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-0000000000a1');
select lives_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000002', false)$$, 'the owner can set it on any tournament');
select lives_ok($$select public.set_guest_signin(true)$$, 'the owner switches guests on');
select pg_temp.as_guest();
select is(public.guest_signin_open(), true, 'now the sign-in page may show the name box');
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a3');
select lives_ok($$select public.claim_guest('Sam')$$, 'a guest signs up while a tournament takes guests');
select lives_ok($$select public.add_entry('bbbbbbbb-6000-4000-8000-000000000001', 'aaaaaaaa-6000-4000-8000-0000000000a3', null)$$,
  'and joins that tournament');
select throws_ok($$select public.add_entry('bbbbbbbb-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-0000000000a3', null)$$,
  'P0001', 'guests cannot join this tournament', 'but not one that has not opened to guests');
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000003');
select lives_ok($$select public.add_entry('bbbbbbbb-6000-4000-8000-000000000002', 'aaaaaaaa-6000-4000-8000-000000000003', null)$$,
  'a phone user joins either, the guest rule does not apply');

-- Closing it again
select pg_temp.as_user('aaaaaaaa-6000-4000-8000-000000000002');
select lives_ok($$select public.set_guests_allowed('bbbbbbbb-6000-4000-8000-000000000001', false)$$, 'the director turns it off');
select pg_temp.as_guest();
select is(public.guest_signin_open(), false, 'no tournament takes guests, so the box goes away');
select pg_temp.as_anon('aaaaaaaa-6000-4000-8000-0000000000a4');
select throws_ok($$select public.claim_guest('Pat')$$, 'P0001', 'no tournament is taking guests', 'a new guest is refused');
select pg_temp.as_db();
select is((select count(*)::int from public.entries where person_id = 'aaaaaaaa-6000-4000-8000-0000000000a3'), 1,
  'a guest already in stays in');

-- Audit: ids and flags only
select is((select count(*)::int from public.audit_log where action = 'set_guests_allowed'), 3, 'every change is audited');
select is((select count(*)::int from public.audit_log where action = 'set_guests_allowed'
  and old ? 'on' and new ? 'on' and tournament_id is not null and (new - 'on') = '{}'::jsonb), 3, 'with the flag and the tournament id only');
select is((select count(*)::int from public.audit_log where (coalesce(new::text, '') || coalesce(old::text, '')) like '%1555555%'), 0,
  'no phone numbers in any audit row');

select * from finish();
rollback;
