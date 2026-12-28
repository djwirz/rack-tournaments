-- Director tools (ADR 0012): known override kinds with a checked shape, replacing a player without
-- changing the bracket, and no new entries once the tournament is running. The database still checks
-- raw facts only (who, which type); what an override does to the bracket is bracket-engine's job.

create or replace function public.director_override(p_tournament uuid, p_kind text, p_payload jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  oid uuid;
  has_match boolean := jsonb_typeof(p_payload -> 'match') = 'string';
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if p_kind not in ('setSlot', 'withdraw', 'setLength', 'setDeadline', 'forfeit') then
    raise exception 'unknown kind of change';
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
    end), false) then
    raise exception 'that change is not in the right shape';
  end if;
  insert into public.overrides (tournament_id, kind, payload, created_by)
  values (p_tournament, p_kind, p_payload, auth.uid()) returning id into oid;
  perform public.audit(p_tournament, 'override:' || p_kind, null, p_payload);
  return oid;
end $$;

-- A person leaves and another takes the same place: same entry, seed and reports; a new person.
create function public.replace_player(p_tournament uuid, p_entry uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  old_person uuid;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  select person_id into old_person from public.entries
  where id = p_entry and tournament_id = p_tournament;
  if old_person is null then raise exception 'no such player in this tournament'; end if;
  if exists (select 1 from public.entries where tournament_id = p_tournament and person_id = p_person) then
    raise exception 'that person is already in this tournament';
  end if;
  update public.entries set person_id = p_person where id = p_entry;
  perform public.audit(p_tournament, 'replace_player',
    jsonb_build_object('entry', p_entry, 'person', old_person),
    jsonb_build_object('entry', p_entry, 'person', p_person));
end $$;

-- Once started, the bracket is derived from the entries, so a new entry would change it: use replace_player.
create or replace function public.add_entry(p_tournament uuid, p_person uuid, p_seed integer default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  eid uuid;
  is_dir boolean := public.is_director(p_tournament);
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not is_dir then
    if not exists (select 1 from public.profiles where id = auth.uid()) then
      raise exception 'join with your invite link first';
    end if;
    if p_person <> auth.uid() or p_seed is not null then
      raise exception 'you can only add yourself';
    end if;
  end if;
  if (select status from public.tournaments where id = p_tournament) <> 'draft' then
    raise exception 'the tournament has started; ask a director';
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

revoke execute on function public.replace_player(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.replace_player(uuid, uuid, uuid) to authenticated;
