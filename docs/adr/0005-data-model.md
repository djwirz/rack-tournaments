# ADR-0005: Store raw facts; derive everything else with the bracket-engine package

- Status: accepted; superseded in part by ADR-0006 (two-reporter conflicts)
- Date: 2026-12-23

## Context
The director must be able to fix anything and never be blocked, with every edit visible. Bracket state (who is in which slot, match status, standings, what is overdue) depends on every earlier result. If we store that state, a correction means editing many rows consistently, and the client and server can disagree.

## Options considered
1. **Store the bracket state** (matches, slots, standings) and update it as results arrive. Fast to read, but every correction needs special cases and the server and client logic can drift.
2. **Store raw facts and derive the rest** with a pure function, the same code on client and server.
3. **Event-source everything**, including tournament config. Most uniform, heavier than needed.

## Decision
Option 2.
- **Stored facts:** tournaments (config: format, race lengths per round, break rule, buy-in, deadlines); people and roles; entries (who is in, seed); rack events (append-only, client-made ids, idempotent on match and rack number; a correction is a `rackVoided` event, never an edit); confirmations; **director overrides** (set a score or winner, replace or withdraw a player, move a slot, and so on); and an **audit log** (who, when, old, new) for every change a director makes and every role grant.
- **Derived, never stored as truth:** the bracket structure, slot occupants, match status, standings and the overdue list. These come from `bracket-engine`: `generate(config, entries)`, `resolve(structure, results, overrides)`, `standings(...)`, pure and game-agnostic (a rack is a "game" there). Match series state (score, race-to completion, break order, provisional or confirmed) comes from `pool-match`.
- The same package versions run on the client and in the database functions or edge code that need them, and a differential test checks that they compute the same state from the same facts. A cache of derived state is allowed for speed but is always rebuildable and never edited.
- Any edit is accepted; the engine never throws on a surprising input. Before saving a correction that affects later matches, the director sees a diff of what changes.
- Every payload that crosses a repository boundary carries a version (`v: 1`) with documented migration rules; the two packages are pinned to exact versions before 1.0.
- Two different winners reported for the same rack is a conflict: it shows to both players and to the director's "Needs you" list; the director resolves it. Silence never blocks: nothing advances or forfeits on a timer; the overdue list tells the director.

## Why
Corrections are just another fact, so there are no special cases, and the history is complete. One engine in two places means one set of rules to test.

## Consequences
- Running `bracket-engine` on the server (Postgres functions can't import npm packages) needs a design: likely an edge function or checking on write. That is decided in the backend slice and may need its own ADR.
- Reads need the engine to run; at under 30 people that is trivial.
- The facts schema is the expensive thing to change later, so migrations are reviewed with care and tested locally.
- Both packages must exist and be published before the app can use them; until then this repo has no dependency on them.
