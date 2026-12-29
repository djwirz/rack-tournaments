-- Fixes found by the full-stack tests (docs/testing-report-2026-12.md). Each is a raw-fact check
-- (who, when, how big); none decides a game rule (ADR 0005).
--
-- 1. Players could report, void, confirm and dispute racks in a draft or a finished tournament.
--    Now a player's writes need the tournament to be running. A director is never blocked (spec).
-- 2. The opponent could confirm a match with nothing scored, which closed it and locked the reporter
--    out until a director reopened it. A player's confirm now needs at least one live rack.
-- 3. A rack id already used in another tournament or match returned success and stored nothing.
--    It now says so. A retry of the same rack in the same match stays harmless.
-- 4. Blobs a director sends (settings, override payloads) and the invitation list had no size limit.
-- 6. PRIVILEGE ESCALATION: a director could make a sign-in link for the owner (or another director)
--    by entering them in their own tournament, then use it on their own phone to become that person.
--    Only the owner can now make a link for a person who is the owner or allowed to direct.
-- 7. Any player could lock any match for everyone by reporting it with two other players, and the
--    director had no way to remove that. clear_match_report is the director's remedy; the app now
--    ignores such a report and tells the director.
-- 5. The cap of 100 guests (and 60 invitations) could be passed by callers racing each other; both
--    now take a lock before counting.

create or replace function public.report_rack(
  p_rack uuid, p_tournament uuid, p_match_key text, p_entry_a uuid, p_entry_b uuid,
  p_rack_no integer, p_winner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  m public.match_reports;
  old public.rack_events;
begin
  if me is null then raise exception 'sign in first'; end if;
  if not exists (
    select 1 from public.entries
    where tournament_id = p_tournament and person_id = me and id in (p_entry_a, p_entry_b)) then
    raise exception 'you are not a player in this match';
  end if;
  if (select status from public.tournaments where id = p_tournament) is distinct from 'running' then
    raise exception 'this tournament is not running';
  end if;
  insert into public.match_reports (tournament_id, match_key, entry_a, entry_b, reporter)
  values (p_tournament, p_match_key, p_entry_a, p_entry_b, me)
  on conflict (tournament_id, match_key) do nothing;
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.reporter <> me then raise exception 'another player is reporting this match'; end if;
  if m.confirmed_at is not null then raise exception 'this match is closed'; end if;
  if p_winner not in (m.entry_a, m.entry_b) then raise exception 'the winner is not in this match'; end if;
  select * into old from public.rack_events where id = p_rack;
  if old.id is not null then
    if old.tournament_id <> p_tournament or old.match_key <> p_match_key then
      raise exception 'that rack id is already used';
    end if;
    return;
  end if;
  if p_rack_no <> coalesce((select max(rack_no) from public.rack_events
      where tournament_id = p_tournament and match_key = p_match_key and voided_at is null), 0) + 1 then
    raise exception 'racks go in order';
  end if;
  insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
  values (p_rack, p_tournament, p_match_key, p_rack_no, p_winner);
end $$;

create or replace function public.director_set_rack(
  p_tournament uuid, p_match_key text, p_entry_a uuid, p_entry_b uuid,
  p_rack uuid, p_rack_no integer, p_winner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.match_reports;
  old public.rack_events;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  insert into public.match_reports (tournament_id, match_key, entry_a, entry_b, reporter)
  values (p_tournament, p_match_key, p_entry_a, p_entry_b, auth.uid())
  on conflict (tournament_id, match_key) do nothing;
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.confirmed_at is not null then raise exception 'reopen the match first'; end if;
  if p_winner not in (m.entry_a, m.entry_b) then raise exception 'the winner is not in this match'; end if;
  select * into old from public.rack_events where id = p_rack;
  if old.id is not null then
    if old.tournament_id <> p_tournament or old.match_key <> p_match_key then
      raise exception 'that rack id is already used';
    end if;
    return;
  end if;
  if p_rack_no <> coalesce((select max(rack_no) from public.rack_events
      where tournament_id = p_tournament and match_key = p_match_key and voided_at is null), 0) + 1 then
    raise exception 'racks go in order';
  end if;
  insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
  values (p_rack, p_tournament, p_match_key, p_rack_no, p_winner);
  perform public.audit(p_tournament, 'director_set_rack', null,
    jsonb_build_object('match', p_match_key, 'rack', p_rack_no, 'winner', p_winner));
end $$;

create or replace function public.void_rack(p_rack uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rack_events;
  m public.match_reports;
begin
  select * into r from public.rack_events where id = p_rack;
  if r.id is null then raise exception 'no such rack'; end if;
  select * into m from public.match_reports
  where tournament_id = r.tournament_id and match_key = r.match_key;
  if m.reporter <> auth.uid() then raise exception 'only the reporter voids a rack'; end if;
  if m.confirmed_at is not null then raise exception 'this match is closed'; end if;
  if (select status from public.tournaments where id = r.tournament_id) is distinct from 'running' then
    raise exception 'this tournament is not running';
  end if;
  update public.rack_events set voided_at = coalesce(voided_at, now()) where id = p_rack;
end $$;

create or replace function public.confirm_match(p_tournament uuid, p_match_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  m public.match_reports;
  is_dir boolean := public.is_director(p_tournament);
begin
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.match_key is null then raise exception 'nothing reported for this match yet'; end if;
  if m.confirmed_at is not null then raise exception 'this match is already confirmed'; end if;
  if not is_dir then
    if me = m.reporter then raise exception 'the other player confirms'; end if;
    if not exists (
      select 1 from public.entries
      where tournament_id = p_tournament and person_id = me and id in (m.entry_a, m.entry_b)) then
      raise exception 'you are not a player in this match';
    end if;
    if (select status from public.tournaments where id = p_tournament) is distinct from 'running' then
      raise exception 'this tournament is not running';
    end if;
    if not exists (select 1 from public.rack_events
        where tournament_id = p_tournament and match_key = p_match_key and voided_at is null) then
      raise exception 'nothing has been scored in this match yet';
    end if;
  end if;
  update public.match_reports set confirmed_by = me, confirmed_at = now()
  where tournament_id = p_tournament and match_key = p_match_key;
  if is_dir then
    perform public.audit(p_tournament, 'director_confirm', null, jsonb_build_object('match', p_match_key));
  end if;
end $$;

create or replace function public.dispute_match(p_tournament uuid, p_match_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.match_reports;
begin
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.match_key is null then raise exception 'nothing reported for this match yet'; end if;
  if m.confirmed_at is not null then raise exception 'this match is closed; ask a director'; end if;
  if not exists (
    select 1 from public.entries
    where tournament_id = p_tournament and person_id = auth.uid() and id in (m.entry_a, m.entry_b)) then
    raise exception 'you are not a player in this match';
  end if;
  if (select status from public.tournaments where id = p_tournament) is distinct from 'running' then
    raise exception 'this tournament is not running';
  end if;
  update public.match_reports set disputed_by = auth.uid(), disputed_at = now()
  where tournament_id = p_tournament and match_key = p_match_key;
end $$;

-- Size limits: a settings document is a few hundred bytes, an override a few hundred more.
create or replace function public.create_tournament(
  p_name text, p_format text, p_settings jsonb, p_buy_in_cents integer default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  tid uuid;
begin
  if not (public.is_owner() or exists (
      select 1 from public.profiles where id = me and is_director_capable)) then
    raise exception 'only a director-capable person creates a tournament';
  end if;
  if octet_length(p_settings::text) > 4000 then raise exception 'the settings are too large'; end if;
  if jsonb_typeof(p_settings #> '{config,raceTo}') is distinct from 'number'
     or (p_settings #>> '{config,raceTo}')::numeric < 1 then
    raise exception 'choose how many games a match is played to';
  end if;
  if p_buy_in_cents is not null and p_buy_in_cents not between 1 and 1000000 then
    raise exception 'the buy-in must be more than nothing and at most 10000 dollars';
  end if;
  insert into public.tournaments (name, created_by, format, settings, buy_in_cents)
  values (p_name, me, p_format, p_settings, p_buy_in_cents) returning id into tid;
  insert into public.tournament_directors (tournament_id, person_id) values (tid, me);
  perform public.audit(tid, 'create_tournament', null,
    jsonb_build_object('name', p_name, 'format', p_format)
    || case when p_buy_in_cents is null then '{}'::jsonb
         else jsonb_build_object('buyInCents', p_buy_in_cents) end);
  return tid;
end $$;

create or replace function public.director_override(p_tournament uuid, p_kind text, p_payload jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  oid uuid;
  has_match boolean := jsonb_typeof(p_payload -> 'match') = 'string';
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if p_kind not in ('setSlot', 'withdraw', 'setLength', 'setDeadline', 'forfeit', 'tiebreak') then
    raise exception 'unknown kind of change';
  end if;
  if octet_length(p_payload::text) > 4000 then
    raise exception 'that change is not in the right shape';
  end if;
  if p_payload ->> 'v' is distinct from '1' then
    raise exception 'that change is not in the right shape';
  end if;
  if not coalesce((
    case p_kind
      when 'setSlot' then has_match and p_payload -> 'slot' in ('0'::jsonb, '1'::jsonb)
        and jsonb_typeof(p_payload -> 'entrant') = 'string'
      when 'withdraw' then jsonb_typeof(p_payload -> 'entrant') = 'string'
      when 'setLength' then has_match and jsonb_typeof(p_payload -> 'raceTo') = 'number'
        and (p_payload ->> 'raceTo')::numeric >= 1 and (p_payload ->> 'raceTo')::numeric = trunc((p_payload ->> 'raceTo')::numeric)
      when 'setDeadline' then has_match and jsonb_typeof(p_payload -> 'due') = 'number'
      when 'forfeit' then has_match and jsonb_typeof(p_payload -> 'winner') = 'string'
      when 'tiebreak' then
        p_payload ->> 'how' in ('game', 'coin')
        and jsonb_typeof(p_payload -> 'entrants') = 'array'
        and jsonb_array_length(p_payload -> 'entrants') between 2 and 64
        and not exists (
          select 1 from jsonb_array_elements(p_payload -> 'entrants') e
          where jsonb_typeof(e) <> 'string' or e #>> '{}' = '')
        and (select count(distinct e #>> '{}') from jsonb_array_elements(p_payload -> 'entrants') e)
          = jsonb_array_length(p_payload -> 'entrants')
    end), false) then
    raise exception 'that change is not in the right shape';
  end if;
  insert into public.overrides (tournament_id, kind, payload, created_by)
  values (p_tournament, p_kind, p_payload, auth.uid()) returning id into oid;
  perform public.audit(p_tournament, 'override:' || p_kind, null, p_payload);
  return oid;
end $$;

-- Reject a long list before inserting anything (the total of 60 was only checked afterwards).
create or replace function public.add_invitations(p_tournament uuid, p_names jsonb)
returns table (id uuid, name text, token text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  n text;
  t text;
  new_id uuid;
  added integer := 0;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if not public.link_signin_enabled() then raise exception 'links are switched off'; end if;
  if jsonb_typeof(p_names) is distinct from 'array' then raise exception 'invitations must be a list'; end if;
  if jsonb_array_length(p_names) > 60 then raise exception 'a tournament can have at most 60 invitations'; end if;
  -- One call per tournament at a time, so the totals checked below cannot be raced past.
  perform pg_advisory_xact_lock(hashtextextended(p_tournament::text, 0));
  -- A raise anywhere below undoes every insert of this call.
  for n in select btrim(value #>> '{}') from jsonb_array_elements(p_names)
  loop
    if n is null or char_length(n) < 1 or char_length(n) > 40 then
      raise exception 'a name must be 1 to 40 characters';
    end if;
    t := public.new_link_token();
    insert into public.invitations (tournament_id, name, token_hash, invited_by)
    values (p_tournament, n, public.hash_token(t), me) returning invitations.id into new_id;
    added := added + 1;
    id := new_id; name := n; token := t;
    return next;
  end loop;
  if (select count(*) from public.invitations i where i.tournament_id = p_tournament) > 60 then
    raise exception 'a tournament can have at most 60 invitations';
  end if;
  if (select count(*) from public.invitations i
      where i.invited_by = me and i.created_at > now() - interval '1 day') > 200 then
    raise exception 'too many invitations today';
  end if;
  perform public.audit(p_tournament, 'add_invitations', null, jsonb_build_object('count', added));
end $$;

-- The cap of 100 guest accounts: count under a lock so racing callers cannot all pass it.
create or replace function public.claim_guest(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n text := btrim(coalesce(p_name, ''));
begin
  if me is null or not public.is_anonymous() then raise exception 'sign in as a guest first'; end if;
  if not public.guest_signin_enabled() then raise exception 'guests are switched off'; end if;
  if not public.guest_signin_open() then raise exception 'no tournament is taking guests'; end if;
  if exists (select 1 from public.profiles where id = me) then raise exception 'already signed in as someone'; end if;
  if char_length(n) < 1 or char_length(n) > 40 then raise exception 'a name must be 1 to 40 characters'; end if;
  perform pg_advisory_xact_lock(hashtextextended('claim_guest', 0));
  if (select count(*) from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous) >= 100 then
    raise exception 'too many guests';
  end if;
  insert into public.profiles (id, display_name) values (me, n);
  perform public.audit(null, 'claim_guest', null, null);
end $$;

-- A director may make a sign-in link for a player in their tournament, but never for the owner or
-- for anyone who is allowed to direct: those links would hand over their powers. Only the owner can
-- (and anyone can make their own).
create or replace function public.mint_sign_in_link(p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  fresh text := public.new_link_token();
  lid uuid;
  days integer := 14;
begin
  if me is null or not exists (select 1 from public.profiles where id = me) then
    raise exception 'sign in first';
  end if;
  if not public.link_signin_enabled() then raise exception 'links are switched off'; end if;
  if not exists (select 1 from public.profiles where id = p_person) then
    raise exception 'no such person';
  end if;
  if p_person = me then
    days := 30;
  elsif public.is_owner() then
    null; -- the owner may make a link for anyone
  elsif exists (select 1 from public.profiles where id = p_person and (is_owner or is_director_capable)) then
    raise exception 'not allowed';
  elsif not (exists (select 1 from public.entries e
                     where e.person_id = p_person and public.is_director(e.tournament_id))
      or exists (select 1 from public.invitations i
                 where i.claimed_by = p_person and i.invited_by = me)) then
    raise exception 'not allowed';
  end if;
  delete from public.sign_in_links
  where person_id = p_person and created_by = me and kind = 'signin' and used_at is null;
  insert into public.sign_in_links (kind, token_hash, person_id, created_by, expires_at)
  values ('signin', public.hash_token(fresh), p_person, me, now() + make_interval(days => days))
  returning id into lid;
  perform public.audit(null, 'mint_sign_in_link', null,
    jsonb_build_object('link', lid, 'person', p_person));
  return fresh;
end $$;

-- A director removes a stored result and its racks, in any state (a mistaken or hostile report for
-- the wrong players). Logged with the match key and what was there; ids only.
create function public.clear_match_report(p_tournament uuid, p_match_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.match_reports;
  racks integer;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key for update;
  if m.match_key is null then raise exception 'nothing reported for this match yet'; end if;
  select count(*)::integer into racks from public.rack_events
  where tournament_id = p_tournament and match_key = p_match_key;
  delete from public.match_reports where tournament_id = p_tournament and match_key = p_match_key;
  perform public.audit(p_tournament, 'clear_match_report',
    jsonb_build_object('match', p_match_key, 'entries', jsonb_build_array(m.entry_a, m.entry_b),
                       'racks', racks, 'was_confirmed', m.confirmed_at is not null),
    null);
end $$;
revoke execute on function public.clear_match_report(uuid, text) from public, anon, authenticated;
grant execute on function public.clear_match_report(uuid, text) to authenticated;

-- A director may read the numbers of people in their own tournament, not of anyone
-- (found by the full-stack tests: any director could read any phone-login user's number).
create or replace function public.visible_phone(p_person uuid, p_tournament uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  allowed boolean;
  in_it boolean := exists (select 1 from public.entries where tournament_id = p_tournament and person_id = p_person);
begin
  if me is null then return null; end if;
  allowed := me = p_person
    or (public.is_director(p_tournament) and in_it)
    or (
      in_it
      and exists (select 1 from public.entries where tournament_id = p_tournament and person_id = me)
      and not (select hide_phone from public.profiles where id = p_person)
    );
  if not allowed then return null; end if;
  return (select phone from auth.users where id = p_person);
end $$;
