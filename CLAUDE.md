# rack-tournaments: instructions for Claude

The tournament web app and its backend for async pool tournaments in a friend group (under about 30 people), played on rack-clock's match mode. Use they/them for Dan. Part of four repos with one-way dependencies: `rack-clock` depends only on `pool-match`; this repo depends on `bracket-engine` and `pool-match`; the two packages depend on nothing.

## Status
Docs, scaffold, the backend, an app shell, creating and starting tournaments, playing matches, and round robin (2026-12-28): spec, ADRs 0001 to 0014, toolchain, CI, and `supabase/` (schema, row-level security, write functions, pgTAP tests; `docs/supabase-plan.md`). The shell (`src/`) has sign-in by personal link (Turnstile on guest sign-ins; the phone form is behind `VITE_PHONE_LOGIN`), the Player | Director switch, hash-routed tournament pages and Settings; a director creates a single-elimination or round-robin tournament (race length required, no default), players join, the director adds players and starts it (seeds drawn in the database), and the Bracket and Matches tabs show what `bracket-engine` derives. A director also makes a personal invite link per person (by name, sent from their own phone); a friend opens it, taps Join and plays as a guest account with no texted code (ADR 0007). Personal links are the sign-in (ADR 0008): invite, sign-in-on-a-new-phone and the owner's first link, hashed and single use, with an owner switch; phone login is optional and later. Guest sign-in (ADR 0009): while the owner's switch is on, anyone types a name and plays as a guest. Needs anonymous sign-ins on and Email off, and the owner step in `docs/dan-setup-steps.md`. Slice 3b (ADR 0010): players score a match in the app on `pool-match`, the other player confirms or disputes, only confirmed matches advance the bracket (`resolve`), results refresh by polling; a director has Needs you, add or remove a rack, confirm as it stands, reopen with the diff, and Finish. The clock's Play now and offline outbox are later. Director tools (ADR 0012): a Director tab with withdraw, forfeit, set a place, replace a player, race length, deadline and co-director, each shown as an engine diff before saving, plus take-back, overdue in Needs you and an Audit tab. Auth gaps (ADR 0013): `recover_owner()` from the SQL editor mints a one-hour owner sign-in link, the owner can remove abandoned guest accounts in Settings, and a director turns guests on per tournament (a guest needs the owner's switch and the tournament's). Round robin (slice 5a, ADR 0014): the create form offers it (race length required); a Table tab (standings from the engine, tied places marked) replaces Bracket; play and director tools are unchanged; a tie still level is broken by a game or a coin flip the director records as a `tiebreak` override, applied in this repo only to entries the engine reports with one shared place; the Winner banner waits for every match. The tiebreak migration awaits Dan's go-ahead on the hosted project. Look (ADR 0011): felt-night tokens and `pb-button` from parts-bin, same look as rack-clock; the match page is the shared `pb-match-table` (components 0.19.0) and the whole app runs in tournament mode (`data-mode="tournament"`, tokens 0.6.0): an accent and a header band on felt-night. Hosted: Supabase project and Cloudflare Pages exist; Twilio is still on trial, so real texts are off (`docs/dan-setup-steps.md`). `@djwirzz/bracket-engine` is a dependency (exact pin); `@djwirzz/pool-match`, `@djwirzz/tokens` and `@djwirzz/components` are dependencies too (exact pins; our own packages are exempt from the release-age window in `pnpm-workspace.yaml`). Read `docs/spec.md` first.

**Checks:** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`, and `supabase test db` (needs Docker; see `docs/supabase-plan.md`).

## How we work
- Pull requests only; never push to `main`. Merged PRs are the project's record.
- Spec first, then one thin end-to-end slice per PR. Start each slice in plan mode.
- Every decision that would be expensive to reverse gets an ADR in `docs/adr/` (format: ADR 0001). Don't decide quietly in code. ADRs are `Accepted` in the PR that adds them; supersede, never rewrite.
- When the spec and the code disagree, stop and ask; update the spec in the same PR if the decision changes.
- Game-rule questions are Dan's to answer (spec §11). Never settle one by analogy to another app; ask.
- Built with Claude Code in the open. Every PR has a "How AI was used" section: what Claude did and what it got wrong that Dan caught.
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## Architecture rules
- Store raw facts only (tournaments, entries, rack events, director overrides, audit log). Everything derived (slots, status, standings, overdue) comes from `bracket-engine`; match series state from `pool-match` (ADR 0005). No format or game rules in this repo's UI or SQL.
- The director is never blocked, and every edit is logged with a diff shown before saving. Permissions are enforced by the database (row-level security), never only by hiding a button.
- Payloads that cross a repo boundary carry a version (`v: 1`). Pin the packages to exact versions until 1.0.
- The clock never learns about tournaments; keep the contract in `pool-match`.

## Constraints
- Synthetic data only. This system holds phone numbers at run time, but never in the repo, logs, URLs, error text, fixtures or PR text. Tests and seeds use Supabase test numbers or clearly fake ones (ADR 0004).
- Never weaken a deployed API's origin check or allowed-origins list without asking Dan.
- Develop UIs against the deployed app; don't run a project API locally unless Dan asks. Exception: the local Supabase stack for row-level-security tests, which the project requires.
- Free tiers first (ADR 0002). Don't create the Supabase, Twilio or Cloudflare accounts; list steps for Dan.
- Secrets never in the repo, logs or PR text; keys live in provider dashboards and CI secrets.
- Numbers in docs: honest estimates in words, never false precision.
- Write only inside this repo (read the sibling repos freely).
