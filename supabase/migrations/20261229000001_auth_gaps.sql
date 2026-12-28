-- Three auth gaps (ADR 0013): owner recovery from the SQL editor, clean-up of abandoned guest
-- accounts, and a per-tournament guest switch. Never in the audit log or in error text: tokens, names,
-- phone numbers. Ids and flags only.

-- 1. Owner recovery. Run from the dashboard SQL editor (the database owner role); nobody else can
-- call it. Makes a single-use link, valid one hour, that signs the existing owner in on a new phone
-- (claim_link moves the owner's profile and rows to that phone's account). Turns link sign-in on,
-- because the link is useless while it is off. The link is shown once, on the caller's screen.
create function public.recover_owner(p_site text default 'https://rack-tournaments.pages.dev')
returns text
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  fresh text := public.new_link_token();
  lid uuid;
begin
  select id into owner_id from public.profiles where is_owner limit 1;
  if owner_id is null then raise exception 'there is no owner yet; run bootstrap_owner'; end if;
  -- Only one recovery link at a time: an earlier unused one stops working.
  delete from public.sign_in_links
  where kind = 'signin' and person_id = owner_id and created_by is null and used_at is null;
  insert into public.sign_in_links (kind, token_hash, person_id, created_by, expires_at)
  values ('signin', public.hash_token(fresh), owner_id, null, now() + interval '1 hour')
  returning id into lid;
  update public.app_settings set value = true where key = 'link_signin';
  perform public.audit(null, 'recover_owner', null, jsonb_build_object('link', lid));
  return rtrim(p_site, '/') || '/#/i/' || fresh;
end $$;

-- 2. Abandoned guests: anonymous, with a profile, nothing recorded since N days, and no row anywhere
-- that would block deleting them (found from the catalog's foreign keys that restrict, so tables
-- added later are covered). Nobody in a tournament, invited, or with a report is ever listed.
create function public.abandoned_guest_ids(p_days integer, p_limit integer) returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  q text := 'select null::uuid as x';
begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass
      and array_length(c.conkey, 1) = 1 and c.confdeltype in ('a', 'r')
  loop
    q := q || format(' union all select %I from %s', r.col, r.tbl);
  end loop;
  return query execute format(
    'select p.id from public.profiles p join auth.users u on u.id = p.id
     where u.is_anonymous and not p.is_owner
       and greatest(p.created_at, coalesce(u.last_sign_in_at, p.created_at))
           < now() - make_interval(days => $1)
       and p.id not in (select x from (%s) s where x is not null)
     order by p.created_at, p.id limit $2', q)
  using p_days, p_limit;
end $$;

create function public.list_abandoned_guests(p_days integer default 30)
returns table (total integer, ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'only the owner can do this'; end if;
  if p_days is null or p_days < 7 then raise exception 'days must be at least 7'; end if;
  return query
    select (select count(*)::integer from public.abandoned_guest_ids(p_days, 100000)),
           coalesce((select array_agg(i) from public.abandoned_guest_ids(p_days, 100) i), '{}');
end $$;

-- Removes them (the profile goes with the account). At most 100 per call; returns how many.
create function public.remove_abandoned_guests(p_days integer default 30) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  gone uuid[];
begin
  if not public.is_owner() then raise exception 'only the owner can do this'; end if;
  if p_days is null or p_days < 7 then raise exception 'days must be at least 7'; end if;
  select coalesce(array_agg(i), '{}') into gone from public.abandoned_guest_ids(p_days, 100) i;
  delete from auth.users where id = any (gone) and is_anonymous;
  perform public.audit(null, 'remove_abandoned_guests',
    null, jsonb_build_object('days', p_days, 'count', cardinality(gone), 'ids', to_jsonb(gone)));
  return cardinality(gone);
end $$;

-- 3. Per-tournament guest switch. A guest needs both: the owner's master switch (guest_signin) and
-- the tournament's own. Off by default.
alter table public.tournaments add column guests_allowed boolean not null default false;

create function public.set_guests_allowed(p_tournament uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  was boolean;
begin
  select guests_allowed into was from public.tournaments where id = p_tournament;
  if was is null then raise exception 'no such tournament'; end if;
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  update public.tournaments set guests_allowed = coalesce(p_on, false) where id = p_tournament;
  perform public.audit(p_tournament, 'set_guests_allowed',
    jsonb_build_object('on', was), jsonb_build_object('on', coalesce(p_on, false)));
end $$;

-- What the sign-in page asks (open to anyone): the owner's switch is on and some tournament that has
-- not started takes guests.
create function public.guest_signin_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.guest_signin_enabled()
    and exists (select 1 from public.tournaments where status = 'draft' and guests_allowed)
$$;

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
  if (select count(*) from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous) >= 100 then
    raise exception 'too many guests';
  end if;
  insert into public.profiles (id, display_name) values (me, n);
  perform public.audit(null, 'claim_guest', null, null);
end $$;

-- As in ADR 0012, plus: an anonymous account (a guest or a link player) joining on its own needs the
-- master switch on and the tournament to take guests. Directors and phone users are not held to it.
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
    if public.is_anonymous() and not (
         public.guest_signin_enabled()
         and coalesce((select guests_allowed from public.tournaments where id = p_tournament), false)) then
      raise exception 'guests cannot join this tournament';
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

revoke execute on function
  public.recover_owner(text), public.abandoned_guest_ids(integer, integer),
  public.list_abandoned_guests(integer), public.remove_abandoned_guests(integer),
  public.set_guests_allowed(uuid, boolean), public.guest_signin_open()
  from public, anon, authenticated;
grant execute on function
  public.list_abandoned_guests(integer), public.remove_abandoned_guests(integer),
  public.set_guests_allowed(uuid, boolean) to authenticated;
grant execute on function public.guest_signin_open() to anon, authenticated;
