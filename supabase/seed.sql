-- A fake group for local work: 20 people with fake numbers (never real ones, ADR 0004).
-- Person 1 is the owner, person 2 is director-capable. Runs on `supabase db reset`.
insert into auth.users (id, phone, phone_confirmed_at, aud, role, created_at, updated_at)
select
  ('00000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  '1555555' || lpad((100 + n)::text, 4, '0'),
  now(), 'authenticated', 'authenticated', now(), now()
from generate_series(1, 20) as n;

update public.profiles set display_name = 'Player ' || right(id::text, 2);
update public.profiles set is_owner = true, display_name = 'Owner'
  where id = '00000000-0000-4000-8000-000000000001';
update public.profiles set is_director_capable = true, display_name = 'Director'
  where id = '00000000-0000-4000-8000-000000000002';
