# Supabase plan (not built yet)

The `supabase/` folder is created in the backend-foundation slice, not in the scaffold PR. This is the plan.

## Layout
- `supabase/migrations/`: timestamped SQL, one concern per file (people and roles, tournaments and entries, rack events, overrides, audit, phone-number view). Reviewed like code; a merged migration is never edited, a new one follows.
- `supabase/config.toml`: local settings; auth phone provider set to Supabase's test numbers locally; no real keys.
- `supabase/tests/`: pgTAP tests for row-level security, run with `supabase test db`.
- `supabase/seed.sql`: a fake group of 15 to 30 people with fake numbers.
- `.github/workflows/keepalive.yml`: scheduled request to keep the free project from pausing; uses a repository secret for the URL and key, never committed.

## What the tests must prove
Players cannot write others' results; guests cannot read numbers; a hidden number is visible only to directors; only the owner changes roles and every change is audited; rack writes are idempotent by (match, rack number); conflicting rack reports are kept, not overwritten; directors are never blocked from editing their tournament; auth send caps and lockout configured as ADR 0003.

## Running it
Needs the Supabase CLI and Docker (`supabase start`, `supabase test db`). CI gets a job for this in the backend slice. Per the project's rule, otherwise the UI is developed against the deployed app.

## Open design point
Where `bracket-engine` runs on the server (edge function or check on write): decided in that slice, ADR if expensive to reverse (see ADR 0005).
