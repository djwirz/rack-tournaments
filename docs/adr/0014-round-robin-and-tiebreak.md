# ADR-0014: Round robin, and the tiebreak override

- Status: accepted
- Date: 2026-12-28

## Context
Spec section 5 lists round robin second. `bracket-engine` 0.1.1 already generates it (every pair once, circle-method rounds, a rest each round when the field is odd) and derives a table: wins, losses, games, game difference and a place, ranked by wins, then head-to-head among those still level, then game difference. Forfeits count as a win and are left out of games. The engine reports one shared place for entries still level and gives no champion while first place is shared. Dan answered the open question on 2026-12-28: a tie that is still level after that is broken by a game or a coin flip; the director records which, and who comes out ahead. There is no other tiebreak rule.

## Decisions
- **Round robin is a format choice at creation.** The create form has a Format select; the stored `settings` are the engine's own `{format: 'round-robin', raceTo, raceToByRound?}` (`v: 1`). Race length is still required, with no default. Third place does not apply. Start works as before (seeds drawn in the database; the seed order only fixes the circle schedule).
- **One tab, two names.** The first tab is **Table** for round robin and **Bracket** otherwise (`#/t/<id>/table` and `.../bracket` open the same panel for either format). The Table shows played, wins, losses, games won and lost, game difference and place, derived by the engine's `standings` from `resolve`; nothing is stored. Matches lists every pairing by round. Match keys, reporting, confirming, disputing, My next match, Needs you, the director tools and Audit were already keyed by engine match ids and needed no change.
- **A tiebreak is a director override of a new kind**, `tiebreak {v: 1, entrants: [entry ids, best first], how: 'game' | 'coin'}`, stored through `director_override` like the others (ADR 0012): the database checks who may call it and the shape (2 to 64 distinct ids, `how` one of the two words), nothing about which entries are level. It is shown with a diff before saving (the new places and the winner), can be taken back, and is in the audit log.
- **The engine never sees it.** The app applies a tiebreak only to a group of entries the engine reports with one shared place, and only when it names exactly that group. If a later result changes who is level, the tiebreak no longer applies (the Director list says "not in effect now") and the entries show as level again. When two tiebreaks name the same group, the later one wins. A tiebreak never changes an engine number; it only gives entries inside a tie distinct places in the order recorded, and the Table says "broken by a game" or "broken by a coin flip".
- **The winner.** Once every match is complete, the entry alone in first place is the Winner (the banner and "You won the tournament" say Winner, not Champion, for round robin). Where first place is level, a tiebreak covering exactly the top group decides it. This is the app's reading of Dan's answer: the tiebreak is how the tie is settled, so it settles the winner too.
- **Withdrawals and forfeits** are as in ADR 0012 and are the engine's: a withdrawn player's unplayed matches go to the opponent as forfeits.

## Consequences
- A director must notice a tie and record it; nothing happens by itself. The Table shows T before a tied place and says a director records the tiebreak.
- A tiebreak that goes stale stays in the list until taken back; it is harmless.
- The migration `20261230000001_tiebreak.sql` replaces `director_override` to accept the new kind. It has not been applied to the hosted project; that waits for Dan (dry run first).
- If the engine later learns a tiebreak kind, this override can map onto it and this repo's table logic can go.
