# rack-tournaments

Async pool tournaments for a friend group, played on the [rack-clock](https://github.com/djwirz/rack-clock) scoreboard. Single elimination first, then round robin, double elimination and more. Everyone sees everything; the director can fix anything, and every fix is logged.

**Status:** planning. This repo has the spec, the decisions and the toolchain; no features yet.

## Four repos, one-way dependencies
| Repo | What it is |
|---|---|
| `rack-clock` | the offline clock; match mode; knows only `pool-match` |
| `pool-match` | the match contract (rack events, series state, race-to, break order) |
| `bracket-engine` | game-agnostic formats engine (generate, resolve, standings, overrides, diff) |
| `rack-tournaments` (this) | the tournament app and its backend; uses both packages |

The two packages are added as dependencies once they are published.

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

Checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`.

No secrets live in this repo. Phone numbers are personal data: never in the repo, logs, URLs or tests.

MIT licensed.
