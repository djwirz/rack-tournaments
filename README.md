# rack-tournaments

Run a pool tournament with your friends, without everyone having to be in the same room on the same night. A director sets up the tournament and invites people by name. Each person gets a personal link, plays their match when it suits them, and keeps score on their phone. The other player confirms the result, and the winner moves on in the bracket. Everyone can see everything; the director can fix anything, and every fix is written down where all can read it.

<p>
  <img src="docs/media/bracket-single-elimination.png" alt="A single-elimination bracket mid-tournament on a phone" width="240">
  <img src="docs/media/match-provisional.png" alt="A match page showing a provisional score waiting for the other player to confirm" width="240">
  <img src="docs/media/director-diff.png" alt="The director's screen showing exactly what a change would do before saving it" width="240">
</p>

## Read the guide

**[What this is and how it works, in plain words](https://djwirz.github.io/rack-clock/guide/)**. Start here if you are a player or a director. It is also linked from the sign-in screen of the app.

Live app: <https://rack-tournaments.pages.dev/> (you need a link from a director to join in). More screens are in [`docs/media/`](docs/media/).

## Status

Built and working: single elimination, round robin, double elimination, and round-robin groups into a bracket; invites by personal link, and guest sign-in when the owner allows it; scoring a match on the phone with confirm or dispute; a director's tools (withdraw, forfeit, replace a player, deadlines, tie-breaks), each shown as a before-and-after before it is saved; an open audit log; and an optional buy-in kept as a ledger of who has paid. The app never touches money.

Later, or not yet switched on: opening the [rack-clock](https://github.com/djwirz/rack-clock) scoreboard from a match and sending results back (needs sync in the clock), text notifications, and signing in by phone number (written, but off while the text-message account is still a trial). A few newer database changes (tie-breaks, the buy-in ledger, some integrity fixes) are applied to the live site only when Dan says so, so check [`CLAUDE.md`](CLAUDE.md) for where the live site stands.

It is built in the open with Claude Code, one small slice per pull request. The merged pull requests are the record.

## For people who want the code

**Stack.** TypeScript and [Lit](https://lit.dev) web components on Vite, on the shared [parts-bin](https://github.com/djwirz/parts-bin) look; Supabase (Postgres with row-level security, so the database decides who may do what) behind Cloudflare Pages; tested with Vitest, Playwright and axe, and pgTAP for the database.

**Four repos, one-way dependencies.**

| Repo | What it is |
|---|---|
| [`rack-clock`](https://github.com/djwirz/rack-clock) | the offline clock and scoreboard; match mode; knows only `pool-match` |
| `pool-match` | the match contract (rack events, series state, race-to, break order); used here by the in-app scorer |
| `bracket-engine` | game-agnostic formats engine (generate, resolve, standings, overrides, diff); everything derived comes from here |
| `rack-tournaments` (this) | the tournament app and its backend |

Only raw facts are stored (tournaments, entries, rack events, director overrides, the audit log); brackets, standings and status are derived by `bracket-engine`.

**Run it.** Node 22 and pnpm.

```bash
pnpm install
pnpm dev
```

**Checks.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e` (if port 4190 is taken, `E2E_PORT=4290 pnpm e2e`), `supabase test db` (needs Docker; see the [Supabase plan](docs/supabase-plan.md)), and `pnpm e2e:fullstack` (the real app against a local Supabase stack; see the [testing report](docs/testing-report-2026-12.md)).

**Screenshots.** `pnpm screenshots` rebuilds the app against the same fake backend the end-to-end tests use (made-up names, no phone numbers, no tokens) and rewrites `docs/media/*.png`. Add `--notes <folder>` to also copy them, with a short README.txt, into `<folder>/tournament-screens/`.

**Map of the repo.**
- `src/`: the app (`core/` pure logic and tests, `store/` sign-in and API, `ui/` the screens)
- `supabase/`: migrations, seed, and pgTAP tests
- `e2e/`: browser tests against a fake backend (`support.ts`); `e2e-fullstack/`: the same app against a local Supabase stack
- `scripts/`: the screenshot script
- `docs/`: [spec](docs/spec.md), [decisions](docs/adr/), the Supabase plan, steps only Dan can do ([`dan-setup-steps.md`](docs/dan-setup-steps.md)), the testing report, and `media/`

**Decisions (ADRs).** Read the [spec](docs/spec.md) first, then [`docs/adr/`](docs/adr/):
[0001](docs/adr/0001-record-architecture-decisions.md) record decisions, [0002](docs/adr/0002-scope-and-hosting.md) scope and hosting, [0003](docs/adr/0003-identity-and-roles.md) identity and roles, [0004](docs/adr/0004-phone-number-privacy.md) phone-number privacy, [0005](docs/adr/0005-data-model.md) data model, [0006](docs/adr/0006-one-reporter-per-match.md) one reporter per match, [0007](docs/adr/0007-personal-invite-links.md) personal invite links, [0008](docs/adr/0008-link-sign-in.md) link sign-in, [0009](docs/adr/0009-guest-sign-in.md) guest sign-in, [0010](docs/adr/0010-match-play-in-the-app.md) match play, [0011](docs/adr/0011-one-look-and-one-match-table.md) one look and one match table, [0012](docs/adr/0012-director-tools.md) director tools, [0013](docs/adr/0013-owner-recovery-guest-cleanup-and-per-tournament-guests.md) owner recovery and guests, [0014](docs/adr/0014-round-robin-and-tiebreak.md) round robin and tie-breaks, [0015](docs/adr/0015-double-elimination.md) double elimination, [0016](docs/adr/0016-buy-in-ledger.md) buy-in ledger, [0017](docs/adr/0017-groups-into-a-bracket.md) groups into a bracket, [0018](docs/adr/0018-integrity-rules-from-full-stack-tests.md) integrity rules from the full-stack tests.

No secrets live in this repo. Phone numbers are personal data: never in the repo, logs, URLs or tests.

MIT licensed.
