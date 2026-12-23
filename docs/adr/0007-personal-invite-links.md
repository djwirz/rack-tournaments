# ADR-0007: Personal invite links let friends join as players without a texted code

- Status: accepted
- Date: 2026-12-24
- Extends ADR 0003 (a guest could only watch; a person with a link can now play).

## Context
Phone login (ADR 0003) needs texted codes, which need a paid Twilio account and, later, US carrier registration; the project is deferring both. Friends still must get into a tournament. Dan decided (2026-12-23 and 2026-12-24): the director makes an individual invite link per person, with their name, and sends it from their own phone; the friend opens it and is in the tournament as a player, with no phone number and no code. The real phone login stays for the owner and for later. Names only are stored, not phone numbers. Someone who joined by link plays fully (reports and confirms like anyone). The friends' guide is part of the flow, so a person who is not a coder lands on a plain-words page before sign-up.

## Options considered
1. **Wait for Twilio.** Blocks the friends from trying anything.
2. **One shared link for everyone.** Anyone could join as anyone; no name, no way to revoke one person.
3. **One link per person, claimed once, as an anonymous Supabase sign-in** bound to the invitation.

## Decision
Option 3.
- **How a link becomes a person.** The friend's browser gets an anonymous Supabase session (kept on that device like any login). `claim_invitation(token)` binds that session to the invitation: it creates their profile with the invited name and, while the tournament is a draft, their entry.
- **The token** is long and random (about 240 bits, made by the database), one per invitation, readable only by that tournament's directors and the owner so they can re-send it. It travels in the link's fragment (`#/i/<token>`), which browsers do not send to servers.
- **One claim per link.** A second visitor is told the link was used. The same device coming back is recognised.
- **Lost phone or cleared browser:** the director reissues the link. The new token's claim takes over the same entry (it moves to the new account). A match in progress keeps the old account as its reporter; the director is the backstop (ADR 0006).
- **Revoke:** removing an unclaimed invitation stops its link. For a claimed one it removes the list row only; withdrawing the player is a director edit.
- **Anonymous accounts have no power alone.** The new-user trigger makes no profile for an anonymous sign-in, so an unclaimed one cannot do anything. Joining a tournament on one's own (`add_entry`) needs a phone login; an anonymous person gets into a tournament only through an invitation, and only that one.
- **Status is derived:** invited (not claimed), joined (claimed), in the tournament (has an entry).
- **Stored data:** table `invitations` (tournament, name up to 40 characters, token, who invited, claimed by and when). No phone number is stored. The table has no read policy and no grant; reads go through functions that check the role. `peek_invitation(token)` is open to anyone and returns only the tournament name, the invitee's name and whether it is claimed, for a valid token.
- **Limits:** at most 60 invitations per tournament and 200 per director per day. The audit log records counts, never names or tokens. Invitations are deleted when their tournament finishes or is deleted.
- **The link in the text.** One link: `https://rack-tournaments.pages.dev/#/i/<token>`. A guide page may carry the token in its own fragment and hand off to that link with a button; an optional build variable `VITE_INVITE_BASE_URL` switches the text to the guide page, and unset means the app's own link. The guide page's shape is for the guide (rack-clock) to decide.
- **Sending.** The director sends from their own phone: Share (the phone's share sheet) or Copy link on each row; an optional number typed on the add form, held in memory and never saved, adds a Text button that opens Messages to that one number. One text per person, never a group text.
- **Later:** a link player can attach a verified phone to the same account once phone login exists.

## Why
It lets friends in at no cost and with nothing to remember, keeps the director in charge of who is invited, and stores no phone numbers. Roles stay enforced by the database.

## Consequences
- Whoever holds a link can claim it first. The director sees "joined" and can reissue.
- Anyone who passes the Turnstile check can create an anonymous session; they are inert, and Supabase rate-limits them. A clean-up of old inert accounts is a follow-up.
- "Allow anonymous sign-ins" must be switched on in Supabase (a dashboard step for Dan); the Turnstile check also covers it.
- Database tests must prove: only directors add, list, reissue and remove; a claim works once and creates the profile and entry; anonymous people cannot self-join; unclaimed anonymous users have no profile; the token never appears in an error.
- The `sms:` form and the share sheet need a check on both iPhone and Android.
- App-sent invitations come with the later text stage and need their own consent decision (ADR 0004).
