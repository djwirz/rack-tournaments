# ADR-0018: Integrity rules found by the full-stack tests

- Status: accepted
- Date: 2026-12-28

## Context
The first run of the real app against a real local Supabase stack, with several people at once and random actions through the real functions, found places where the database accepted writes it should have refused. The rules below close them. They are hard to reverse once friends have data, because they change who may write what and when. The migration is `20270104000001` and awaits Dan's go-ahead on the hosted project.

## Decisions
- **Players write only in a running tournament.** `report_rack`, `void_rack`, `dispute_match` and `confirm_match` refuse a player when the tournament is a draft or finished. A director is never blocked (`director_set_rack` still works in both).
- **A confirm needs something to confirm.** A player's confirm needs at least one live rack in the match. A director can still confirm as it stands.
- **A rack id belongs to one match.** A repeated id for the same match is a quiet no-op (a retry); the same id anywhere else is refused with a plain message.
- **A result for other players is ignored, and a director can clear it.** The database trusts the client about who plays a match (ADR 0005), so a player could report a key with two other players and lock it. The app now compares the report's two entries with the engine's known slots (`misreported`), shows the match as having a wrong result, and a director's "Clear this result" calls the new `clear_match_report` (directors only, audited by ids).
- **Sign-in links for the owner or a director-capable person only by the owner.** `mint_sign_in_link` refuses a director minting a link for the owner or another director. Without this a director could add the owner to their own tournament, mint a link and become them.
- **Caps hold under races.** The 100-guest cap and the invitation total take a per-scope advisory lock; one call adds at most 60 names.
- **Size limits** on tournament settings and override payloads (4000 bytes each).
- **A director reads phone numbers only of people in their tournament** (`visible_phone`), as ADR 0004 intended.
- **Match page honours every override** (race length, forfeit, withdraw, slot, deadline), derived through the same `buildTournament` as the other pages.

## Test harness choice
The full-stack suite (`pnpm e2e:fullstack`, `e2e-fullstack/`) makes people as rows in `auth.users` with a short-lived JWT signed with the local stack's own secret, read at run time from `supabase status`, never stored. It refuses any host but a local one. The Turnstile script is stubbed in the browser; local sign-in has no captcha, so this tests nothing about Turnstile. Nothing here touches the hosted project, and no fixed code or token is in the repo.

## Consequences
- Not fixed on purpose: the server cannot know a race length (ADR 0005), so one rack of a race to three can still be confirmed through the API; the director can reopen it.
