-- Guest sign-in (ADR 0009): while the owner has guests switched on, anyone who passes the Turnstile
-- check gets an anonymous session and may claim a profile with a name they type. Until phone login
-- exists this is the open door; it is off by default.

insert into public.app_settings values ('guest_signin', false);

create function public.guest_signin_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = 'guest_signin'), false)
$$;

create function public.set_guest_signin(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'only the owner can change this'; end if;
  update public.app_settings set value = coalesce(p_on, false) where key = 'guest_signin';
  perform public.audit(null, 'set_guest_signin', null, jsonb_build_object('on', coalesce(p_on, false)));
end $$;

-- An anonymous caller with no profile gets one with the typed name. At most 100 guest accounts.
create function public.claim_guest(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n text := btrim(coalesce(p_name, ''));
begin
  if me is null or not public.is_anonymous() then raise exception 'sign in as a guest first'; end if;
  if not public.guest_signin_enabled() then raise exception 'guests are switched off'; end if;
  if exists (select 1 from public.profiles where id = me) then raise exception 'already signed in as someone'; end if;
  if char_length(n) < 1 or char_length(n) > 40 then raise exception 'a name must be 1 to 40 characters'; end if;
  if (select count(*) from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous) >= 100 then
    raise exception 'too many guests';
  end if;
  insert into public.profiles (id, display_name) values (me, n);
  perform public.audit(null, 'claim_guest', null, null);
end $$;

revoke execute on function
  public.guest_signin_enabled(), public.set_guest_signin(boolean), public.claim_guest(text)
  from public, anon, authenticated;
grant execute on function public.set_guest_signin(boolean), public.claim_guest(text) to authenticated;
grant execute on function public.guest_signin_enabled() to anon, authenticated;
