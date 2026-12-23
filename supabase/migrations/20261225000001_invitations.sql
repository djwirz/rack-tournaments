-- Link sign-in (ADRs 0007 and 0008). No texted codes: a person gets in with a personal link.
-- Three kinds of single-use link: invite (a director's, for one person and tournament), sign-in
-- (the same person on a new phone) and owner (the first one, made from the SQL editor).
-- Tokens are bearer secrets: only a SHA-256 hash is stored, so a leaked table gives no usable link.
-- Shown once, when made. Never in the audit log or in error text. No phone numbers are stored.

create function public.new_link_token() returns text
language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$$;
create function public.hash_token(p text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p, 'utf8')), 'hex')
$$;

-- Server-side switches. Nobody reads or writes this table directly.
create table public.app_settings (key text primary key, value boolean not null);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
insert into public.app_settings values ('link_signin', false);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  invited_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  -- claimed_at is null while a link is outstanding. After a reissue claimed_by keeps the previous
  -- holder, so the next claim can take over their entry.
  claimed_by uuid references public.profiles (id),
  claimed_at timestamptz
);
-- No check constraints on purpose: a failed check prints the whole row. Functions validate first.
alter table public.invitations enable row level security;
revoke all on public.invitations from anon, authenticated;

-- kind 'signin': person_id is who it signs in. kind 'owner': name is the owner's name.
create table public.sign_in_links (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  token_hash text not null unique,
  person_id uuid references public.profiles (id) on delete cascade,
  name text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid
);
alter table public.sign_in_links enable row level security;
revoke all on public.sign_in_links from anon, authenticated;

-- A person moving to a new phone changes their account id; the audit log keeps the old id (the move
-- itself is logged with both ids), so its actor column is a plain id, not a foreign key.
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.audit_log'::regclass and contype = 'f'
    and confrelid = 'public.profiles'::regclass;
  if c is not null then execute format('alter table public.audit_log drop constraint %I', c); end if;
end $$;

create function public.is_anonymous() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

create function public.link_signin_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = 'link_signin'), false)
$$;

-- The owner's switch. Off: no link can be made or used; people already signed in are unaffected.
create function public.set_link_signin(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'only the owner can change this'; end if;
  update public.app_settings set value = coalesce(p_on, false) where key = 'link_signin';
  perform public.audit(null, 'set_link_signin', null, jsonb_build_object('on', coalesce(p_on, false)));
end $$;

-- Only a phone sign-up gets a profile on its own. Anonymous and email sign-ups get none until a link.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(new.is_anonymous, false) and coalesce(new.phone, '') <> '' then
    insert into public.profiles (id) values (new.id);
  end if;
  return new;
end $$;

-- Joining on one's own needs a profile, which only a used link or a phone sign-in gives.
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

-- Returns each new link's token once; nothing else can read it again.
create function public.add_invitations(p_tournament uuid, p_names jsonb)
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

-- Status is derived: invited (link outstanding), expired, joined (used), in_tournament (has an entry).
-- Tokens are not readable; send a new link instead.
create function public.list_invitations(p_tournament uuid)
returns table (id uuid, name text, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  return query
    select i.id, i.name,
      case when i.claimed_at is null and i.expires_at < now() then 'expired'
           when i.claimed_at is null then 'invited'
           when exists (select 1 from public.entries e
                        where e.tournament_id = i.tournament_id and e.person_id = i.claimed_by
                          and not e.withdrawn) then 'in_tournament'
           else 'joined' end
    from public.invitations i
    where i.tournament_id = p_tournament
    order by i.created_at, i.id;
end $$;

-- A new link for a lost phone or an expired one; the old link stops working and the next use takes
-- over the same entry.
create function public.reissue_invitation(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  t uuid;
  fresh text := public.new_link_token();
begin
  select tournament_id into t from public.invitations where invitations.id = p_id;
  if t is null then raise exception 'no such invitation'; end if;
  if not public.is_director(t) then raise exception 'directors only'; end if;
  if not public.link_signin_enabled() then raise exception 'links are switched off'; end if;
  update public.invitations
  set token_hash = public.hash_token(fresh), claimed_at = null, expires_at = now() + interval '14 days'
  where invitations.id = p_id;
  perform public.audit(t, 'reissue_invitation', null, null);
  return fresh;
end $$;

create function public.remove_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid;
begin
  select tournament_id into t from public.invitations where invitations.id = p_id;
  if t is null then return; end if;
  if not public.is_director(t) then raise exception 'directors only'; end if;
  delete from public.invitations where invitations.id = p_id;
  perform public.audit(t, 'remove_invitation', null, null);
end $$;

-- A link that signs a known person in on a new phone. The owner may make one for anyone; a director
-- for people in their tournaments or whom they invited; a person for themselves (30 days, to keep).
-- Making one replaces this maker's earlier unused link for that person. Returns the token once.
create function public.mint_sign_in_link(p_person uuid) returns text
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
  elsif not (public.is_owner()
      or exists (select 1 from public.entries e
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

-- Open to anyone: what the link page shows before sign-in. Nothing for a token that does not exist.
create function public.peek_link(p_token text)
returns table (kind text, tournament_id uuid, tournament_name text, name text,
               used boolean, started boolean, expired boolean, enabled boolean)
language sql stable security definer set search_path = '' as $$
  select 'invite', t.id, t.name, i.name, i.claimed_at is not null, t.status <> 'draft',
         i.claimed_at is null and i.expires_at < now(), public.link_signin_enabled()
  from public.invitations i join public.tournaments t on t.id = i.tournament_id
  where i.token_hash = public.hash_token(p_token)
  union all
  select l.kind, null::uuid, null::text, coalesce(p.display_name, l.name), l.used_at is not null,
         false, l.used_at is null and l.expires_at < now(), public.link_signin_enabled()
  from public.sign_in_links l left join public.profiles p on p.id = l.person_id
  where l.token_hash = public.hash_token(p_token)
$$;

-- Moves a person's rows from one account to another. Finds every foreign key to profiles(id) from
-- the catalog, so tables added later are covered without editing this.
create function public.move_person(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  insert into public.profiles (id, display_name, hide_phone, is_director_capable, is_owner, created_at)
  select p_to, display_name, hide_phone, is_director_capable, is_owner, created_at
  from public.profiles where id = p_from;
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass
      and array_length(c.conkey, 1) = 1
  loop
    execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_to, p_from;
  end loop;
  delete from public.profiles where id = p_from;
  -- The old phone's anonymous session is now useless; drop it. A phone login is left alone.
  delete from auth.users where id = p_from and is_anonymous;
end $$;

-- Uses a link. Returns what it was and, for an invite, the tournament. Only the link's own person or
-- tournament can result; the caller supplies nothing else.
create function public.claim_link(p_token text) returns table (kind text, tournament_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  h text := public.hash_token(p_token);
  inv public.invitations;
  lnk public.sign_in_links;
  draft boolean;
begin
  if me is null then raise exception 'sign in first'; end if;
  if not public.link_signin_enabled() then raise exception 'links are switched off'; end if;

  select * into inv from public.invitations where token_hash = h for update;
  if inv.id is not null then
    if inv.claimed_at is not null then
      if inv.claimed_by = me then return query select 'invite'::text, inv.tournament_id; return; end if;
      raise exception 'this link was already used';
    end if;
    if inv.expires_at < now() then raise exception 'this link has expired'; end if;
    insert into public.profiles (id, display_name) values (me, inv.name) on conflict (id) do nothing;
    -- After a reissue the previous holder's entry moves to this account, at any stage.
    if inv.claimed_by is not null and inv.claimed_by <> me
       and not exists (select 1 from public.entries
                       where tournament_id = inv.tournament_id and person_id = me) then
      update public.entries set person_id = me
      where tournament_id = inv.tournament_id and person_id = inv.claimed_by;
    end if;
    select status = 'draft' into draft from public.tournaments where id = inv.tournament_id;
    if draft then
      insert into public.entries (tournament_id, person_id) values (inv.tournament_id, me)
      on conflict (tournament_id, person_id) do update set withdrawn = false;
    end if;
    update public.invitations set claimed_by = me, claimed_at = now() where id = inv.id;
    perform public.audit(inv.tournament_id, 'claim_invitation', null,
      jsonb_build_object('invitation', inv.id));
    return query select 'invite'::text, inv.tournament_id;
    return;
  end if;

  select * into lnk from public.sign_in_links where token_hash = h for update;
  if lnk.id is null then raise exception 'this link is not valid'; end if;
  if lnk.used_at is not null then
    if lnk.used_by = me then return query select lnk.kind, null::uuid; return; end if;
    raise exception 'this link was already used';
  end if;
  if lnk.expires_at < now() then raise exception 'this link has expired'; end if;

  if lnk.kind = 'owner' then
    if exists (select 1 from public.profiles where is_owner) then
      raise exception 'this link is not valid';
    end if;
    if exists (select 1 from public.profiles where id = me) then
      raise exception 'this phone is already signed in as someone';
    end if;
    insert into public.profiles (id, display_name, is_director_capable, is_owner)
    values (me, lnk.name, true, true);
  elsif lnk.kind = 'signin' then
    if lnk.person_id <> me then
      if exists (select 1 from public.profiles where id = me) then
        raise exception 'this phone is already signed in as someone';
      end if;
      perform public.move_person(lnk.person_id, me);
      perform public.audit(null, 'move_person', null,
        jsonb_build_object('link', lnk.id, 'from', lnk.person_id, 'to', me));
    end if;
  else
    raise exception 'this link is not valid';
  end if;
  update public.sign_in_links set used_at = now(), used_by = me where id = lnk.id;
  return query select lnk.kind, null::uuid;
end $$;

-- Run from the dashboard SQL editor, as the database owner, once: makes the first owner link and turns
-- link sign-in on. Only while no owner exists. Prints the link on the screen of whoever ran it.
create function public.bootstrap_owner(p_name text, p_site text default 'https://rack-tournaments.pages.dev')
returns text
language plpgsql security definer set search_path = '' as $$
declare
  fresh text := public.new_link_token();
  n text := btrim(coalesce(p_name, ''));
begin
  if exists (select 1 from public.profiles where is_owner) then
    raise exception 'an owner already exists';
  end if;
  if char_length(n) < 1 or char_length(n) > 40 then
    raise exception 'a name must be 1 to 40 characters';
  end if;
  delete from public.sign_in_links where kind = 'owner' and used_at is null;
  insert into public.sign_in_links (kind, token_hash, name, expires_at)
  values ('owner', public.hash_token(fresh), n, now() + interval '24 hours');
  update public.app_settings set value = true where key = 'link_signin';
  return rtrim(p_site, '/') || '/#/i/' || fresh;
end $$;

-- Invitations go when their tournament finishes (cascade covers deletion).
create function public.delete_invitations_on_finish() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.invitations where tournament_id = new.id;
  return new;
end $$;
create trigger tournament_finished_deletes_invitations
  after update of status on public.tournaments
  for each row when (new.status = 'finished' and old.status is distinct from 'finished')
  execute function public.delete_invitations_on_finish();

revoke execute on function
  public.new_link_token(), public.hash_token(text), public.is_anonymous(),
  public.link_signin_enabled(), public.set_link_signin(boolean),
  public.add_invitations(uuid, jsonb), public.list_invitations(uuid),
  public.reissue_invitation(uuid), public.remove_invitation(uuid),
  public.mint_sign_in_link(uuid), public.peek_link(text), public.move_person(uuid, uuid),
  public.claim_link(text), public.bootstrap_owner(text, text), public.delete_invitations_on_finish()
  from public, anon, authenticated;
grant execute on function
  public.set_link_signin(boolean), public.add_invitations(uuid, jsonb),
  public.list_invitations(uuid), public.reissue_invitation(uuid), public.remove_invitation(uuid),
  public.mint_sign_in_link(uuid), public.claim_link(text)
  to authenticated;
grant execute on function public.peek_link(text), public.link_signin_enabled() to anon, authenticated;
