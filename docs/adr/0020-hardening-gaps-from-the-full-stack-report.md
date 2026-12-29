# ADR-0020: Hardening gaps from the full-stack report

- Status: accepted
- Date: 2026-12-29

## Context
`docs/testing-report-2026-12.md` listed things it found and did not fix. Those that are checks on raw facts (who, which tournament, how big) and decide no game rule are closed here. Migration `20270106000001` only adds refusals; it is not yet applied to hosted and can go before or after the app. Rules that are Dan's, or the engine's, are left alone and listed below.

## Decisions
- **An override names a player of this tournament.** `director_override` checks that `setSlot` and `withdraw` (`entrant`), `forfeit` (`winner`) and every `tiebreak` entrant is an `entries.id` of that tournament. A withdrawn entry still counts (a director may fix anything involving someone who was ever in), so no legitimate fix is blocked. Match keys are not checked: the database does not know the bracket (ADR 0005).
- **The format agrees with the settings.** `create_tournament` refuses a `p_format` that differs from `settings.config.format`. It is the only function that writes either column. No list of known formats lives in SQL: that would be a format rule and a migration for every new format.
- **Display names.** `clean_name` (used by `set_profile`) trims all whitespace, refuses a blank name, more than 40 characters and control characters. `claim_guest` and `add_invitations` already trimmed spaces and bounded the length, so they are unchanged. **Names stay non-unique** (ADR 0009: friends share first names); the app only shows a gentle, never blocking hint ("Someone here already uses this name") on Join and on a director's Add, comparing without case or extra spaces.
- **A match holds at most 1997 racks.** The database cannot know a race length (ADR 0005), so `report_rack`, `director_set_rack` and `report_series` refuse a rack number above 1997 and a player's `confirm_match` refuses a match with more live racks than that. Why 1997: the app limits a race to at most 999 (three digits, `settings.ts`), and the longest series of a race to 999 is 999 + 998 racks. The bound only stops runaway rows; changing it is a one-line migration.
- **The full-stack suite runs in CI as its own job**, `fullstack`, on pushes to `main` and on pull requests that touch `supabase/`, `src/store/`, `src/core/`, `e2e-fullstack/`, its Playwright config or the workflow. It always reports (skipped steps count as success) so it never hangs a PR as pending. It is **optional, not in branch protection**: the fuzz seed is time-based, so a rare random failure must not block an unrelated PR. Dan can make it required once it has been green on several runs. It starts the stack with `supabase start -x vector` (the log shipper can fail on a runner and is not needed) and runs `supabase db reset` first; the suite wipes the data tables itself, so run `supabase db reset` again before `supabase test db` afterwards (the pgTAP files expect an empty database). The existing `supabase` job already runs pgTAP.

## Not fixed, and why
- **Race length is still unknown to the database.** One rack of a race to three can still be confirmed through the API by a player; the screen offers Confirm only for provisional results and a director can reopen. A fix needs race lengths in SQL, which ADR 0005 rejects.
- **Rate limits** beyond Supabase's own: a product choice, and not cheap to add on the free tier.
- **The audit log, profiles and overrides readable by anyone signed in** (guests too): by design; for Dan to decide.
- **A hand-seated player who a tiebreak later seats elsewhere** ("duplicate entrant"): the engine flags it. Whether to block it is a rule for Dan.
- **Withdrawal turning matches into forfeits, and a double-elimination champion with matches left:** the engine's design; not checked further.

## Consequences
- A client that sends an override naming someone else's entry now gets "that player is not in this tournament"; the app never does this.
- Existing data is untouched; a name that is already stored is not rewritten.
