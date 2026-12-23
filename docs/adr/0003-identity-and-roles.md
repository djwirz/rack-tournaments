# ADR-0003: Phone-number login, with three roles and a Player | Director switch

- Status: accepted
- Date: 2026-12-23
- Extended by ADR 0007 (a person with a personal invite link can play without a phone login)
- Partly superseded by ADR 0008: personal links, not phone login, are the sign-in; phone login is optional and later. The roles, the switch and the abuse limits below stand.

## Context
A friend group needs durable login that survives a lost phone and needs no password to remember. Everyone has a phone; the clock runs on one. SMS login is also the biggest abuse risk in the system: attackers can pump texts through a send-code form and run up the bill, and guess codes.

## Options considered
1. **Email magic links.** Cheap, but friends find a texted code easier at a pool table, and the group already knows each other by number.
2. **Phone number and a texted code (Supabase phone auth with Twilio Verify).** Durable and familiar; costs a few cents per code and needs abuse limits.
3. **Social sign-in.** Needs accounts the friends may not have; adds third parties.

## Decision
Option 2.
- **Login:** Supabase phone auth with Twilio Verify as the SMS provider. US numbers only (+1). A person signs in once per installed app or browser.
- **Abuse limits:** Cloudflare Turnstile (free) in front of "send code"; a cap on sends per number and per address; a lockout for a period after a few wrong codes. Twilio Verify costs roughly a few cents per successful code (check at setup); we set a spending cap at the provider.
- **Roles:**
  - **Owner** (Dan): set directly in the database, no UI at first.
  - **Director-capable:** a flag on a person, granted or removed by the owner; every grant is written to the audit log.
  - **Player:** everyone signed in. **Guests** (not signed in) can only watch.
- **The Player | Director switch:** everyone lands as a Player. A director-capable person sees the switch in the header, remembered per device. Director mode adds edit controls and the "Needs you" inbox; it never changes what players see. The switch is a view mode only; permission is enforced by the database, not by the switch.
- **Per tournament:** a director-capable person who creates a tournament directs it and may add co-directors (who must be director-capable). The owner can act in any tournament. A director may also play; their own matches still need the opponent's confirmation, and their edits are logged like anyone's.

## Why
Fits the group and the clock. Enforcing roles in the database keeps a hidden button from being the only guard. Putting the abuse limits in the first design avoids a surprise bill.

## Consequences
- We depend on Twilio and Supabase auth settings that only Dan can create (see `docs/dan-setup-steps.md`); real SMS delivery cannot be tested in CI. Tests use Supabase's fixed test numbers.
- A person who changes number needs the owner to move their account; to be specified in a later slice.
- App-sent texts (notifications) are a different thing from login codes and need US carrier registration; they are later and not decided here.
- Adding non-US numbers later is a new decision.
