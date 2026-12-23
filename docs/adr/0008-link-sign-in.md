# ADR-0008: Personal links are the sign-in; phone login is optional and later

- Status: accepted
- Date: 2026-12-24
- Supersedes the part of ADR 0003 that makes phone-number login the way in (its roles, switch and abuse limits stand). Builds on ADR 0007.

## Context
ADR 0003 chose phone number and a texted code, which needs a paid Twilio account (Verify is not on the trial). Dan decided: no Twilio upgrade, no plain-Twilio route, phone login out of the critical path. "A link or a switch is fine, as long as the app is usable by Dan and friends without Twilio." The invite links of ADR 0007 already sign a friend in on an anonymous Supabase session; this decision finishes that into the whole sign-in system.

## Options considered
1. **Wait for Twilio.** Blocks everyone.
2. **A shared password or a hardcoded login behind a variable.** A standing secret in the repo or the client; one leak is total. Rejected.
3. **Plain Twilio on the trial.** Texts reach only verified numbers; no Verify attempt cap; still a Twilio dependency. Rejected by Dan.
4. **An Edge Function that mints real sessions for existing accounts.** New infrastructure, a service key with wide power, and Supabase's own email-link tokens expire within a day. Rejected.
5. **Single-use personal links, claimed by an anonymous account; moving to a new phone re-points the person's rows in the database.**

## Decision
Option 5.
- **Three kinds of link, one page `#/i/<token>`.** *invite*: a director's, for one name and tournament (ADR 0007). *sign-in*: the same person on a new phone. *owner*: the first one, made by Dan.
- **Every link is single use, expires, is revocable and is stored only as a SHA-256 hash.** About 240 bits of randomness. Shown once, in the response that makes it; the database cannot show it again, so re-sending means making a new link, which kills the old one. Expiry: 14 days (owner link 24 hours, a link a person makes for themselves 30 days). A link creates or signs in only the person it was made for; the claim takes no other input.
- **Moving to a new phone.** The new phone gets its own anonymous account and uses the sign-in link; `claim_link` runs `move_person`, which re-points every row naming the old account (found from the catalog's foreign keys, so tables added later are covered) to the new account and removes the old profile and its anonymous account. The old phone is left with nothing: losing a phone is revoked by the act that restores access. The audit log keeps the old id in earlier entries (its `actor` column is no longer a foreign key, because the log is append-only) and records the move with both ids.
- **Who can make a sign-in link:** the owner for anyone; a director for people in a tournament they direct or whom they invited (this lets a director become that player; it is logged, with link id and person only); a person for themselves ("Sign back in" in Settings), to keep somewhere private.
- **The switch.** A server-side setting `link_signin`, off by default, flipped only by the owner (`set_link_signin`, audited). Off: no link can be made or used, and signed-in people are unaffected (a kill switch if a link leaks). There is no password, no shared secret and no client code path.
- **The first owner.** Dan runs `select public.bootstrap_owner('<name>')` once in the dashboard SQL editor. It works only for the database owner role and only while no owner exists, turns the switch on, and prints the link on Dan's own screen. The link is never in chat, logs, repo or PR text.
- **Phone numbers are optional.** The new-user trigger makes a profile only for a phone sign-up (anonymous and email sign-ups get none until a link), and joining a draft tournament on one's own needs a profile. The phone form stays in the code behind the build variable `VITE_PHONE_LOGIN=on` (off by default). Numbers stay director-only if ever stored (ADR 0004). When Twilio exists: turn the variable on, enable the Phone provider; a person can attach a phone to their account.
- **Supabase settings:** Allow anonymous sign-ins ON; Phone OFF; Email OFF; manual linking OFF; Turnstile and rate limits stay in front of everything public.

## Why
It makes the app usable without Twilio, keeps a lost phone from being a lost identity, has no standing secret, and puts every rule in the database. Anything that is a person is still one row in `profiles`.

## Consequences
- Whoever holds an unused link can use it first. Single use and expiry limit that; the director or owner sees it and can make a new one.
- Anonymous sessions live in browser storage. As we understand it, iPhone Safari can wipe a site's storage after about a week away, except for a site added to the Home Screen. Mitigation: each person can make their own sign-in link in Settings, and the invite advice says to add the page to the Home Screen. To check on a real iPhone.
- Inert anonymous accounts accumulate (Turnstile and Supabase's per-address limit bound them); a clean-up is a follow-up.
- A director can sign in as a player in their tournament. This sits with "the director is never blocked" (ADR 0006) and is logged.
- Database tests must prove: hashed storage, expiry, single use, the switch, bootstrap once and only by the database owner, sign-in moves every row and leaves the old session empty, director and owner scopes, nothing readable by guests.
