-- Slice 3a: a tournament must say how long a match is, and a director starts it.
-- Seeds are raw facts: earned seeds first, the rest in random order, written once at Start so every
-- device derives the same bracket (bracket-engine takes the entries in seed order and never shuffles).

-- Race length has no default (spec section 6a): reject a tournament that does not choose one.
create or replace function public.create_tournament(p_name text, p_format text, p_settings jsonb)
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
  if jsonb_typeof(p_settings #> '{config,raceTo}') is distinct from 'number'
     or (p_settings #>> '{config,raceTo}')::numeric < 1 then
    raise exception 'choose how many games a match is played to';
  end if;
  insert into public.tournaments (name, created_by, format, settings)
  values (p_name, me, p_format, p_settings) returning id into tid;
  insert into public.tournament_directors (tournament_id, person_id) values (tid, me);
  perform public.audit(tid, 'create_tournament', null,
    jsonb_build_object('name', p_name, 'format', p_format));
  return tid;
end $$;

create function public.start_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  ordered uuid[];
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if (select status from public.tournaments where id = p_tournament for update) <> 'draft' then
    raise exception 'the tournament has already started';
  end if;
  select array_agg(id order by (seed is null), seed, random()) into ordered
  from public.entries where tournament_id = p_tournament and not withdrawn;
  if coalesce(array_length(ordered, 1), 0) < 2 then
    raise exception 'a tournament needs at least two players';
  end if;
  update public.entries e set seed = s.n
  from unnest(ordered) with ordinality as s(id, n)
  where e.id = s.id;
  update public.tournaments set status = 'running' where id = p_tournament;
  perform public.audit(p_tournament, 'start_tournament', null,
    jsonb_build_object('seed_order', to_jsonb(ordered)));
end $$;

revoke execute on function public.start_tournament(uuid) from public, anon, authenticated;
grant execute on function public.start_tournament(uuid) to authenticated;
