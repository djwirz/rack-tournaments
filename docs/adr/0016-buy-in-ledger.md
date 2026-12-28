# ADR-0016: The buy-in ledger

- Status: accepted
- Date: 2026-12-28

## Context
The spec has said since the start: optional buy-ins, default none, as a ledger only; the app never holds or moves money; a director marks payments; the ledger shows owed, paid and who marked it; a tournament with no buy-in shows no money UI at all (sections 2, 7 and 9). It said nothing about currency, editing an amount, who sees whom, or prizes. Money questions are Dan's: the first draft took the simplest default for each, and Dan answered on 2026-12-28 (below).

## Decisions
- **No money moves, in any form.** No payment processing, no payment links, no handles or payment notes, no "pay now". People pay the director however the group already does; the director marks it here. The app says so on the page.
- **The amount** is an optional column on the tournament, `buy_in_cents` (1 to 1,000,000, that is up to $10,000; null means none), set when the tournament is created (`create_tournament` takes it as a fourth, default-null argument). US dollars only, no currency field (Dan, 2026-12-28). A director can change the amount while the tournament is a draft, through `set_buy_in(tournament, cents)` (directors only, only where a buy-in already exists, refused once the tournament has started, audited as `set_buy_in` with the old and new amount, nothing logged when the amount is unchanged). It never adds or removes a buy-in. Dan said it can be changed "once the tournament starts"; this is read as before the start, because changing the amount after payments are marked would silently change what people owe. If Dan meant after the start, only the status check in `set_buy_in` and the draft test in the app change.
- **The marks** are raw facts: a `buy_in_marks` row per entry, `paid` true or false, who marked it and when. No row means owed. A mark is written only by `mark_buy_in(tournament, entry, paid)`: directors only, only in a tournament that has a buy-in, only for an entry of that tournament, in any status (the director is never blocked), and saying what is already true writes and logs nothing. Nobody writes the table directly.
- **Every mark is audited** in the same transaction (`buy_in_mark`, old and new `{entry, paid}`: ids and a boolean, no names, numbers or amounts).
- **Who reads (Dan, 2026-12-28).** Paid status is for directors, and each player reads their own. The database policy on `buy_in_marks` returns every mark to a director of the tournament (or the owner) and, to anyone else, only the mark of their own entry. Signed-out viewers, guests watching by link and outsiders see nothing of who paid; players see no one else's status and no totals. The `buy_in_mark` audit rows are for directors only (a policy that left them open would leak the ledger through the log; the rest of the log stays open to everyone). The amount sits on the public tournament row and shows as "per player", and so does a `set_buy_in` row in the log.
- **Players see their own status** on the Players tab ("You owe $10" or "You are paid up"), and the ledger, totals and controls appear only in Director mode for a director of that tournament (the database enforces it either way).
- **Totals are derived in the app** from the facts (`src/core/ledger.ts`), never stored: collected, still owed, expected, and the prize pool, which is simply the buy-ins collected. Dan agreed the pool is just the buy-ins collected (2026-12-28); no payout split, places or percentages.
- **Withdrawn players** owe nothing unless they have paid; one who paid stays in what was collected. There are no refunds (Dan, 2026-12-28): their money stays in the pot.
- **No buy-in, no money UI.** Without `buy_in_cents` the page renders no ledger component, the marks are not even requested, and the create form's field is the only trace; a test checks every tab.

## Consequences
- The migration `20270102000001_buy_in_ledger.sql` replaces the three-argument `create_tournament` with the four-argument one (the old one is dropped so the call is not ambiguous). It has not been applied to the hosted project; that waits for Dan (dry run first). Until it is, a deployed app that sends `p_buy_in_cents` would fail to create tournaments, so the migration goes before the app.
- **Start is never blocked by money.** Dan questioned allowing Start while some have not paid, but the director is never blocked (the house rule), so the Start confirm step shows "N of M have not paid" as a warning (counting players still in) and the director can still start. Nothing in the database ties starting to payment.
- Audit rows for marks are invisible to everyone but directors, so the Audit tab differs for directors and players.
- Directors see everyone's status; players only their own. Widening it again is a change to one read policy and the UI.
- Open for Dan: whether the amount should also change after the start (draft-only for now).
