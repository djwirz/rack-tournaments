# ADR-0016: The buy-in ledger

- Status: accepted
- Date: 2026-12-28

## Context
The spec has said since the start: optional buy-ins, default none, as a ledger only; the app never holds or moves money; a director marks payments; the ledger shows owed, paid and who marked it; a tournament with no buy-in shows no money UI at all (sections 2, 7 and 9). It says nothing about currency, editing an amount, who sees whom, or prizes. Money questions are Dan's, so where the spec is silent this ADR takes the simplest default and the PR lists each one as a question.

## Decisions
- **No money moves, in any form.** No payment processing, no payment links, no handles or payment notes, no "pay now". People pay the director however the group already does; the director marks it here. The app says so on the page.
- **The amount** is an optional column on the tournament, `buy_in_cents` (1 to 1,000,000, that is up to $10,000; null means none), set when the tournament is created (`create_tournament` takes it as a fourth, default-null argument). US dollars are assumed; there is no currency field. It cannot be edited afterwards: the ledger would silently change what people owe, so a wrong amount in a draft means making the tournament again.
- **The marks** are raw facts: a `buy_in_marks` row per entry, `paid` true or false, who marked it and when. No row means owed. A mark is written only by `mark_buy_in(tournament, entry, paid)`: directors only, only in a tournament that has a buy-in, only for an entry of that tournament, in any status (the director is never blocked), and saying what is already true writes and logs nothing. Nobody writes the table directly.
- **Every mark is audited** in the same transaction (`buy_in_mark`, old and new `{entry, paid}`: ids and a boolean, no names, numbers or amounts).
- **Who reads.** The marks and the `buy_in_mark` audit rows are readable by the tournament's members only: its directors and anyone with an entry in it. Signed-out viewers, guests watching by link and signed-in outsiders see nothing of who paid; the amount itself sits on the public tournament row and shows as "per player". The audit log's read policy was replaced by one that hides only these rows from non-members (a policy that left them open would leak the ledger through the log). Members see everyone's status: the director's ledger is the point, and the group is a friend group.
- **Players see their own status** at the top of the ledger on the Players tab ("You owe $10" or "You are paid up"), and the director's controls appear only in Director mode for a director of that tournament (the database enforces it either way).
- **Totals are derived in the app** from the facts (`src/core/ledger.ts`), never stored: collected, still owed, expected, and the prize pool, which is simply the buy-ins collected. No payout split, places or percentages: that is a rule for Dan to give.
- **Withdrawn players** owe nothing unless they have paid; one who paid still counts in what was collected. Whether that is refunded is outside the app.
- **No buy-in, no money UI.** Without `buy_in_cents` the page renders no ledger component, the marks are not even requested, and the create form's field is the only trace; a test checks every tab.

## Consequences
- The migration `20270102000001_buy_in_ledger.sql` replaces the three-argument `create_tournament` with the four-argument one (the old one is dropped so the call is not ambiguous). It has not been applied to the hosted project; that waits for Dan (dry run first). Until it is, a deployed app that sends `p_buy_in_cents` would fail to create tournaments, so the migration goes before the app.
- The amount cannot be corrected after creation; if that proves annoying a later `set_buy_in` (director-only, audited, refused once any mark is paid) is a small addition.
- Audit rows for buy-ins are invisible to people who are not in the tournament, so the Audit tab differs between members and others.
- Showing every member who owes is a social choice, easy to narrow to "directors and yourself" in the read policy and the UI if the group dislikes it.
