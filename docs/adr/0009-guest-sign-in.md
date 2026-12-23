# ADR-0009: Guest sign-in, switched by the owner, until phone login is ready

- Status: accepted
- Date: 2026-12-24
- Builds on ADR 0008 (personal links stay for moving to a new phone and for inviting by name); the roles and abuse limits of ADR 0003 stand.

## Context
Link sign-in (ADR 0008) needs a director to hand-make a link for every person, and leaves Dan with one fragile owner link. The goal is the opposite: let friends use the app now, with no Twilio, on the same system, and finish phone login later. Dan's idea: a switch that turns on guest accounts.

## Options considered
1. **Links only (ADR 0008).** Too much ceremony for a friend group.
2. **A build variable that shows a guest button.** Hides a button but does not stop anyone calling the database; a second switch that can disagree with the real one.
3. **A server-side guest switch, off by default, flipped by the owner; a guest is an anonymous session plus a profile with a typed name.**
4. **Email or Google sign-in.** Self-serve but needs outside setup and stores emails (a privacy decision); not now.

## Decision
Option 3.
- A guest opens the sign-in page, types a name (1 to 40 characters, not unique), passes the Turnstile check and taps Continue as a guest. The app makes an anonymous Supabase session, then `claim_guest(name)` creates their profile. After that they are an ordinary player: they join draft tournaments on their own, and later report and confirm.
- The switch is the row `guest_signin` in `app_settings`, **off by default**, changed only by the owner (`set_guest_signin`, audited, a toggle in Settings). The sign-in page asks `guest_signin_enabled()` (open to anyone) whether to show the name box, so turning it on or off needs no redeploy. The same switch is enforced in `claim_guest`, so a call straight to the database fails when it is off.
- At most 100 guest accounts. Turnstile and Supabase's per-address anonymous limit stay in front. A director can remove any player. The audit log records that a guest was made, never the name.
- A guest on a new phone, or after the browser forgets them, is moved by a sign-in link (ADR 0008) from the owner or a director, or one they saved in Settings.
- **When phone login exists:** a guest verifies a phone and keeps the same account (Supabase attaches a phone to an anonymous user). That screen is a later slice; `VITE_PHONE_LOGIN` already holds the phone form.

## Why
It makes the app usable now by anyone Dan invites, costs nothing, and is one switch that Dan controls. Every guest is a real row in `profiles`, so nothing changes when phones arrive.

## Consequences
- While the switch is on, anyone who finds the address can become a guest. Turn it off when not inviting people. Guests who are already in stay in.
- Nothing proves a guest is who they say. Fine for a friend group; the director sees and can remove anyone.
- A guest's session lives in browser storage; iPhone Safari may clear it after about a week away. Add to Home Screen, or a saved link, is the mitigation.
- Inert and abandoned guests accumulate; a clean-up is a follow-up.
- Database tests must prove: off by default and enforced in the database; only the owner flips it; a guest gets a profile once with a clean name; a phone user cannot use it; the 101st is refused; a guest can then join a draft and sees no numbers.
