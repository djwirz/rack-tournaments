# ADR-0010: Match play in this app, polled, with minimal director corrections

- Status: accepted
- Date: 2026-12-27

## Context
Slice 3b makes a started tournament playable to a champion. ADR 0006 settled who reports and confirms. Three things were open: where the scoring screen lives, how the app learns what other phones did, and how a director gets out of a bad or disputed match before the full edit tools (slice 4) exist.

rack-clock's match mode has no backend sync and no tournament link yet (rack-clock ADRs 0010 and 0011), and this repo may not change it.

## Options considered
1. **Wait for the clock to sync.** Nothing is playable until another repo ships.
2. **Score inside this app with `pool-match`, open the clock later.** Playable now; the clock joins when it can.
3. Supabase Realtime for live updates, or **polling**.

## Decision
- **The scoring screen is in this app** (`#/t/<id>/match/<key>`), built on `@djwirzz/pool-match`: one button per player for "won this rack", Undo for the reporter's last rack, Confirm and Dispute for the other player. "Play now" opens it. Opening the clock for a tournament match comes when the clock has sync; the stored facts are the same either way, so nothing here changes then.
- **Only confirmed matches advance the bracket.** The app turns each match's live racks into a `pool-match` state, turns confirmed ones into `bracket-engine` results and calls `resolve`. Provisional and disputed matches are shown as such. No race-to or bracket rule is in SQL or the UI (ADR 0005).
- **Polling every 10 seconds** while the page is visible, and when it becomes visible. No Realtime. It is free and has nothing to set up; a friend group is a few phones. Racks have client-made ids, so a retry after a failed send is safe. There is no offline outbox yet.
- **Rack numbers go in order** in the database (the next free number for the match), so a match never has a gap and `pool-match` never sees one. Voiding is only the latest rack in the UI.
- **Minimal director corrections** (new audited functions): `director_set_rack` and `director_void_rack` on an unconfirmed match, `reopen_match` for a confirmed one, and `finish_tournament`. Reopening shows the engine's diff of what it undoes before saving. The director's own confirm of a match as it stands already existed (`confirm_match`). Swapping or withdrawing players, deadlines and the audit view stay in slice 4.

## Why
It makes the whole tournament playable now, keeps one source of truth for rules (the two packages), and keeps the director unblocked.

## Consequences
- A match is scored twice in the codebase's life only if the clock later scores it too; both write the same raw facts.
- A director who is not in a match can enter racks for it, and becomes its reporter; the players then only confirm or dispute.
- The server still trusts the client's claim of which two entries play a match (ADR 0006). A wrong claim shows up as a match the bracket does not know; the director reopens or ignores it.
- Polling means a result can take up to ten seconds to show on another phone.
