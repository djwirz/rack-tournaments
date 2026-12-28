-- Slice 6: the buy-in ledger (ADR 0016). Raw facts only: an optional amount on the tournament and one
-- mark per entry saying paid or not. The app records; it never holds or moves money, and nothing here
-- knows about payment providers. Totals are derived in the app.

alter table public.tournaments
  add column buy_in_cents integer check (buy_in_cents between 1 and 1000000);

-- No row means owed. A row says who last marked it and when; the audit log keeps the history.
create table public.buy_in_marks (
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  entry_id uuid not null,
  paid boolean not null,
  marked_by uuid not null references public.profiles (id),
  marked_at timestamptz not null default now(),
  primary key (tournament_id, entry_id),
  foreign key (tournament_id, entry_id) references public.entries (tournament_id, id) on delete cascade
);
alter table public.buy_in_marks enable row level security;
revoke all on public.buy_in_marks from anon, authenticated;
grant select on public.buy_in_marks to authenticated;
-- Directors read the whole ledger; a player reads only their own entry's mark (Dan, 2026-12-28).
create policy directors_and_own_read on public.buy_in_marks for select using (
  public.is_director(tournament_id)
  or exists (select 1 from public.entries e
    where e.tournament_id = buy_in_marks.tournament_id and e.id = buy_in_marks.entry_id
      and e.person_id = auth.uid()));

-- The audit log stays open to everyone except the ledger's own rows, which are for directors.
drop policy read_all on public.audit_log;
create policy read_open on public.audit_log for select
  using (action <> 'buy_in_mark' or public.is_director(tournament_id));

-- A tournament may carry a buy-in from the start (p_buy_in_cents null means none). One function,
-- so the old three-argument form goes.
drop function public.create_tournament(text, text, jsonb);
create function public.create_tournament(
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

-- A director marks an entry paid or unpaid. Allowed in any status (the director is never blocked);
-- saying what is already true changes and logs nothing. The log holds ids and the answer only.
create function public.mark_buy_in(p_tournament uuid, p_entry uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  was boolean;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if p_paid is null then raise exception 'say paid or unpaid'; end if;
  if (select buy_in_cents from public.tournaments where id = p_tournament) is null then
    raise exception 'this tournament has no buy-in';
  end if;
  if not exists (select 1 from public.entries where tournament_id = p_tournament and id = p_entry) then
    raise exception 'that player is not in this tournament';
  end if;
  select paid into was from public.buy_in_marks
    where tournament_id = p_tournament and entry_id = p_entry;
  if coalesce(was, false) = p_paid then return; end if;
  insert into public.buy_in_marks (tournament_id, entry_id, paid, marked_by, marked_at)
  values (p_tournament, p_entry, p_paid, auth.uid(), now())
  on conflict (tournament_id, entry_id)
  do update set paid = excluded.paid, marked_by = excluded.marked_by, marked_at = excluded.marked_at;
  perform public.audit(p_tournament, 'buy_in_mark',
    jsonb_build_object('entry', p_entry, 'paid', coalesce(was, false)),
    jsonb_build_object('entry', p_entry, 'paid', p_paid));
end $$;

-- A director may correct the amount while the tournament is still a draft (Dan, 2026-12-28). The
-- ledger must exist already; this never adds or removes a buy-in. Saying the same amount changes and
-- logs nothing. The amount is not personal, so this row of the log is as open as the amount itself.
create function public.set_buy_in(p_tournament uuid, p_cents integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  was integer;
  st text;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  select buy_in_cents, status into was, st from public.tournaments where id = p_tournament;
  if was is null then raise exception 'this tournament has no buy-in'; end if;
  if p_cents is null or p_cents not between 1 and 1000000 then
    raise exception 'the buy-in must be more than nothing and at most 10000 dollars';
  end if;
  if st <> 'draft' then raise exception 'the buy-in can only change before the tournament starts'; end if;
  if was = p_cents then return; end if;
  update public.tournaments set buy_in_cents = p_cents where id = p_tournament;
  perform public.audit(p_tournament, 'set_buy_in',
    jsonb_build_object('buyInCents', was), jsonb_build_object('buyInCents', p_cents));
end $$;

revoke execute on function
  public.set_buy_in(uuid, integer), public.create_tournament(text, text, jsonb, integer),
  public.mark_buy_in(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.set_buy_in(uuid, integer), public.create_tournament(text, text, jsonb, integer),
  public.mark_buy_in(uuid, uuid, boolean)
  to authenticated;
-- The audit log's read policy calls it for signed-out viewers too, where it answers false.
grant execute on function public.is_director(uuid) to anon;
