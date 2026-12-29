-- Play now (ADR 0019): a finished or part-played series sent in one call, from the clock's saved match.
-- Same rules as report_rack (signed in, a player in the match, running, one reporter, not closed), all or
-- nothing, and safe to send twice: a rack already stored with the same match, number and winner is skipped.
-- The database still knows no race-to; pool-match and bracket-engine decide that in the app (ADR 0005).
create function public.report_series(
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

revoke execute on function public.report_series(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.report_series(uuid, text, uuid, uuid, jsonb) to authenticated;
