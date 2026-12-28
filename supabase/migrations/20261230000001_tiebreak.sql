-- Round robin (ADR 0014): a director records how a tie was settled. The database checks only who may
-- and the shape (a versioned list of distinct entry ids and how it was settled); which entries are
-- level is bracket-engine's to say, and the app applies the tiebreak only to a tie it reports.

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
