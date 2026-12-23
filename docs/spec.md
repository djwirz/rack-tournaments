# rack-tournaments: spec

Seeded from rack-clock's spec §12 and ADR 0010, then extended. Decisions with a cost to reverse are in `docs/adr/`. Game-rule questions are Dan's to answer; they are listed in §11 and not settled here.

## 1. Problem
A friend group (under about 30 people) wants to run pool tournaments that don't need everyone in the room at once: you play your match when you and your opponent can, on the clock, and everyone sees the bracket. Existing apps are built for organizers running a live event, not for a group of friends.

## 2. Product, as decided
- Async tournaments; live and async are the same flow (a live evening is an async tournament played fast).
- Singles 8-ball first; 9-ball later. No handicaps, no chips, no Calcutta.
- Everyone can see everything; only directors edit.
- Matches are played on rack-clock's match mode and reported **after every rack**. The other player (or the director) confirms the final result; racks are provisional until then.
- The director can fix anything and is never blocked. Every edit is logged and visible to players, with a diff shown before saving, and can be reverted.
- Race to N racks per round (first to N), set per tournament and per round.
- Break order is an optional per-tournament setting (alternate, winner breaks, loser breaks, none); alternate is suggested. The clock shows who breaks only when a rule is set.
- Optional buy-ins, default none, as a ledger only. The app never holds or moves money.
- A "Needs you" inbox for directors.
- Text notifications are a later per-person setting.

## 3. Non-goals
Handicaps, chips, Calcutta, holding money, public tournaments with strangers, non-US numbers, doubles and teams (for now), an app store release, live video.

## 4. Roles
See ADR 0003. Owner (Dan, set in the database), director-capable (granted by the owner, logged), player, guest (watch only). Everyone lands as a Player; director-capable people get a **Player | Director** switch in the header, remembered per device. Director mode adds edit controls and "Needs you"; it never changes what players see. A tournament's creator directs it and may add co-directors. A director who plays still needs the opponent's confirmation.

## 5. Formats, in build order
1. Single elimination (byes, seeding).
2. Round robin (tiebreaks: wins, head-to-head, game difference; to be confirmed, see §11).
3. Double elimination.
4. Round robin into a bracket.
5. Second chance.
Later: Swiss, ladder. All come from `bracket-engine`; this app never holds format rules.

## 6. Match flow
1. A player opens "my next match" and taps **Play now**; the clock opens in match mode with both names, race length and break rule loaded.
2. The clock reports each rack as it ends (client-made id, idempotent by match and rack number). Offline, reports queue and send on open, on reconnect and after each rack.
3. When the series reaches race-to N, the result is **provisional**; the other player confirms, or disputes, or the director confirms.
4. Two different winners for the same rack is a **conflict**, shown to both players and put in the director's "Needs you" list.
5. A wrong rack is fixed by a `rackVoided` event, never an edit.
6. Nothing advances or forfeits by timer. Deadlines are shown; the overdue list tells the director.

## 7. Director powers
Set any score or winner, void or reopen a match, swap or replace a player, withdraw or forfeit, move a slot, change deadlines, change format settings after start (with the diff), mark buy-in payments, resolve conflicts and disputes, add co-directors. Every action writes an audit entry (who, when, old, new). Before saving a change that affects later matches, the director sees a diff of what changes. The engine never rejects a director's input.

## 8. Screens
Sign-in (phone, Turnstile, code). Header with Player | Director switch. Tabs: **Bracket** (or **Table** for round robin), **Matches**, **Players**, **Rules**. Next-match card with Play now. Report, confirm, dispute. **Needs you** (director). Edit with diff and **audit** view. Spectator view by link (no sign-in, no numbers). Settings (hide my number).

## 9. Privacy, abuse limits and cost
Phone numbers: ADR 0004. Login limits: ADR 0003. Buy-in ledger shows owed, paid and who marked it; a tournament with no buy-in shows no money UI at all. Hosting and free-plan limits: ADR 0002. Notification texts later need US carrier registration (10DLC or toll-free verification) and STOP handling; plan for the lead time before building.

## 10. Slice plan
0. **Docs and scaffold** (this PR).
1. **Backend foundation:** `supabase/` migrations, row-level security, phone login with Turnstile and limits, keep-alive, local tests, deploy to the free address. Needs Dan's accounts (`docs/dan-setup-steps.md`).
2. **App shell:** sign-in, header switch, tabs, spectator view. Needs `bracket-engine` 0.1.
3. **Single elimination end to end:** create tournament, entries, next-match card, report, confirm, dispute (with `pool-match` and the clock's match mode and sync).
4. **Director tools:** Needs you, edits with diff, audit view.
5. Round robin; then double elimination, groups into bracket, second chance; deadlines; buy-in ledger; text notifications.
First thing the friends can try: slices 1 to 4.

## 11. Open questions for Dan (defaults used until answered)
- Number visibility: default visible within a shared tournament unless hidden. OK?
- Break rule default: alternate is suggested (the BCA rule; the WPA default is winner breaks). Dan chooses; a tournament may choose differently.
- Guests can watch by link: default yes.
- Round-robin tiebreak order, byes and seeding method, what a forfeit counts as in standings, whether a rack can be a scratch-on-the-8 loss that the clock should name: game-rule questions to ask Dan before the formats slice, not to settle by analogy to another app.
- Race lengths by round: any defaults, or always chosen per tournament?
- Co-director limit and who may see the audit log: default everyone in the tournament sees it.
