# ADR-0019: Play now opens the clock by a link and gets the result back by a link

- Status: accepted (the decision only; the questions below are Dan's)
- Date: 2026-12-29

## Context
Spec §6 says Play now opens the clock in match mode with both names, race length and break rule loaded. ADR 0010 deferred that and an offline outbox. Facts today:
- The clock's match mode (rack-clock spec §12, ADRs 0010 and 0011) works with no backend, scores only through `@djwirzz/pool-match`, keeps each match in its own saved record, has no link loader and no sign-in. It is on another origin, so it cannot share this app's session.
- Here, `report_rack` is already idempotent by a client-made rack id and enforces order, one reporter and closed matches (ADR 0006). Race length comes from `bracket-engine`, never SQL (ADR 0005). Confirm and dispute are in this app.
- Hosted phones are offline at a pool hall; the clock must never learn about tournaments.

## Options considered
1. **Link out, link back.** Play now opens the clock with a versioned payload in the URL fragment; the clock plays offline as it does; "Send result" returns to this app with the racks in a fragment (or the player pastes them); this app checks them with `pool-match` and stores them with one idempotent call.
2. **The clock calls the tournament API with a short-lived scoped token.** The token would be a credential in a link; the clock needs a backend dependency, a CSP change, sign-in, an outbox and token handling; it starts to know tournaments.
3. **Keep the in-app scorer only; Play now opens the clock as a plain scoreboard.** Cheapest, but does not deliver §6.

## Decision
Option 1. The in-app scorer stays a full path; both write the same raw facts.
- **Out** (`<clock address>#pm=<code>`; code is base64url JSON): `{ v: 1, match, players: [{id, name}, {id, name}], raceTo, breakRule?, returnTo }`. `match` is the bracket's key, opaque to the clock. Player ids are entry ids. No secret, no session, no phone number, no tournament id except inside `returnTo`.
- **Back** (`<returnTo>/r/<code>`, or pasted): `{ v: 1, match, racks: [{ id, rack, winner }] }`, rack ids made by the clock (uuids), winners are player ids. The reporter is the signed-in person who sends it, not a field in the payload.
- This app parses strictly, replays the racks with `reduceMatch` against the match it derives (key, entries, race length), refuses a wrong match, a stranger, a rack past the win, a gap or a repeated id, and only then calls `report_series`.
- `report_series(tournament, match_key, entry_a, entry_b, racks jsonb)` (migration `20270105000001`): the checks of `report_rack`, all or nothing, at most 199 racks. A rack already stored with the same match, number and winner is skipped, so sending twice changes nothing and at-least-once delivery is safe. A rack that differs from a stored one, or was taken back, is refused ("this match already has different racks"); the director fixes it. No race-to in SQL.
- The result is provisional until the other player confirms in this app, as ever. The clock never confirms.
- No credential ever leaves this origin. The links carry data only, in the fragment (not sent to any server, not in logs). The clock must accept `returnTo` only for an allowlisted address.
- "Open this match in the clock" appears only when `VITE_CLOCK_URL` is set. It is unset until the clock can read the payload, so nothing changes for players today.
- The director is never blocked: director tools (set, void, reopen, confirm as it stands) work on racks from either path.

## Why
It is the only option where the clock stays offline and ignorant of tournaments, no credential is put in a URL, a phone with no signal at the table loses nothing (the clock keeps the match; the result is sent whenever the phone is online, any number of times), and almost everything new is a pure check plus one small SQL function.

## Consequences
- rack-clock must add a loader for `#pm=`, an allowlisted return, "Send result" and a copyable code (its own ADR; it withdraws "no `#m=` link in v0.1"). Detail in the hand-over note `play-now-handover.md`.
- The clock's undo can reopen a finished match (rack-clock ADR 0011), which `pool-match` does not allow. The clock sends only the racks it holds at "Send result", so a reopened match simply has fewer racks; nothing here needs to change.
- Racks entered in the in-app scorer and the clock for one match can collide; the second sender gets a plain message and the director fixes it.
- Anyone who gets the return link can import for that match only if signed in as its reporter or a player with no reporter yet; the link is a claim, as any rack is (ADR 0006).
- The bundle is bounded (code length and rack count).

## Questions for Dan (answered 2026-12-29: 1 not needed, the players figure it out; 2 allowed; 3 no; 4 yes, with the clock's own ADR considering why and how it fits its other solutions; 5 no, as proposed)
1. Who breaks rack 1 in a tournament match: the higher seed, or whoever the players pick on the clock? (Game rule; nothing here decides it; the payload carries `breakRule` and no first breaker.)
2. The clock's undo can reopen a finished match before the result is sent. Allowed (proposed), or should a finished match be locked once shown as provisional?
3. May the clock ever show the other player a confirm button? Proposed no: confirming stays in this app.
4. Reverse rack-clock's "no `#m=` link in v0.1" for this payload? Needed for Play now.
5. May racks from the in-app scorer and the clock be mixed for one match? Proposed no: refuse and let the director fix it.
