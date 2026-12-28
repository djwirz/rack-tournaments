# ADR-0015: Double elimination

- Status: accepted
- Date: 2026-12-28

## Context
Spec section 5 lists double elimination third. `bracket-engine` 0.1.1 already generates it: a winners bracket (stage `main`), a losers bracket that catches each winners-bracket loser, and a grand final `GF`; a second grand final `GF2` carries `playedIf` and is `skipped` unless the losers-bracket player wins `GF`. Byes in the losers bracket pass through. The engine owns every rule, including who is champion, withdrawals and forfeits; this repo only stores the settings and shows the result (ADR 0005).

## Decisions
- **A format choice at creation.** The create form offers Double elimination (race length required, no default). The stored `settings` are the engine's own `{format: 'double-elimination', raceTo, raceToByRound?, raceToByLosersRound?, raceToGrandFinal?, grandFinalReset?}` (`v: 1`). No third-place option applies.
- **The grand-final reset is a game rule and Dan's to answer** (spec section 11). It is proposed ON, the engine's own default, with a checkbox at creation. Only "off" is stored (`grandFinalReset: false`). Flagged for Dan to confirm.
- **The Bracket tab has sections** derived from the engine's stages: Winners bracket (Winners round N, Winners final), Losers bracket (Losers round N, Losers final) and Championship (Grand final, then Grand final reset). Single elimination and round robin keep their one flat list. The tab name stays Bracket.
- **A match the engine does not call for is not listed.** `GF2` is hidden while it is `waiting` on the grand final and when it is `skipped`; it appears once it is `ready`. It stays in the derived state, so a match link to it still resolves.
- **Nothing else needed to change.** Match keys (`R1M1`, `L2M1`, `GF`, `GF2`) are the engine's ids, used as they are by reporting, confirming, disputing, My next match, Needs you, the director tools (withdraw, forfeit, put a player in a place, length, deadline) and Audit. The engine's diff shows a loser dropping into the losers bracket as slot changes in `L` matches, and a reopened grand final as an undone champion.
- **No migration.** `create_tournament` stores `format` as free text up to 40 characters and the settings as JSON; nothing in the database knows a format.

## Consequences
- A director who reopens a match high in the bracket sees later results undone in the diff, as before. In a double elimination more matches sit below any one match, and a result or forfeit stored for a match whose players have since changed is flagged stale by the engine and does not count; the director replays or takes it back. A stale forfeit hides a stored result for that match (the app's existing rule that a forfeit replaces a result); the simulation takes such forfeits back as a director would.
- If the engine adds a second-chance or groups format later, the same section idea can be reused.
