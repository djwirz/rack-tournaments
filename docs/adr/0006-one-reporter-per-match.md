# ADR-0006: One reporter per match; confirmation is final

- Status: accepted; supersedes the conflict handling in ADR-0005
- Date: 2026-12-23

## Context
ADR 0005 allowed two phones to report one match and treated two different winners for a rack as a conflict for the director. Dan decided to keep this like a normal app flow and not build edge-case machinery; the director with edit control is the escape hatch.

## Options considered
1. **Two reporters with conflict detection.** Fully general, but needs a conflict state, a screen and a resolution flow.
2. **One reporter per match; the other player confirms.** Simple. A wrong result is fixed by the director.

## Decision
Option 2.
- The first player to close a match for reporting gets dibs (first write wins); only they send rack events for it.
- The other player confirms. Unconfirmed means not closed; there are no timers.
- Once confirmed, the result is final for players; only a director edits it afterwards, and the edit is logged with a diff.
- A rack event for a match that is already confirmed is rejected.
- A player who disagrees raises a dispute; it appears in the director's "Needs you".
- The database checks raw facts only (who the reporter is, whether the match is confirmed, that reporter and confirmer are the match's two players as claimed by the client). It does not compute race-to or bracket rules; those stay in `pool-match` and `bracket-engine`.

## Why
Fewer states, less UI, and the director already can fix anything.

## Consequences
- The server trusts the client's claim of which two entrants play a match, because it does not yet derive the bracket. The director is the backstop; a server-side check (edge function running `bracket-engine`) can be added later.
- ADR 0005's "two different winners" conflict flow is not built.
- If the reporter's phone dies, the director reassigns or enters the result.
