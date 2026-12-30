# Supabase

The `supabase/` folder holds the local backend (built in the backend-foundation slice). Nothing here creates or touches a hosted project; that is a separate step Dan confirms (`docs/dan-setup-steps.md`).

## Layout
- `supabase/migrations/`: `..._raw_facts.sql` (tables, row-level security: everyone reads, nobody writes directly) and `..._functions.sql` (every write, `visible_phone`, `ping`). A merged migration is never edited; a new one follows.
- `supabase/tests/rules.test.sql`: pgTAP tests, run by `supabase test db`.
- `supabase/seed.sql`: a fake group of 20 people with fake numbers.
- `supabase/config.toml`: local settings. Phone login on with Supabase's test numbers; email sign-up off. Secrets are `env(...)` references; `supabase/.env.example` has placeholders to copy to `supabase/.env` (git-ignored).
- `.github/workflows/keepalive.yml`: twice a week calls `ping()`; needs repository secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

## Running it
Needs the Supabase CLI (3.8.0; the config uses its keys) and Docker.

```bash
cp supabase/.env.example supabase/.env
set -a && . supabase/.env && set +a
supabase start
supabase db reset
supabase test db
```

## What the tests prove
Guests read everything except phone numbers and cannot call `visible_phone`; players see same-tournament, non-hidden numbers; directors see all entrants' numbers; only the owner grants director (audited); tables cannot be written directly; the first reporter wins and the other player cannot report; the reporter cannot confirm; a retried rack is harmless and a different rack with the same number is refused; a rack after confirmation is rejected; players cannot edit, a director can edit a confirmed match and it is audited; the audit log cannot be changed.

## Not done here (hosted settings, dashboard only)
- Twilio Verify as the SMS provider, US-only geo permissions, a spend cap.
- Cloudflare Turnstile (captcha) on the auth settings.
- The auth rate limits (SMS sends per hour, verification attempts); this CLI version has no config key for them, so they are set in the dashboard and noted here once set.
- Wrong-code lockout: expected to come from Twilio Verify's attempt cap plus Supabase's verification rate limit. To be checked against the live settings, and written into an ADR if it falls short.
- The allowed-origins list (ADR 0002).

## Known limits
The server checks raw facts (who reports, whether a match is confirmed) and trusts the client's claim of who plays a match (ADR 0006). It does not compute race-to or the bracket. Directors are the backstop; a bracket-aware check (an edge function running `bracket-engine`) can come later.

## Hosted project
Project `rack-tournaments` (reference `qbczkvbygtdpewophtfc`, US East, free plan). With the CLI logged in (`supabase login`), migrations go up with `supabase db push --remote` (dry run first with `--dry-run`); CLI 3 uses a temporary login role, so no database password is needed. The first two migrations were applied on 2026-12-23.

## Full-stack tests (local only)
`pnpm e2e:fullstack` runs the built app in real browsers against the local stack (`set -a; . supabase/.env.example; set +a; supabase start -x vector`). It reads keys from `supabase status`, refuses any host but a local one, wipes the local data tables at the start, and never touches the hosted project. Run `supabase db reset` before `supabase test db` afterwards, because the pgTAP files expect an empty database. Set `FUZZ_SEED=<n>` to replay a fuzz run's actions (bracket seeding is drawn by the database and is not replayed). It runs in CI as the optional `fullstack` job (ADR 0020; `supabase start -x vector`, then `supabase db reset`); see `docs/testing-report-2026-12.md`.
