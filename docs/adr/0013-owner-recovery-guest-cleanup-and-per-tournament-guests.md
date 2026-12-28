# ADR-0013: Owner recovery, abandoned-guest clean-up, and a guest switch per tournament

- Status: accepted
- Date: 2026-12-29
- Builds on ADR 0008 (links are the sign-in) and ADR 0009 (guest sign-in). Neither is rewritten; where this changes a rule it says so.

## Context
Three gaps Dan noticed. (a) If the owner's browser forgets its session, nothing but a hand-written database step gets them back, because `bootstrap_owner` only works while no owner exists. (b) Guests who never join a tournament pile up toward the 100-guest limit. (c) The guest switch is global, but Dan wants guests per tournament.

## Decisions

### Owner recovery: `recover_owner()`, from the SQL editor, no new secret
- A function only the database owner role can run (execute is revoked from everyone else, the same as `bootstrap_owner`). Dan runs it in the Supabase dashboard SQL editor, which already needs the Supabase login: that login is the root of trust we already have, and it can read the whole database anyway. No shared secret and no login code is added, and none is ever hardcoded.
- It makes an ordinary sign-in link (ADR 0008) for the existing owner's profile. `claim_link` then moves the owner's profile and every row to the new phone's account and removes the old session, exactly as for any person on a new phone. So the old, lost session is revoked by the act that restores access.
- The link is single use, stored only as a SHA-256 hash, **valid one hour** (shorter than the 24-hour first-owner link), shown once on the screen of whoever ran it, never in a log. A new run replaces an earlier unused recovery link.
- It turns `link_signin` on, because a recovery link is useless while links are off. The run is audited (`recover_owner`, with the link id only; no token, name or number). The actor is empty, since the SQL editor has no signed-in person.
- Not chosen: an email or phone reset (stores new personal data, needs outside services), a second "recovery code" kept by Dan (a standing secret), a co-owner role (a larger change in who can do what). Prevention stays what it was: the owner makes their own 30-day link in Settings and keeps it privately.

### Abandoned-guest clean-up
- **Abandoned** means: an anonymous account with a profile, not the owner, whose later of "created" and "last signed in" is more than N days ago (N is 30 in the app, never under 7 in the database), **and** no row anywhere still points at the profile with a restricting foreign key (found from the catalog like `move_person`, so tables added later are covered). So nobody who is in a tournament, was invited, directs, or reported anything is ever listed. A self-made sign-in link does not count against a guest, since it goes with them.
- `list_abandoned_guests(days)` (a count and up to 100 ids) and `remove_abandoned_guests(days)` (up to 100 per call; returns how many) are owner-only. Removal deletes the anonymous account and the profile goes with it. It is audited with days, count and ids only, never names.
- Settings has an owner section with the count and a two-step confirm. Nothing runs on a timer.

### Per-tournament guests: a guest needs both switches
- `tournaments.guests_allowed` (a raw fact, off by default). `set_guests_allowed` can be called by a director of that tournament or the owner, and is audited with the tournament id and old and new flag. The control is a checkbox in the tournament's Players tab (drafts only).
- **The owner's global switch stays the master off-switch.** A guest can join a tournament only while the global switch is on and that tournament allows guests.
- **Sign-in page:** the name box shows only when `guest_signin_open()` is true: global on, and at least one tournament that has not started allows guests. `claim_guest` enforces the same, with a clear message for each case. With no tournament open to guests the page falls back to "open your personal link".
- **Joining:** `add_entry` for an anonymous account joining itself now requires the same two switches. Directors, phone users and people already in are not held to it. This also covers people who came in on a personal link (also anonymous accounts) joining a second tournament: they need it open to guests too, or a director adds them.
- Guests already in a tournament stay in when a switch is turned off.
- Existing tournaments start with guests off, so after the migration a director turns it on where wanted.

## Consequences
- Recovery needs Dan's Supabase login. Whoever holds it can already do anything, so this adds no power; it is documented step by step in `docs/dan-setup-steps.md`. The recovery link is used by the first browser that opens it within the hour, so open it on the phone before sending it anywhere.
- A guest whose account is cleaned up simply signs in as a guest again (or with a link).
- The global guest switch and a tournament switch can disagree: the Players tab says the owner's switch is needed too.
- Database tests (`supabase/tests/auth_gaps.test.sql`) prove: nobody but the database owner calls recovery; the token is stored only hashed, expires within the hour, works once, moves the owner's rows; audit rows hold ids and flags only; the clean-up is owner-only and never lists anyone in a tournament, invited, recent, non-anonymous or the owner; only a director of the tournament or the owner changes its switch; a guest needs both switches.
