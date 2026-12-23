-- Every write goes through one of these functions. They check raw facts (who, which state), never
-- race-to or bracket rules (ADR 0006). Director functions write the audit row in the same
-- transaction. Execute is revoked from everyone and granted to signed-in people only.

create function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_owner from public.profiles where id = auth.uid()), false)
$$;

create function public.is_director(p_tournament uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_owner() or exists (
    select 1 from public.tournament_directors
    where tournament_id = p_tournament and person_id = auth.uid())
$$;

create function public.audit(p_tournament uuid, p_action text, p_old jsonb, p_new jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor, tournament_id, action, old, new)
  values (auth.uid(), p_tournament, p_action, p_old, p_new)
$$;

-- The one way to read a phone number (ADR 0004).
create function public.visible_phone(p_person uuid, p_tournament uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  allowed boolean;
begin
  if me is null then return null; end if;
  allowed := me = p_person
    or public.is_director(p_tournament)
    or (
      exists (select 1 from public.entries where tournament_id = p_tournament and person_id = me)
      and exists (select 1 from public.entries where tournament_id = p_tournament and person_id = p_person)
      and not (select hide_phone from public.profiles where id = p_person)
    );
  if not allowed then return null; end if;
  return (select phone from auth.users where id = p_person);
end $$;

create function public.set_profile(p_name text, p_hide_phone boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  update public.profiles set display_name = p_name, hide_phone = p_hide_phone where id = auth.uid();
end $$;

create function public.grant_director(p_person uuid, p_granted boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare was boolean;
begin
  if not public.is_owner() then raise exception 'only the owner grants director'; end if;
  select is_director_capable into was from public.profiles where id = p_person;
  if was is null then raise exception 'no such person'; end if;
  update public.profiles set is_director_capable = p_granted where id = p_person;
  perform public.audit(null, 'grant_director',
    jsonb_build_object('person', p_person, 'capable', was),
    jsonb_build_object('person', p_person, 'capable', p_granted));
end $$;

create function public.create_tournament(p_name text, p_format text, p_settings jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  tid uuid;
begin
  if not (public.is_owner() or exists (
      select 1 from public.profiles where id = me and is_director_capable)) then
    raise exception 'only a director-capable person creates a tournament';
  end if;
  insert into public.tournaments (name, created_by, format, settings)
  values (p_name, me, p_format, p_settings) returning id into tid;
  insert into public.tournament_directors (tournament_id, person_id) values (tid, me);
  perform public.audit(tid, 'create_tournament', null,
    jsonb_build_object('name', p_name, 'format', p_format));
  return tid;
end $$;

create function public.add_co_director(p_tournament uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if not (public.is_owner() or exists (
      select 1 from public.profiles where id = p_person and is_director_capable)) then
    raise exception 'a co-director must be director-capable';
  end if;
  insert into public.tournament_directors (tournament_id, person_id)
  values (p_tournament, p_person) on conflict do nothing;
  perform public.audit(p_tournament, 'add_co_director', null, jsonb_build_object('person', p_person));
end $$;

-- A person joins while the tournament is a draft; a director adds anyone at any time.
create function public.add_entry(p_tournament uuid, p_person uuid, p_seed integer default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  eid uuid;
  is_dir boolean := public.is_director(p_tournament);
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not is_dir then
    if p_person <> auth.uid() or p_seed is not null then
      raise exception 'you can only add yourself';
    end if;
    if (select status from public.tournaments where id = p_tournament) <> 'draft' then
      raise exception 'the tournament has started; ask a director';
    end if;
  end if;
  insert into public.entries (tournament_id, person_id, seed)
  values (p_tournament, p_person, p_seed)
  on conflict (tournament_id, person_id) do update set withdrawn = false
  returning id into eid;
  if is_dir then
    perform public.audit(p_tournament, 'add_entry', null,
      jsonb_build_object('person', p_person, 'seed', p_seed));
  end if;
  return eid;
end $$;

-- Reporting. The first player to report a match gets dibs; only they send racks.
-- p_entry_a and p_entry_b are the client's claim of who plays; the database checks that they are
-- entries of this tournament and that the caller is one of them.
create function public.report_rack(
  p_rack uuid, p_tournament uuid, p_match_key text, p_entry_a uuid, p_entry_b uuid,
  p_rack_no integer, p_winner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  m public.match_reports;
begin
  if me is null then raise exception 'sign in first'; end if;
  if not exists (
    select 1 from public.entries
    where tournament_id = p_tournament and person_id = me and id in (p_entry_a, p_entry_b)) then
    raise exception 'you are not a player in this match';
  end if;
  insert into public.match_reports (tournament_id, match_key, entry_a, entry_b, reporter)
  values (p_tournament, p_match_key, p_entry_a, p_entry_b, me)
  on conflict (tournament_id, match_key) do nothing;
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.reporter <> me then raise exception 'another player is reporting this match'; end if;
  if m.confirmed_at is not null then raise exception 'this match is closed'; end if;
  if p_winner not in (m.entry_a, m.entry_b) then raise exception 'the winner is not in this match'; end if;
  insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
  values (p_rack, p_tournament, p_match_key, p_rack_no, p_winner)
  on conflict (id) do nothing;
end $$;

create function public.void_rack(p_rack uuid) returns void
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
  update public.rack_events set voided_at = coalesce(voided_at, now()) where id = p_rack;
end $$;

-- The other player confirms; a director may confirm too. Unconfirmed means not closed.
create function public.confirm_match(p_tournament uuid, p_match_key text) returns void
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
  end if;
  update public.match_reports set confirmed_by = me, confirmed_at = now()
  where tournament_id = p_tournament and match_key = p_match_key;
  if is_dir then
    perform public.audit(p_tournament, 'director_confirm', null, jsonb_build_object('match', p_match_key));
  end if;
end $$;

-- A player disagrees before confirmation; it shows in the director's "Needs you".
create function public.dispute_match(p_tournament uuid, p_match_key text) returns void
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
  update public.match_reports set disputed_by = auth.uid(), disputed_at = now()
  where tournament_id = p_tournament and match_key = p_match_key;
end $$;

-- Director edits: any time, never blocked by match state. The diff is shown in the app before this
-- is called; the old and new are in the audit row.
create function public.director_override(p_tournament uuid, p_kind text, p_payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare oid uuid;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  insert into public.overrides (tournament_id, kind, payload, created_by)
  values (p_tournament, p_kind, p_payload, auth.uid()) returning id into oid;
  perform public.audit(p_tournament, 'override:' || p_kind, null, p_payload);
  return oid;
end $$;

create function public.revert_override(p_override uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.overrides;
begin
  select * into o from public.overrides where id = p_override;
  if o.id is null then raise exception 'no such override'; end if;
  if not public.is_director(o.tournament_id) then raise exception 'directors only'; end if;
  update public.overrides set reverted_at = now(), reverted_by = auth.uid()
  where id = p_override and reverted_at is null;
  perform public.audit(o.tournament_id, 'revert_override', o.payload, null);
end $$;

-- For the keep-alive (a request that touches the database).
create function public.ping() returns timestamptz
language sql stable as $$ select now() $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.is_owner(), public.is_director(uuid), public.visible_phone(uuid, uuid),
  public.set_profile(text, boolean), public.grant_director(uuid, boolean),
  public.create_tournament(text, text, jsonb), public.add_co_director(uuid, uuid),
  public.add_entry(uuid, uuid, integer),
  public.report_rack(uuid, uuid, text, uuid, uuid, integer, uuid), public.void_rack(uuid),
  public.confirm_match(uuid, text), public.dispute_match(uuid, text),
  public.director_override(uuid, text, jsonb), public.revert_override(uuid)
  to authenticated;
grant execute on function public.ping() to anon, authenticated;
