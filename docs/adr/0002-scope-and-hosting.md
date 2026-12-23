# ADR-0002: A separate tournament app on its own free address, with a Supabase backend

- Status: accepted
- Date: 2026-12-23

## Context
Dan wants asynchronous tournaments for a friend group (under about 30 people), played on the rack-clock app. rack-clock ADR 0010 keeps the clock offline in casual mode and puts tournaments in a separate system. This repo is that system: a web app plus a backend. Both must cost nothing to start.

Every page under `djwirz.github.io` shares one browser origin, so they share storage and service-worker scope. A tournament app with sign-in sessions must not live there: any other page on that origin could read its session.

## Options considered
1. **Under `djwirz.github.io/rack-tournaments` on GitHub Pages.** Free and familiar, but shares an origin with every other project page (session tokens, storage, service workers).
2. **Its own origin on Cloudflare Pages (free), database on Supabase (free plan).** Own origin, free static hosting, Postgres with row-level security and phone auth in one product.
3. **Own origin plus a hand-written API server.** Most control, but a server to run, patch and pay for.
4. **A different backend (Firebase, Neon, PocketBase).** Workable; Supabase gives phone auth, Postgres RLS and local tooling together.

## Decision
Option 2.
- The app is a static build (Vite, TypeScript, Lit) on Cloudflare Pages, on its own `*.pages.dev` address at first; a custom domain can come later.
- The backend is a Supabase project on the free plan, with a scheduled keep-alive request so it is not paused for inactivity. If it outgrows the free plan or the pause risk bites, move to Pro (about $25 a month; check the current price at that time).
- Rules live in Postgres (row-level security, constraints, functions) and are tested locally with the Supabase CLI, which needs Docker (see `docs/supabase-plan.md`).
- Secrets live only in the provider dashboards and CI secrets, never in the repo.
- The clock (on GitHub Pages) calls this backend from another origin. The backend's allowed-origins list is an explicit allowlist. Widening it is a decision Dan makes, never a quiet change.

## Why
Free, no server to maintain, and an own origin. A group this size is a tiny load; the real risks are a paused project and abuse of the phone login, both handled elsewhere (keep-alive here, ADR 0003).

## Consequences
- A free Supabase project can pause after a week of inactivity; the keep-alive reduces this but is not a guarantee. Honest expectation: fine for a friend group, and Pro is the fix.
- Free-plan limits (database size, bandwidth, auth rate limits) apply; nothing here comes near them at under 30 people, but we watch.
- The clock's content-security policy and the backend's allowed origins must agree (rack-clock ADR 0010).
- Development targets the deployed app and the hosted backend. A local API is run only for the Supabase row-level-security tests, which need it.
- Lock-in is moderate: the schema is plain Postgres and the derived rules live in the `bracket-engine` package, so moving host is a migration, not a rewrite.
