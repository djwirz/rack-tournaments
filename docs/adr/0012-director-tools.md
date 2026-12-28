# ADR-0012: Director tools: overrides, replace_player, and an open audit log

- Status: accepted
- Date: 2026-12-28

## Context
A running tournament needs more than fixing racks: a friend does not show, someone takes a place, a match needs another length, a deadline slips. Spec section 7 says the director is never blocked, every action is logged, and a change that affects later matches shows a diff before it is saved. `bracket-engine` already takes director overrides and can diff two states; the database already has `overrides`, `director_override`, `revert_override` and an append-only `audit_log`.

## Decisions
- **Overrides are stored as raw facts and applied by the engine** (ADR 0005). Five kinds: `withdraw`, `forfeit`, `setSlot`, `setLength`, `setDeadline`. The first, third, fourth and fifth are the engine's own; `forfeit {match, winner}` is this app's and becomes an engine result flagged as a forfeit (it replaces any stored result for that match). The database accepts only these kinds with a `v: 1` payload of the right types; what they do to the bracket is the engine's job.
- **A withdrawal is an override, never `entries.withdrawn`, once the tournament has started.** The bracket is derived from the entries, so flipping that flag would rebuild the whole structure. Withdraw and forfeit follow the spec defaults (the other player wins, flagged, left out of game difference), which are still marked "to confirm" with Dan.
- **A replacement keeps the place.** `replace_player` points the same entry (same id, seed, reports) at another person. `add_entry` is now refused for everyone once the tournament is not a draft; before this a director could add an entry to a running tournament and silently change the bracket.
- **Every change shows the engine's diff first** and the director saves or cancels; a revert shows its diff too. The diff is in words: places, winners, the champion, and which finished matches would be undone. Problems the engine notices (the same player twice) are shown as warnings and never block.
- **Audit is readable by everyone in the tournament** (the spec's default; it was already readable under row-level security). It holds ids only; names are filled in when shown, and there are no phone numbers.
- Deadlines are shown and flagged overdue in Needs you; nothing happens by timer (spec section 6).

## Consequences
- Replacing a player changes who a name refers to in old matches; the audit log records the swap.
- `setSlot` is powerful and can build a nonsense bracket; the diff and warnings are the guard, by design.
- Forfeit and withdrawal wording will change if Dan answers the open forfeit question differently.
- No direct "set the score" tool: a director adds racks (ADR 0010).
