-- Personal invite links (ADR 0007). A director makes one link per person, with their name; the friend
-- opens it, gets an anonymous session and claims the link, which creates their profile and entry.
-- The token is a bearer secret: director-only to read, never in the audit log or in error text.
-- No phone numbers are stored.

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  name text not null,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  invited_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  -- claimed_at is null while a link is outstanding. After a reissue claimed_by keeps the previous
  -- holder, so the next claim can take over their entry.
  claimed_by uuid references public.profiles (id),
  claimed_at timestamptz
);
-- No check constraints on purpose: a failed check prints the whole row, token and name included.
-- The functions below validate first.

alter table public.invitations enable row level security;
revoke all on public.invitations from anon, authenticated;

create function public.is_anonymous() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
$$;

-- An anonymous sign-in has no profile until it claims an invitation, so it can do nothing alone.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(new.is_anonymous, false) then
    insert into public.profiles (id) values (new.id);
  end if;
  return new;
end $$;

-- Joining on one's own needs a phone login; an anonymous person gets in only through an invitation.
create or replace function public.add_entry(p_tournament uuid, p_person uuid, p_seed integer default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  eid uuid;
  is_dir boolean := public.is_director(p_tournament);
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not is_dir then
    if public.is_anonymous() then
      raise exception 'join with your invite link, or sign in with your phone';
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

create function public.add_invitations(p_tournament uuid, p_names jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n text;
  added integer := 0;
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  if jsonb_typeof(p_names) is distinct from 'array' then raise exception 'invitations must be a list'; end if;
  -- A raise anywhere below undoes every insert of this call.
  for n in select btrim(value #>> '{}') from jsonb_array_elements(p_names)
  loop
    if n is null or char_length(n) < 1 or char_length(n) > 40 then
      raise exception 'a name must be 1 to 40 characters';
    end if;
    insert into public.invitations (tournament_id, name, invited_by) values (p_tournament, n, me);
    added := added + 1;
  end loop;
  if (select count(*) from public.invitations where tournament_id = p_tournament) > 60 then
    raise exception 'a tournament can have at most 60 invitations';
  end if;
  if (select count(*) from public.invitations
      where invited_by = me and created_at > now() - interval '1 day') > 200 then
    raise exception 'too many invitations today';
  end if;
  perform public.audit(p_tournament, 'add_invitations', null, jsonb_build_object('count', added));
  return added;
end $$;

-- Status is derived: invited (link outstanding), joined (claimed), in_tournament (has an entry).
create function public.list_invitations(p_tournament uuid)
returns table (id uuid, name text, token text, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_director(p_tournament) then raise exception 'directors only'; end if;
  return query
    select i.id, i.name, i.token,
      case when i.claimed_at is null then 'invited'
           when exists (select 1 from public.entries e
                        where e.tournament_id = i.tournament_id and e.person_id = i.claimed_by
                          and not e.withdrawn) then 'in_tournament'
           else 'joined' end
    from public.invitations i
    where i.tournament_id = p_tournament
    order by i.created_at, i.id;
end $$;

-- A new token for a lost phone or cleared browser; the next claim takes over the same entry.
create function public.reissue_invitation(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  t uuid;
  fresh text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  select tournament_id into t from public.invitations where invitations.id = p_id;
  if t is null then raise exception 'no such invitation'; end if;
  if not public.is_director(t) then raise exception 'directors only'; end if;
  update public.invitations set token = fresh, claimed_at = null where invitations.id = p_id;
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

-- Open to anyone: what the link page shows before sign-in. Nothing for a token that does not exist.
create function public.peek_invitation(p_token text)
returns table (tournament_id uuid, tournament_name text, invitee text, claimed boolean, started boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, i.name, i.claimed_at is not null, t.status <> 'draft'
  from public.invitations i join public.tournaments t on t.id = i.tournament_id
  where i.token = p_token
$$;

-- Binds the caller (anonymous or phone) to the invitation. Returns the tournament id.
create function public.claim_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  inv public.invitations;
  draft boolean;
begin
  if me is null then raise exception 'sign in first'; end if;
  select * into inv from public.invitations where token = p_token for update;
  if inv.id is null then raise exception 'this link is not valid'; end if;
  if inv.claimed_at is not null then
    if inv.claimed_by = me then return inv.tournament_id; end if;
    raise exception 'this link was already used';
  end if;
  insert into public.profiles (id, display_name) values (me, inv.name) on conflict (id) do nothing;
  -- After a reissue the previous holder's entry moves to this account, at any stage of the tournament.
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
  perform public.audit(inv.tournament_id, 'claim_invitation', null, jsonb_build_object('invitation', inv.id));
  return inv.tournament_id;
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
  public.is_anonymous(), public.add_invitations(uuid, jsonb), public.list_invitations(uuid),
  public.reissue_invitation(uuid), public.remove_invitation(uuid), public.peek_invitation(text),
  public.claim_invitation(text), public.delete_invitations_on_finish()
  from public, anon, authenticated;
grant execute on function
  public.add_invitations(uuid, jsonb), public.list_invitations(uuid),
  public.reissue_invitation(uuid), public.remove_invitation(uuid), public.claim_invitation(text)
  to authenticated;
grant execute on function public.peek_invitation(text) to anon, authenticated;
