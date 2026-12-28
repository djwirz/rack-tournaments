# rack-tournaments

Async pool tournaments for a friend group, played on the [rack-clock](https://github.com/djwirz/rack-clock) scoreboard. Single elimination, round robin, double elimination and round-robin groups into a bracket so far, then more. Everyone sees everything; the director can fix anything, and every fix is logged.

**Status:** building (2026-12-24). The backend, the app and a live site exist; reporting results is not built yet, so no tournament has been played on it.

Live at <https://rack-tournaments.pages.dev/> (Cloudflare Pages, in front of a free-plan Supabase project).

### Built
- **Backend** (`supabase/`): schema, row-level security and write functions for tournaments, players, invitations and match reports (decisions in `docs/adr/`).
- **App** (`src/`): sign in by personal link or as a named guest; the Player | Director switch; a director creates a single-elimination, double-elimination or round-robin tournament, players join, the director adds players and starts it, and the Bracket (winners, losers and grand final in a double; or Table) and Matches tabs show what `bracket-engine` derives, with a recorded game or coin flip breaking a round-robin tie; players score matches in the app (`pool-match`), the other player confirms or disputes, the winner moves on, and a director can fix, reopen, finish, withdraw or replace players, set forfeits, lengths and deadlines with a diff before saving, and everyone can read the audit log; a director makes a personal invite link per friend; an optional buy-in kept as a ledger (a director marks players paid; the app never handles money); Settings.
- **Checks in CI:** lint, format, types, unit tests and a build; end-to-end tests with an accessibility check (axe); and the database tests (`supabase test db`). Five pgTAP files plan 192 assertions (39 + 15 + 65 + 44 + 29) and run in CI on every PR. A keep-alive workflow keeps the free Supabase project awake.

### Not built yet
- Opening the rack-clock app from Play now, and an offline outbox (needs sync in the clock). Forfeits, deadlines and a way to replace players.
- Other formats, and text notifications.
- Phone-number login is written but switched off (Twilio is still on trial); sign-in is by link or guest name.
- The clock does not send results here yet.

## Four repos, one-way dependencies
| Repo | What it is |
|---|---|
| `rack-clock` | the offline clock; match mode; knows only `pool-match` |
| `pool-match` | the match contract (rack events, series state, race-to, break order); published, **planned** for this app, not used yet |
| `bracket-engine` | game-agnostic formats engine (generate, resolve, standings, overrides, diff) |
| `rack-tournaments` (this) | the tournament app and its backend; uses `bracket-engine` today and plans to use `pool-match` for reporting |

Both packages are published on npm. `bracket-engine` is a dependency (exact pin, `package.json`). `pool-match` is a dependency too (exact pin), used by the in-app match scorer.

## Read
- [Spec](docs/spec.md)
- [Decisions (ADRs)](docs/adr/)
- [Supabase plan](docs/supabase-plan.md)
- [Steps only Dan can do](docs/dan-setup-steps.md)

## Develop
Node 22 and pnpm.

```bash
pnpm install
pnpm dev
```

Checks (if port 4190 is taken by another run, `E2E_PORT=4290 pnpm e2e`): `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`, and `supabase test db` for the database tests (needs Docker; see the Supabase plan).

No secrets live in this repo. Phone numbers are personal data: never in the repo, logs, URLs or tests.

MIT licensed.
