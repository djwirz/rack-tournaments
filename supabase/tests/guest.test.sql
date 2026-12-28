-- Guest sign-in (ADR 0009). Fake names only. Everything is rolled back.
begin;
select plan(15);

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

-- d1 directs T1 (a draft); d2 directs T2; p1 is a phone user; a1 to a5 are anonymous sign-ins.
insert into auth.users (id, phone, aud, role, is_anonymous) values
  ('aaaaaaaa-2000-4000-8000-000000000001', '15555550301', 'authenticated', 'authenticated', false),
  ('aaaaaaaa-2000-4000-8000-000000000002', '15555550302', 'authenticated', 'authenticated', false),
  ('aaaaaaaa-2000-4000-8000-000000000003', '15555550303', 'authenticated', 'authenticated', false),
  ('aaaaaaaa-2000-4000-8000-0000000000a1', null, 'authenticated', 'authenticated', true),
  ('aaaaaaaa-2000-4000-8000-0000000000a2', null, 'authenticated', 'authenticated', true),
  ('aaaaaaaa-2000-4000-8000-0000000000a3', null, 'authenticated', 'authenticated', true),
  ('aaaaaaaa-2000-4000-8000-0000000000a4', null, 'authenticated', 'authenticated', true),
  ('aaaaaaaa-2000-4000-8000-0000000000a5', null, 'authenticated', 'authenticated', true);
update public.profiles set is_owner = true where id = 'aaaaaaaa-2000-4000-8000-000000000001';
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

-- Off by default
select pg_temp.as_guest();
select is(public.guest_signin_enabled(), false, 'guests start switched off, and anyone can see that');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a1');
select throws_ok($$select public.claim_guest('Sam')$$, 'P0001', 'guests are switched off', 'a guest cannot get a profile while it is off');

-- Only the owner flips it
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select throws_ok($$select public.set_guest_signin(true)$$, 'P0001', 'only the owner can change this', 'a player cannot switch guests on');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select lives_ok($$select public.set_guest_signin(true)$$, 'the owner can');
-- ADR 0013: a guest also needs a tournament that takes guests.
select pg_temp.as_db();
update public.tournaments set guests_allowed = true where id = 'bbbbbbbb-2000-4000-8000-000000000001';
select pg_temp.as_guest();
select is(public.guest_signin_enabled(), true, 'and anyone can see it is on');

-- Claiming
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a1');
select throws_ok($$select public.claim_guest('   ')$$, 'P0001', 'a name must be 1 to 40 characters', 'a blank name is refused');
select throws_ok($$select public.claim_guest('This name is well over forty characters long ok')$$, 'P0001',
  'a name must be 1 to 40 characters', 'a long name is refused');
select lives_ok($$select public.claim_guest(' Sam ')$$, 'a guest claims a profile');
select is((select display_name from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000a1'), 'Sam', 'with the trimmed name');
select throws_ok($$select public.claim_guest('Sam again')$$, 'P0001', 'already signed in as someone', 'a second claim is refused');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select throws_ok($$select public.claim_guest('Pat')$$, 'P0001', 'sign in as a guest first', 'a phone user is not a guest');

-- A guest then plays like anyone: joins a draft, sees no numbers
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a1');
select lives_ok($$select public.add_entry('bbbbbbbb-2000-4000-8000-000000000001', 'aaaaaaaa-2000-4000-8000-0000000000a1', null)$$,
  'a guest joins a draft tournament on their own');
select is(public.visible_phone('aaaaaaaa-2000-4000-8000-000000000003', 'bbbbbbbb-2000-4000-8000-000000000001'), null,
  'and sees no phone numbers');

-- The cap: 100 guest accounts
select pg_temp.as_db();
insert into auth.users (id, aud, role, is_anonymous)
  select gen_random_uuid(), 'authenticated', 'authenticated', true from generate_series(1, 99);
insert into public.profiles (id) select id from auth.users where is_anonymous
  and id not in (select id from public.profiles) and id <> 'aaaaaaaa-2000-4000-8000-0000000000a2';
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a2');
select throws_ok($$select public.claim_guest('Late')$$, 'P0001', 'too many guests', 'the 101st guest is refused');

select * from finish();
rollback;
