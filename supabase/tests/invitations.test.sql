-- Link sign-in (ADRs 0007 and 0008). Fake names only. Everything is rolled back.
begin;
select plan(65);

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

-- Counts rows in any table still pointing at a profile id, found from the catalog like move_person does.
create function pg_temp.refs(p uuid) returns integer language plpgsql as $$
declare r record; n integer; total integer := 0;
begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass and array_length(c.conkey, 1) = 1
  loop
    execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into n using p;
    total := total + n;
  end loop;
  return total;
end $$;

select is((select count(*) from public.profiles where id::text like 'aaaaaaaa-2000-4000-8000-0000000000a%')::int, 0,
  'an anonymous sign-in has no profile');
insert into auth.users (id, email, aud, role, is_anonymous)
  values ('aaaaaaaa-2000-4000-8000-0000000000e1', 'fake@example.test', 'authenticated', 'authenticated', false);
select is((select count(*) from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000e1')::int, 0,
  'an email sign-up gets no profile either');

-- The switch is off by default and blocks everything
select pg_temp.as_guest();
select is(public.link_signin_enabled(), false, 'link sign-in starts switched off, and anyone can see that');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  'P0001', 'links are switched off', 'a director cannot make links while it is off');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a1');
select throws_ok($$select * from public.claim_link('nope')$$, 'P0001', 'links are switched off', 'and no link can be used');
select pg_temp.as_db();
update public.app_settings set value = true where key = 'link_signin';

-- Who may add
select pg_temp.as_guest();
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  '42501', null, 'a guest cannot add invitations');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  'P0001', 'directors only', 'a player cannot add invitations');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"]'::jsonb)$$,
  'P0001', 'directors only', 'another tournament''s director cannot add');

-- The director adds; tokens come back once; bad input is refused
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select set_config('t.all', (select jsonb_object_agg(name, token)::text
  from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["Cy"," Ed ","Di"]'::jsonb)), true);
select is((select count(*) from jsonb_object_keys(current_setting('t.all')::jsonb))::int, 3, 'a director adds three names and gets three links');
select is(length(current_setting('t.all')::jsonb ->> 'Ed'), 64, 'each token is 64 hex characters, and Ed''s spaces were trimmed');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["  "]'::jsonb)$$,
  'P0001', 'a name must be 1 to 40 characters', 'an empty name is refused');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '["This name is well over forty characters long ok"]'::jsonb)$$,
  'P0001', 'a name must be 1 to 40 characters', 'a long name is refused');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000001', '{"a":1}'::jsonb)$$,
  'P0001', 'invitations must be a list', 'a non-list is refused');
select is((select count(*) from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where status = 'invited')::int, 3,
  'all three show as invited');
select set_config('t.cy', current_setting('t.all')::jsonb ->> 'Cy', true);
select set_config('t.di', current_setting('t.all')::jsonb ->> 'Di', true);
select set_config('t.ed', current_setting('t.all')::jsonb ->> 'Ed', true);

-- Storage: only the hash is kept
select pg_temp.as_db();
select is((select count(*) from public.invitations where token_hash = current_setting('t.cy'))::int, 0, 'the token itself is not stored');
select is((select count(*) from public.invitations where token_hash = public.hash_token(current_setting('t.cy')))::int, 1, 'its hash is');

-- Who may read
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select * from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001')$$,
  'P0001', 'directors only', 'another director cannot list');
select throws_ok($$select count(*) from public.invitations$$, '42501', null, 'nobody reads the invitations table directly');
select throws_ok($$select count(*) from public.sign_in_links$$, '42501', null, 'nor the sign-in links table');
select throws_ok($$select count(*) from public.app_settings$$, '42501', null, 'nor the settings');
select pg_temp.as_guest();
select throws_ok($$select * from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001')$$,
  '42501', null, 'a guest cannot list');
select is((select name from public.peek_link(current_setting('t.cy'))), 'Cy', 'the link page shows the invitee''s name to anyone');
select is((select count(*) from public.peek_link('nope'))::int, 0, 'and nothing for a bad token');

-- Claiming
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a1');
select throws_ok($$select public.add_entry('bbbbbbbb-2000-4000-8000-000000000001', 'aaaaaaaa-2000-4000-8000-0000000000a1', null)$$,
  'P0001', 'join with your invite link first', 'a guest with no profile cannot join on their own');
select throws_ok($$select * from public.claim_link('nope')$$, 'P0001', 'this link is not valid', 'a bad token is refused');
select is((select tournament_id from public.claim_link(current_setting('t.cy'))), 'bbbbbbbb-2000-4000-8000-000000000001'::uuid,
  'a claim returns the tournament');
select is((select display_name from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000a1'), 'Cy',
  'the claim made their profile with the invited name');
select is((select count(*) from public.entries where person_id = 'aaaaaaaa-2000-4000-8000-0000000000a1')::int, 1, 'and their entry');
select is((select tournament_id from public.claim_link(current_setting('t.cy'))), 'bbbbbbbb-2000-4000-8000-000000000001'::uuid,
  'the same person coming back is let through');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a2');
select throws_ok($$select * from public.claim_link(current_setting('t.cy'))$$,
  'P0001', 'this link was already used', 'a second person cannot use the same link');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select is((select status from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Cy'),
  'in_tournament', 'the director sees them in the tournament');

-- Expiry: an old link says so, and the director can make a new one
select pg_temp.as_db();
update public.invitations set expires_at = now() - interval '1 day' where name = 'Ed';
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a3');
select throws_ok($$select * from public.claim_link(current_setting('t.ed'))$$, 'P0001', 'this link has expired', 'an expired link is refused');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select is((select status from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Ed'), 'expired',
  'the director sees it as expired');

-- Reissue: the next claim takes over the entry
select set_config('t.cy2', public.reissue_invitation((select id from public.list_invitations('bbbbbbbb-2000-4000-8000-000000000001') where name = 'Cy')), true);
select isnt(current_setting('t.cy2'), current_setting('t.cy'), 'a reissue makes a new token');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a2');
select throws_ok($$select * from public.claim_link(current_setting('t.cy'))$$,
  'P0001', 'this link is not valid', 'the old link no longer works');
select public.claim_link(current_setting('t.cy2'));
select is((select array_agg(person_id::text order by person_id) from public.entries where tournament_id = 'bbbbbbbb-2000-4000-8000-000000000001'),
  array['aaaaaaaa-2000-4000-8000-0000000000a2'], 'the entry moved to the new account');

-- A started tournament: the claim binds the person but makes no entry
select pg_temp.as_db();
update public.tournaments set status = 'running' where id = 'bbbbbbbb-2000-4000-8000-000000000001';
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a3');
select public.claim_link(current_setting('t.di'));
select is((select count(*) from public.entries where person_id = 'aaaaaaaa-2000-4000-8000-0000000000a3')::int, 0,
  'after the start a claim makes no entry');

-- Sign-in links: the same person on a new phone
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a4');
select throws_ok($$select public.mint_sign_in_link('aaaaaaaa-2000-4000-8000-0000000000a2')$$,
  'P0001', 'sign in first', 'a guest with no profile cannot make a sign-in link');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select public.mint_sign_in_link('aaaaaaaa-2000-4000-8000-0000000000a2')$$,
  'P0001', 'not allowed', 'a director of another tournament cannot make one for this player');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select set_config('t.si', public.mint_sign_in_link('aaaaaaaa-2000-4000-8000-0000000000a2'), true);
select is(length(current_setting('t.si')), 64, 'a director makes a sign-in link for a player in their tournament');
select pg_temp.as_guest();
select is((select kind from public.peek_link(current_setting('t.si'))), 'signin', 'the link page knows it is a sign-in link');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a3');
select throws_ok($$select * from public.claim_link(current_setting('t.si'))$$,
  'P0001', 'this phone is already signed in as someone', 'a phone already signed in as someone cannot take over another person');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a4');
select is((select kind from public.claim_link(current_setting('t.si'))), 'signin', 'the new phone uses the link');
select is((select array_agg(person_id::text) from public.entries where tournament_id = 'bbbbbbbb-2000-4000-8000-000000000001'),
  array['aaaaaaaa-2000-4000-8000-0000000000a4'], 'the entry is now on the new account');
select is((select display_name from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000a4'), 'Cy',
  'with the same name');
select pg_temp.as_db();
select is(pg_temp.refs('aaaaaaaa-2000-4000-8000-0000000000a2'), 0, 'nothing in any table still points at the old account');
select is((select count(*) from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000a2')::int, 0, 'the old profile is gone');
select is((select count(*) from auth.users where id = 'aaaaaaaa-2000-4000-8000-0000000000a2')::int, 0, 'and its anonymous account');
select is((select count(*) from public.audit_log where action = 'move_person'
  and new ->> 'from' = 'aaaaaaaa-2000-4000-8000-0000000000a2' and new ->> 'to' = 'aaaaaaaa-2000-4000-8000-0000000000a4')::int, 1,
  'the move is in the audit log with both ids');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a5');
select throws_ok($$select * from public.claim_link(current_setting('t.si'))$$, 'P0001', 'this link was already used', 'a sign-in link works once');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-0000000000a4');
select lives_ok($$select public.mint_sign_in_link('aaaaaaaa-2000-4000-8000-0000000000a4')$$, 'a person can make their own way back in');

-- The switch off stops minting and using, but not looking
select pg_temp.as_db();
update public.app_settings set value = false where key = 'link_signin';
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-0000000000a4');
select throws_ok($$select public.mint_sign_in_link('aaaaaaaa-2000-4000-8000-0000000000a4')$$, 'P0001', 'links are switched off', 'off blocks making a link');
select pg_temp.as_guest();
select is((select enabled from public.peek_link(current_setting('t.ed'))), false, 'and the link page can say so');
select pg_temp.as_db();
update public.app_settings set value = true where key = 'link_signin';

-- The first owner: made from the SQL editor, once
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000001');
select throws_ok($$select public.bootstrap_owner('Zed')$$, '42501', null, 'a signed-in person cannot call the owner bootstrap');
select pg_temp.as_db();
update public.profiles set is_owner = false;
select set_config('t.own', substring(public.bootstrap_owner('Zed') from '/#/i/(.*)$'), true);
select is(length(current_setting('t.own')), 64, 'the owner bootstrap prints a link');
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a5');
select public.claim_link(current_setting('t.own'));
select ok((select is_owner and is_director_capable and display_name = 'Zed' from public.profiles where id = 'aaaaaaaa-2000-4000-8000-0000000000a5'),
  'using it makes the owner, a director, with the chosen name');
select pg_temp.as_db();
select throws_ok($$select public.bootstrap_owner('Again')$$, 'P0001', 'an owner already exists', 'a second owner link cannot be made');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select throws_ok($$select public.set_link_signin(false)$$, 'P0001', 'only the owner can change this', 'only the owner flips the switch');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-0000000000a5');
select lives_ok($$select public.mint_sign_in_link('aaaaaaaa-2000-4000-8000-000000000003')$$, 'the owner can make a link for anyone');

-- Numbers and logs
select pg_temp.as_anon('aaaaaaaa-2000-4000-8000-0000000000a2');
select is(public.visible_phone('aaaaaaaa-2000-4000-8000-000000000003', 'bbbbbbbb-2000-4000-8000-000000000001'), null,
  'a guest session sees no phone number');
select pg_temp.as_db();
select is((select count(*) from public.audit_log
  where (coalesce(old::text, '') || coalesce(new::text, '')) ~
    ('Cy|Ed|Di|Zed|' || current_setting('t.cy') || '|' || current_setting('t.cy2') || '|' || current_setting('t.si') || '|' || current_setting('t.own')))::int, 0,
  'the audit log holds no names or tokens');

-- A phone login still joins; the cap; finishing
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000003');
select lives_ok($$select public.add_entry('bbbbbbbb-2000-4000-8000-000000000002', 'aaaaaaaa-2000-4000-8000-000000000003', null)$$,
  'a phone login still joins a draft on their own');
select pg_temp.as_user('aaaaaaaa-2000-4000-8000-000000000002');
select throws_ok($$select * from public.add_invitations('bbbbbbbb-2000-4000-8000-000000000002',
  (select jsonb_agg('P' || n) from generate_series(1, 61) n))$$,
  'P0001', 'a tournament can have at most 60 invitations', 'more than 60 in a tournament is refused');
select pg_temp.as_db();
update public.tournaments set status = 'finished' where id = 'bbbbbbbb-2000-4000-8000-000000000001';
select is((select count(*) from public.invitations where tournament_id = 'bbbbbbbb-2000-4000-8000-000000000001')::int, 0,
  'finishing the tournament deletes its invitations');

select * from finish();
rollback;
