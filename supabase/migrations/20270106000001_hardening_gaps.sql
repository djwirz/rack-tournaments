-- Gaps left by the full-stack tests (docs/testing-report-2026-12.md, ADR 0020). Only adds refusals; nothing
-- here decides a game rule (ADR 0005).
--  1. A director's override must name an entry of THIS tournament (setSlot, withdraw, forfeit, tiebreak).
--  2. A tournament's format column must agree with the format inside its settings.
--  3. A display name is trimmed (all whitespace), must not be blank, 1 to 40 characters, no control characters.
--  4. No match can hold more than 1997 racks: the app allows a race to at most 999, so the longest series is
--     999 + 998 = 1997. The database still cannot know the real race length, so this only stops runaway rows.

create function public.clean_name(p_name text) returns text
language plpgsql immutable set search_path = '' as $$
declare n text := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
begin
  if char_length(n) < 1 or char_length(n) > 40 then raise exception 'a name must be 1 to 40 characters'; end if;
  if n ~ '[[:cntrl:]]' then raise exception 'a name cannot have control characters'; end if;
  return n;
end $$;

create or replace function public.set_profile(p_name text, p_hide_phone boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  update public.profiles set display_name = public.clean_name(p_name), hide_phone = p_hide_phone
  where id = auth.uid();
end $$;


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
  if p_settings #>> '{config,format}' is distinct from p_format then
    raise exception 'the format and the settings disagree';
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
  if exists (
    select 1 from (
      select p_payload ->> 'entrant' as e where p_kind in ('setSlot', 'withdraw')
      union all select p_payload ->> 'winner' where p_kind = 'forfeit'
      union all select x #>> '{}' from jsonb_array_elements(
        case when p_kind = 'tiebreak' then p_payload -> 'entrants' else '[]'::jsonb end) x
    ) named
    where not exists (select 1 from public.entries en
      where en.tournament_id = p_tournament and en.id::text = named.e)) then
    raise exception 'that player is not in this tournament';
  end if;
  insert into public.overrides (tournament_id, kind, payload, created_by)
  values (p_tournament, p_kind, p_payload, auth.uid()) returning id into oid;
  perform public.audit(p_tournament, 'override:' || p_kind, null, p_payload);
  return oid;
end $$;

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
  if p_rack_no > 1997 then raise exception 'too many racks in one match'; end if;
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
  if p_rack_no > 1997 then raise exception 'too many racks in one match'; end if;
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
    if (select count(*) from public.rack_events
        where tournament_id = p_tournament and match_key = p_match_key and voided_at is null) > 1997 then
      raise exception 'too many racks in one match';
    end if;
  end if;
  update public.match_reports set confirmed_by = me, confirmed_at = now()
  where tournament_id = p_tournament and match_key = p_match_key;
  if is_dir then
    perform public.audit(p_tournament, 'director_confirm', null, jsonb_build_object('match', p_match_key));
  end if;
end $$;

create or replace function public.report_series(
  p_tournament uuid, p_match_key text, p_entry_a uuid, p_entry_b uuid, p_racks jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  m public.match_reports;
  old public.rack_events;
  r jsonb;
  n integer := 0;
  added integer := 0;
  rid uuid;
  rno integer;
  win uuid;
begin
  if me is null then raise exception 'sign in first'; end if;
  if p_racks is null or jsonb_typeof(p_racks) <> 'array' then raise exception 'the racks are not in the right shape'; end if;
  if jsonb_array_length(p_racks) = 0 then raise exception 'there are no racks to send'; end if;
  if jsonb_array_length(p_racks) > 199 then raise exception 'too many racks'; end if;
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
  for r in select * from jsonb_array_elements(p_racks) loop
    n := n + 1;
    begin
      rid := (r ->> 'id')::uuid;
      rno := (r ->> 'rack')::integer;
      win := (r ->> 'winner')::uuid;
    exception when others then
      raise exception 'the racks are not in the right shape';
    end;
    if rid is null or rno is null or win is null or rno <> n then
      raise exception 'racks go in order';
    end if;
    if rno > 1997 then raise exception 'too many racks in one match'; end if;
    if win not in (m.entry_a, m.entry_b) then raise exception 'the winner is not in this match'; end if;
    select * into old from public.rack_events where id = rid;
    if old.id is not null then
      if old.tournament_id <> p_tournament or old.match_key <> p_match_key then
        raise exception 'that rack id is already used';
      end if;
      if old.voided_at is not null then raise exception 'that rack was taken back'; end if;
      if old.rack_no <> rno or old.winner_entry <> win then raise exception 'this match already has different racks'; end if;
    else
      if exists (select 1 from public.rack_events
          where tournament_id = p_tournament and match_key = p_match_key and rack_no = rno and voided_at is null) then
        raise exception 'this match already has different racks';
      end if;
      if rno <> coalesce((select max(rack_no) from public.rack_events
          where tournament_id = p_tournament and match_key = p_match_key and voided_at is null), 0) + 1 then
        raise exception 'racks go in order';
      end if;
      insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
      values (rid, p_tournament, p_match_key, rno, win);
      added := added + 1;
    end if;
  end loop;
  return added;
end $$;

-- Only the functions above call it.
revoke execute on function public.clean_name(text) from public, anon, authenticated;
