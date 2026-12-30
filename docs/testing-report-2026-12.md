# Full-stack testing report, December 2026

What was done: the whole app was run against a real local Supabase stack (Postgres, row-level security, the write functions, anonymous and link sign-in) and driven by real browsers and by random actions through the real functions. Nothing touched the hosted project, no migration was applied to it, and Turnstile was not passed (see "Could not be tested").

## How it was run
- `pnpm e2e:fullstack` (config `playwright.fullstack.config.ts`, specs in `e2e-fullstack/`), apart from the mock-backed `pnpm e2e`.
- People are rows in the local `auth.users` with a short-lived token signed with the local stack's own secret (read at run time, never stored). The harness refuses any host that is not local. Real anonymous sign-in plus a real link claim is used for the invitation and guest flows. The Turnstile script is stubbed in the browser; the local sign-in has no captcha, so this proves nothing about it. Reasons and limits are in ADR 0018.

## Result
After the fixes the full-stack suite (61 tests, including 20 random scenarios) passed on two different seeds. The mock-backed browser tests (70), the unit tests (210) and the database tests (371) pass too. Lint, format, typecheck, build and a gitleaks scan of the git history are clean. Before the fixes, the suite failed in the ways listed below; one random run also flagged a director-made duplicate seat, which is now an accepted, engine-flagged case.

## What each layer covered
- **Browser flows, several people at once** (separate contexts for owner, directors, players, guests, spectator, outsider): the single-elimination lifecycle (create, join, start, score, confirm, dispute, director confirm, final, spectator sees the champion, reopen with the diff, finish); all four formats created in the browser; a three-way round-robin tie broken by a director; director tools with the diff shown (withdraw, take-back, forfeit, race length, deadline, replace player, co-director, Audit); the buy-in ledger; owner bootstrap, invitations, guests (owner switch and the per-tournament switch), owner recovery from SQL, abandoned-guest clean-up.
- **Parity:** for each format the page's standings and matches were compared with what `bracket-engine` derives from the stored facts.
- **Random actions** through the real functions: groups of 2 to 16 players (4 to 24 for groups into a bracket), all four formats, a mix of valid actions (scoring, confirming, disputing, reopening, withdrawing, take-back, forfeit, race length, deadline, tiebreaks, filling open seats) and invalid ones that the database must refuse. After each run: one champion, nothing confirmed twice, the champion is an entrant, audit rows hold ids and plain facts and no long digit runs, and the engine raises no unexpected flags. Several seeds were run; a failing seed replays its actions with `FUZZ_SEED`, but the bracket draw is made by the database and is not replayed.
- **Concurrency:** two directors at once, both players reporting the same rack, the same rack sent many times, guest-cap and invitation races, double confirm.
- **Hostile calls:** direct table writes, calling every function as the wrong role, anonymous calls, oversize payloads, ids from another tournament.
- **Accessibility and small screens:** axe and a 375 px overflow check on every tab of every format, in player and director mode.
- **Security review (read-only):** every function in `public` is security definer with an empty `search_path`; only `guest_signin_enabled`, `guest_signin_open`, `is_director`, `link_signin_enabled`, `peek_link` and `ping` are callable without signing in; row-level security is on for every table and direct writes are refused; the ledger and buy-in audit rows are readable by directors and the person themself only.

## Bugs found and fixed
1. A changed race length was ignored when scoring a match (found by the random runs).
2. The match page ignored every director override (withdraw, forfeit, length, slot, deadline).
3. Players could write results in a draft or finished tournament.
4. The opponent could confirm an empty match, which locked the reporter out.
5. A rack id from another match or tournament was silently swallowed.
6. No size limits on settings, override payloads or the invitation list.
7. The guest cap and invitation totals could be passed by racing callers.
8. **A director could take over the owner:** enter the owner into their tournament, mint a sign-in link for them, and sign in as them. Now only the owner can mint links for the owner or a director-capable person.
9. Any player could lock a match by reporting it with two other players; the card showed "confirmed" and the director had no remedy. Now such a result is ignored, flagged, and a director can clear it.
10. A director could read any phone-login user's number through `visible_phone`, against ADR 0004. Now only people in their own tournament.

Fixes are in migration `20270104000001` (applied to the hosted project) and in `src/`, each with a pgTAP test or unit test and a full-stack regression test. ADR 0018 records the rules.

## Found and not fixed
- One rack of a race to three can be confirmed through the API: the server does not know race lengths (ADR 0005). The screen offers Confirm only for provisional results, and a director can reopen. *Update 2026-12-29 (ADR 0020): a match can now hold at most 1997 racks; the rest remains.*
- Display names are not unique, and anyone can rename themself; `set_profile` accepts a name of only spaces. *Fixed 2026-12-29 (ADR 0020): blank names refused; uniqueness stays a hint only.*
- The audit log, profiles (with owner and director flags) and overrides are readable by anyone signed in, including guests. This is by design but worth Dan's eye.
- No rate limit on the functions beyond Supabase's own.
- A director's `setSlot` is not checked to name an entrant of this tournament, and `tournaments.format` is not checked against the settings. *Both fixed 2026-12-29 (ADR 0020, also for withdraw, forfeit and tiebreak).* A director can also seat a player by hand and then break a tie that seats them elsewhere; the engine flags it ("duplicate entrant") and nothing blocks it.
- After a withdrawal the engine turns that player's matches into forfeits and flags older results as stale; in double elimination a champion can appear with matches remaining. Taken as the engine's design, not checked further here.
- The full-stack suite is not in CI. *Fixed 2026-12-29 (ADR 0020): an optional `fullstack` job.*

## Could not be tested
- A real phone and real browsers on phones (only a 375 px desktop browser).
- The deployed app and the hosted project (settings, dashboard switches, real limits).
- Turnstile, which local sign-in does not require.
- Real texts (Twilio is still on trial) and phone login with a real code.
- Behaviour with the owner's switches as set on the hosted project.
