-- Playing the matches (ADR 0010): racks go in order, and a director can fix or finish things.
-- The database still checks raw facts only (who, which state); race-to and the bracket come from
-- pool-match and bracket-engine in the app (ADR 0005, 0006).

-- report_rack as before, plus: rack numbers go in order (so a match's racks never have gaps), and a
-- retry of a rack already stored changes nothing.
create or replace function public.report_rack(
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
  if exists (select 1 from public.rack_events where id = p_rack) then return; end if;
  if p_rack_no <> coalesce((select max(rack_no) from public.rack_events
      where tournament_id = p_tournament and match_key = p_match_key and voided_at is null), 0) + 1 then
    raise exception 'racks go in order';
  end if;
  insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
  values (p_rack, p_tournament, p_match_key, p_rack_no, p_winner);
end $$;

-- A director enters a rack for any unconfirmed match (the phone died, or the players are not on the app).
-- With no report yet the director becomes the reporter; the players then only confirm or dispute.
create function public.director_set_rack(
  p_tournament uuid, p_match_key text, p_entry_a uuid, p_entry_b uuid,
  p_rack uuid, p_rack_no integer, p_winner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.match_reports;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  insert into public.match_reports (tournament_id, match_key, entry_a, entry_b, reporter)
  values (p_tournament, p_match_key, p_entry_a, p_entry_b, auth.uid())
  on conflict (tournament_id, match_key) do nothing;
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.confirmed_at is not null then raise exception 'reopen the match first'; end if;
  if p_winner not in (m.entry_a, m.entry_b) then raise exception 'the winner is not in this match'; end if;
  if exists (select 1 from public.rack_events where id = p_rack) then return; end if;
  if p_rack_no <> coalesce((select max(rack_no) from public.rack_events
      where tournament_id = p_tournament and match_key = p_match_key and voided_at is null), 0) + 1 then
    raise exception 'racks go in order';
  end if;
  insert into public.rack_events (id, tournament_id, match_key, rack_no, winner_entry)
  values (p_rack, p_tournament, p_match_key, p_rack_no, p_winner);
  perform public.audit(p_tournament, 'director_set_rack', null,
    jsonb_build_object('match', p_match_key, 'rack', p_rack_no, 'winner', p_winner));
end $$;

create function public.director_void_rack(p_rack uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rack_events;
  m public.match_reports;
begin
  select * into r from public.rack_events where id = p_rack;
  if r.id is null then raise exception 'no such rack'; end if;
  if not public.is_director(r.tournament_id) then raise exception 'directors only'; end if;
  select * into m from public.match_reports
  where tournament_id = r.tournament_id and match_key = r.match_key;
  if m.confirmed_at is not null then raise exception 'reopen the match first'; end if;
  update public.rack_events set voided_at = coalesce(voided_at, now()) where id = p_rack;
  perform public.audit(r.tournament_id, 'director_void_rack', null,
    jsonb_build_object('match', r.match_key, 'rack', r.rack_no));
end $$;

-- Takes a confirmed match back to unconfirmed. The app shows the bracket diff before calling this.
create function public.reopen_match(p_tournament uuid, p_match_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.match_reports;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  select * into m from public.match_reports
  where tournament_id = p_tournament and match_key = p_match_key;
  if m.match_key is null then raise exception 'nothing reported for this match yet'; end if;
  update public.match_reports
  set confirmed_by = null, confirmed_at = null, disputed_by = null, disputed_at = null
  where tournament_id = p_tournament and match_key = p_match_key;
  perform public.audit(p_tournament, 'reopen_match',
    jsonb_build_object('match', p_match_key, 'was_confirmed', m.confirmed_at is not null,
                       'was_disputed', m.disputed_at is not null),
    null);
end $$;

create function public.finish_tournament(p_tournament uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if (select status from public.tournaments where id = p_tournament) is distinct from 'running' then
    raise exception 'only a running tournament can be finished';
  end if;
  update public.tournaments set status = 'finished' where id = p_tournament;
  perform public.audit(p_tournament, 'finish_tournament', null, null);
end $$;

revoke execute on function
  public.director_set_rack(uuid, text, uuid, uuid, uuid, integer, uuid),
  public.director_void_rack(uuid), public.reopen_match(uuid, text), public.finish_tournament(uuid)
  from public, anon, authenticated;
grant execute on function
  public.director_set_rack(uuid, text, uuid, uuid, uuid, integer, uuid),
  public.director_void_rack(uuid), public.reopen_match(uuid, text), public.finish_tournament(uuid)
  to authenticated;
