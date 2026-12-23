-- Raw facts only (ADR 0005). No format or game rules live here: the bracket, scores and standings
-- are derived by bracket-engine and pool-match. Payload columns carry a version ("v": 1).
-- Phone numbers stay in auth.users and are never copied into these tables (ADR 0004).

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Player' check (char_length(display_name) between 1 and 40),
  hide_phone boolean not null default false,
  is_director_capable boolean not null default false,
  is_owner boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_by uuid not null references public.profiles (id),
  format text not null check (char_length(format) between 1 and 40),
  settings jsonb not null check (settings ->> 'v' = '1'),
  status text not null default 'draft' check (status in ('draft', 'running', 'finished')),
  created_at timestamptz not null default now()
);

create table public.tournament_directors (
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  person_id uuid not null references public.profiles (id),
  primary key (tournament_id, person_id)
);

create table public.entries (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  person_id uuid not null references public.profiles (id),
  seed integer check (seed > 0),
  withdrawn boolean not null default false,
  unique (tournament_id, person_id),
  unique (tournament_id, id)
);

-- One row per match, created by the first reporter (first write wins, ADR 0006).
create table public.match_reports (
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  match_key text not null check (char_length(match_key) between 1 and 80),
  entry_a uuid not null,
  entry_b uuid not null,
  reporter uuid not null references public.profiles (id),
  confirmed_by uuid references public.profiles (id),
  confirmed_at timestamptz,
  disputed_by uuid references public.profiles (id),
  disputed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tournament_id, match_key),
  foreign key (tournament_id, entry_a) references public.entries (tournament_id, id),
  foreign key (tournament_id, entry_b) references public.entries (tournament_id, id),
  check (entry_a <> entry_b),
  check ((confirmed_by is null) = (confirmed_at is null))
);

create table public.rack_events (
  id uuid primary key, -- made by the client, so a retry is idempotent
  tournament_id uuid not null,
  match_key text not null,
  rack_no integer not null check (rack_no > 0),
  winner_entry uuid not null,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tournament_id, match_key) references public.match_reports (tournament_id, match_key) on delete cascade,
  foreign key (tournament_id, winner_entry) references public.entries (tournament_id, id)
);
create unique index rack_events_live_rack on public.rack_events (tournament_id, match_key, rack_no)
  where voided_at is null;

create table public.overrides (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  kind text not null check (char_length(kind) between 1 and 40),
  payload jsonb not null check (payload ->> 'v' = '1'),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  reverted_at timestamptz,
  reverted_by uuid references public.profiles (id)
);

-- Append-only. Never put phone numbers in old/new.
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid references public.profiles (id),
  tournament_id uuid references public.tournaments (id) on delete set null,
  action text not null,
  old jsonb,
  new jsonb
);

create function public.audit_log_is_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_log_no_change before update or delete on public.audit_log
  for each row execute function public.audit_log_is_append_only();

-- A profile for every new sign-in. The number stays in auth.users.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Everyone can read everything (guests too) except phone numbers, which come only from
-- visible_phone(). Nobody writes tables directly; writes go through the functions in the next
-- migration.
alter table public.profiles enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_directors enable row level security;
alter table public.entries enable row level security;
alter table public.match_reports enable row level security;
alter table public.rack_events enable row level security;
alter table public.overrides enable row level security;
alter table public.audit_log enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to anon, authenticated;

create policy read_all on public.profiles for select using (true);
create policy read_all on public.tournaments for select using (true);
create policy read_all on public.tournament_directors for select using (true);
create policy read_all on public.entries for select using (true);
create policy read_all on public.match_reports for select using (true);
create policy read_all on public.rack_events for select using (true);
create policy read_all on public.overrides for select using (true);
create policy read_all on public.audit_log for select using (true);
