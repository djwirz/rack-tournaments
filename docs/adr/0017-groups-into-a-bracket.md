# ADR-0017: Groups into a bracket

- Status: accepted
- Date: 2026-12-28

## Context
Spec section 5 lists round robin into a bracket fourth. `bracket-engine` 0.1.1 already generates it (engine ADR 0007): entrants are dealt snake-wise into round-robin groups (match ids `G1R1M1`), each group plays everyone once, and the best `advance` of each go into a single or double elimination bracket. Bracket seats are `qualifier` references that fill only when every group match is done, seeded place first and then record. A qualifying place that is shared (a tie the table cannot break) or missing leaves that seat empty for the director. The engine owns every rule; this repo stores settings and shows the result (ADR 0005). The spec gave no numbers for this format, so the choices below are proposals for Dan to confirm.

## Decisions
- **A format choice at creation.** The create form offers "Groups into a bracket". Stored `settings` are the engine's own `{format: 'groups-to-bracket', groups, advance, raceTo, bracket?, raceToGroup?, ...}` (`v: 1`). Race length is required, with no default. Proposed, and filled in on the form: **2 groups, 2 going on from each, single elimination**. `bracket` is stored only when double. An optional group-match length (`raceToGroup`) defaults to the bracket's. The bracket's own options pass through: later-round lengths, third place (single), losers-round and grand-final lengths and the reset (double, reset on). The app accepts 2 to 8 groups and 1 to 8 going on; the engine caps groups at the number of players.
- **Two tabs.** **Groups** (route `table`) has one table per group, derived by the engine, with ties marked T and any recorded tiebreak noted. **Bracket** shows the knockout (sectioned Winners, Losers and Championship for a double). The bracket is empty until every group match is done and says so. Matches lists every pairing by round, named "Group A, round 1" and so on, then the bracket. Group tables are the engine's round-robin table over each group's own matches (a synthetic round robin built from the group's entrants and results, nothing stored).
- **Nothing else changes.** Match keys (`G2R3M1`, `R1M1`, `L1M1`, `GF`) are the engine's ids and are used as they are by reporting, confirming, disputing, My next match (group matches come first in order), Needs you, the director tools, Audit and Finish. The champion banner waits for the bracket's champion. No migration: the format is free text and the override kinds already exist.
- **A tie the table cannot break leaves the seat empty.** When the groups are done and a qualifying place is shared or missing, the Bracket tab says "Seat N is open" and who is level; the director fills it with Set a slot, or records a **tiebreak** for that group in the Director tab. The tiebreak (ADR 0014) applies per group, only to entries the engine reports with one shared place in that group, naming exactly that group. Where the tiebreak leaves one entry in the seat's place, the app places that entry in the seat the engine left open. It is a `setSlot` the app derives and applies before the director's own changes, so a director's own Set a slot always wins; the diff before saving shows it as a slot change. It does not re-rank other seeds: the entry goes in the seat the engine left open (a seed position set by the engine), and a director can move anyone.
- **A tie that does not decide who goes on** (for instance third and fourth place with two going on) is still marked T and can still be tied-broken, but changes nothing in the bracket.
- **Start** warns, without blocking, when a group would have fewer than two players.

## Defaults for Dan to confirm (spec section 11)
- Two groups, two going on, single elimination for the bracket.
- Same-group rematches in the first bracket round are not avoided (engine default).
- A tie across groups at the same place, wins and game difference goes by group order (engine default).
- The bracket fills only when every group match is done (engine default).
- Everyone out in the groups shares the place below the qualifiers (engine default).
- A tiebreak filling an open seat takes the engine's open seat; it does not move other seeds.
- Group matches use the bracket's length unless a separate group length is given.

## Consequences
- A reopened group result can change the qualifiers; the diff shows the bracket slots that move, and results already entered for bracket matches whose players change are flagged stale by the engine, as in ADR 0015.
- A tiebreak is only applied while it still names exactly the tied group; if a later result changes who is level it shows "not in effect now" and the seat is open again.
- The tiebreak migration (`20261230000001`) is a prerequisite on the hosted project, as for round robin. It still awaits Dan's go-ahead.
- If the engine later learns tiebreaks for qualifiers, the derived `setSlot` can go.
