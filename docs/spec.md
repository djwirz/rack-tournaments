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
- Race to N racks per round (first to N), chosen per round when the tournament is created. There is no hidden default.
- Breaking is not controlled and is not a UI focus. A tournament has an optional `breakRule`, default none; the clock shows who breaks only when it is set.
- Optional buy-ins, default none, as a ledger only. The app never holds or moves money (shipped, slice 6, ADR 0016).
- A "Needs you" inbox for directors: matches reported but not confirmed, disputes a player raises, passed deadlines, and anything a director flagged.
- **Principle:** handle things like a normal app flow and don't invent edge-case machinery. The director (TD) with edit control is the universal escape hatch.
- Seeding and byes are random unless the format means someone earned them; the TD can alter them.
- Tied after wins, head-to-head and game difference: a game or a coin flip, recorded by the director (answered 2026-12-28, §11).
- Forfeit: the other player wins, recorded as a flagged win by forfeit, excluded from game difference; the TD can edit it (suggested default, to confirm).
- Text notifications are a **later** stage and not part of the first finished play. Login codes are still needed.

## 3. Non-goals
Handicaps, chips, Calcutta, holding money, public tournaments with strangers, non-US numbers, doubles and teams (for now), an app store release, live video.

## 4. Roles
See ADR 0003, 0007, 0008 and 0009. Owner (Dan, made by one SQL step), director-capable (granted by the owner, logged), player (a guest who typed a name while the owner has guests on, or signed in by a personal link; by phone later, optionally), guest (watch only). Everyone lands as a Player; director-capable people get a **Player | Director** switch in the header, remembered per device. Director mode adds edit controls and "Needs you"; it never changes what players see. A tournament's creator directs it and may add co-directors. A director who plays still needs the opponent's confirmation.

## 5. Formats, in build order
1. Single elimination (byes, seeding).
2. Round robin (shipped, ADR 0014). Ranked by wins, then head-to-head, then game difference; a tie still level is broken by a game or a coin flip that the director records (Dan, 2026-12-28).
3. Double elimination (shipped, ADR 0015). Winners and losers brackets and a grand final; out after two losses; a second grand final if the losers-bracket player wins the first (proposed ON, §11).
4. Round robin into a bracket (shipped, ADR 0017). Groups of a round robin, the best of each go into a single or double elimination bracket; proposed 2 groups, 2 going on, single (§11).
5. Second chance.
Later: Swiss, ladder. All come from `bracket-engine`; this app never holds format rules.

## 6. Match flow
1. A player opens "my next match" and taps **Play now**. For now this opens the in-app scorer (ADR 0010). Decided (ADR 0019): the clock opens in match mode from a link carrying both names, race length, break rule and the match key (no secret), and returns the racks by a link or a pasted code; this app checks them and stores them with one idempotent call. Not built on the clock side yet.
2. The clock keeps the match on the phone and, when the player taps Send result, hands back the racks (client-made ids, so sending twice changes nothing). Offline costs nothing: the clock holds the match and the result can be sent later (ADR 0019). The in-app scorer sends each rack as it ends.
3. When the series reaches race-to N, the result is **provisional**; the other player confirms, or disputes, or the director confirms.
4. **One reporter per match** (ADR 0006): the first player to open the match for reporting gets dibs, and only they send racks. The other player confirms or disputes. A rack sent after the match is closed is rejected.
5. A wrong rack is fixed by a `rackVoided` event, never an edit.
6. Nothing advances or forfeits by timer. Deadlines are shown; the overdue list tells the director.

## 6a. Creating a tournament: settings
Expect many settings, chosen when creating a tournament and choosing its type: format and its options; race length for each round (required, no default); third-place match; grand-final reset (double elimination, proposed ON); seeding (random unless earned; the TD can alter); `breakRule` (optional, default none); buy-in (optional, default none); deadlines. Each format's options are defined by `bracket-engine`; this app renders and stores them as `settings` (`v: 1`).

## 6b. Scope of the first finished play
Login codes, create a tournament, single elimination, report and confirm, director edits with a diff and an audit log. Text notifications are a later stage.

Once a match is confirmed it is final for players; only a director edits it afterwards. Unconfirmed means not closed, with no timers.

## 6c. Invitation mode
Decided with Dan (2026-12-23 and 2026-12-24); the detail is ADR 0007 and, for how links sign people in, ADR 0008. A director invites people to a tournament by name. For each name the app makes an **individual invite link**; the director sends it from their own phone (the share sheet, or a typed number that opens Messages with the text filled in; the number is never saved). Nothing is sent from our side, and no phone number is stored. The friend opens the link, taps Join and is in the tournament as a player, with no texted code: their browser gets an anonymous session that the link binds to the invitation. Phone login is optional and later (ADR 0008); a lost phone is fixed by a new link, which moves the person to the new phone and leaves the old one empty. Someone who joined by link plays fully, reports and confirms like anyone, and can attach a verified phone later.

The director sees an invitation list: **invited** (link made), **joined** (link used), **in the tournament**, with Share, Copy, New link (for a lost phone, or an expired one) and Remove. A link works once, expires, is shown only when made, and whoever holds it can use it first. A director can also make a sign-in link for a player (Players tab), and anyone can make their own in Settings ("Sign back in"). The owner can switch all links off in Settings. The text points at the friends' guide, which leads to sign-up (the app link is `#/i/<token>`; the guide page is rack-clock's to build).

Shipped in slice 3b: the **match page** (one button per player for a rack, Undo, provisional banner, Confirm and Dispute), **My next match**, results and status on the Bracket and Matches tabs, a director's **Needs you** list (disputed and waiting-for-confirmation matches), director add or remove a rack, **Confirm as it stands**, **Reopen** with the engine's diff, the **Champion** banner and **Finish tournament**. Results refresh by polling (ADR 0010). Forfeits, deadlines, swaps and the audit view are not built.

Shipped in slice 4: the **Director** tab (a player withdraws, a match is a forfeit, put a player in a place, replace a player, change a match's length, set a deadline, add a co-director), each showing the engine's diff before it is saved; the list of changes made, each with a **take back** that also shows its diff; **overdue** matches in Needs you; and the **Audit** tab, open to everyone in the tournament (ADR 0012). Not built: format changes after start.

Shipped in slice 5a: **round robin** (ADR 0014): the create form's Format choice, the **Table** tab, Matches by round, the **Winner** banner once every match is complete and first place is not level, and the **tiebreak** tool in the Director tab (a game or a coin flip, with the order of the tied entries), shown with its diff, in the Table, in the take-back list and in the Audit tab. Not built: other formats beyond single elimination and round robin.

Shipped in slice 5b: **double elimination** (ADR 0015): the create form's Format choice (later-round, losers-round and grand-final lengths, and the second-grand-final switch, on to start with), and the Bracket tab in sections: Winners bracket, Losers bracket and Championship (the grand final, and its reset once the engine calls for it). Matches, next match, play, Needs you, the director tools, Audit and Finish work on its match ids as before; the Champion banner waits for the grand final (and the reset if played).

Shipped in slice 5c: **groups into a bracket** (ADR 0017): the create form's Format choice (number of groups, how many go on, single or double bracket, optional group-match length; race length required), a **Groups** tab with a table per group, a **Bracket** tab that fills when every group is done, and a seat the groups could not settle shown as open for a director (Set a slot, or a tiebreak recorded for that group). Play, Needs you, the director tools, Audit and Finish work on the engine's match ids as before; the Champion banner waits for the bracket.

Shipped in slice 6: the **buy-in ledger** (ADR 0016). The create form takes an optional buy-in in dollars (stored in cents, up to $10000; a director can change it while the tournament is a draft). On the Players tab a tournament with a buy-in shows the amount, each player's Paid or Owes with who marked it and when, a summary (collected of expected, prize pool = buy-ins collected) and, to the director in Director mode, Mark paid and Mark unpaid. A player sees only their own status; the ledger, the totals and the Audit entries for marks are for directors. The Start confirm step warns "N of M have not paid" and still lets the director start. A tournament with no buy-in shows no money anywhere.

## 7. Director powers
Set any score or winner, void or reopen a match, swap or replace a player, withdraw or forfeit, move a slot, change deadlines, change format settings after start (with the diff), mark buy-in payments, resolve disputes, add co-directors, invite people with personal links they send from their own phone (section 6c). Every action writes an audit entry (who, when, old, new). Before saving a change that affects later matches, the director sees a diff of what changes. The engine never rejects a director's input.

## 8. Screens
**Look (ADR 0011):** the same felt-night tokens and parts-bin components as rack-clock. Tournament mode is an accent and a header band on top, not a second palette. The match page becomes the shared `pb-match-table` once parts-bin releases it; the clock uses the same component for its own table.

Sign-in (a name as a guest while the owner has guests on, or a personal link; the phone form only if switched on later; ADR 0009). Header with Player | Director switch. Tabs: **Bracket** (winners, losers and grand final sections for double elimination; for groups into a bracket, a **Groups** tab with a table per group and a Bracket tab for the knockout; or **Table** for round robin: played, wins, losses, games, game difference and place, with ties marked and any recorded tiebreak noted), **Matches** (every pairing, by round), **Players**, **Rules**. Next-match card with Play now. On a match page a player can paste a result from the clock (and, once the clock is ready, open the match in it). Report, confirm, dispute. **Needs you** (director). Edit with diff and **audit** view. Spectator view by link (no sign-in, no numbers). Settings (name, hide my number, Sign back in, the owner's guest and link switches). **Invite** tab (director) and the page `#/i/<token>` that an invite link opens.

Shipped in the app shell: sign-in, the header switch (shown only to director-capable people and the owner, remembered per device), hash routes `#/`, `#/t/<id>/<tab>`, `#/settings`, `#/signin`, tournament tabs, Players with numbers only where `visible_phone` returns them, and Settings (name, hide my number). Guests browse read-only. The page runs under a content-security policy (`vite.config.ts`).

Shipped in slice 3a: **create** (`#/new`, Director mode: name, race length with no default, optional later-round lengths, third-place match; stored as `settings` `{ v: 1, config }` in the engine's own shape), **join** while a tournament is a draft, a director's **add player** and **Start** (with a confirm step; `start_tournament` keeps earned seeds first, draws the rest at random, writes the seeds once and audits the order), and the **Bracket** and **Matches** tabs, derived by `bracket-engine` from the entries with nothing stored. A single-elimination field of 2 or more works; byes come from the engine. Results come in 3b.

## 9. Privacy, abuse limits and cost
Phone numbers: ADR 0004; invite links and names (director-only, deleted when the tournament finishes): ADR 0007. Login limits: ADR 0003; link sign-in and its switch: ADR 0008. Buy-in ledger shows owed, paid and who marked it and when; a tournament with no buy-in shows no money UI at all; who has paid is visible to directors and, for their own entry, to each player; every mark is audited (ADR 0016). Hosting and free-plan limits: ADR 0002. Notification texts later need US carrier registration (10DLC or toll-free verification) and STOP handling; plan for the lead time before building.

## 10. Slice plan
0. **Docs and scaffold** (this PR).
1. **Backend foundation:** `supabase/` migrations, row-level security, phone login with Turnstile and limits, keep-alive, local tests, deploy to the free address. Needs Dan's accounts (`docs/dan-setup-steps.md`).
2. **App shell:** sign-in, header switch, tabs, spectator view. Needs `bracket-engine` 0.1.
3. **Single elimination end to end**, in two PRs. **3a (shipped):** create tournament, entries, start, derived bracket and match list. **3b (shipped):** next-match card, report, confirm, dispute, reopen and finish, with `pool-match` in an in-app scorer. The clock's match mode joins by link (ADR 0019): the app side (check and `report_series`) is built, the clock side is rack-clock's.
4. **Director tools (shipped):** Needs you, edits with diff, audit view (ADR 0012).
5. **Round robin (shipped, 5a):** create it, the Table tab, all of play and director tools unchanged, and the tiebreak override (ADR 0014). **Double elimination (shipped, 5b):** create it, the sectioned Bracket tab, the rest unchanged (ADR 0015). **Groups into a bracket (shipped, 5c):** create it, a table per group, the knockout bracket, open seats for ties, the rest unchanged (ADR 0017). Then second chance; deadlines.
6. **Buy-in ledger (shipped, ADR 0016):** an optional amount at creation, a director marks each player paid or unpaid, the Players tab shows owed, paid, who marked it and when, and the prize pool is the buy-ins collected. Records only; no payments, no payout splits. Text notifications come last.
7. **Play now on the clock (ADR 0019):** this repo's side is built (result check, paste box, `report_series`); the clock's loader and Send result are rack-clock's; the Open-in-clock button turns on with `VITE_CLOCK_URL`.
First thing the friends can try: slices 1 to 4.

## 11. Open questions for Dan
Answered by Dan on 2026-12-23 are folded into the sections above (reporting, breaks, seeding, tiebreak match, race length, scope). Answered on 2026-12-28: **round-robin ties.** Wins, then head-to-head, then game difference, and a tie still level is broken by a game or a coin flip; the director records which and who comes out ahead. No other tiebreak rule (ADR 0014). This replaces the earlier "tiebreak match" wording in §2. Still open:
- **Groups into a bracket** (ADR 0017), all proposed defaults for Dan to confirm: 2 groups, 2 going on, single elimination; same-group rematches in the first bracket round not avoided; a tie across groups goes by group order; the bracket fills only when every group is done; everyone out in the groups shares the place below the qualifiers; a tiebreak fills the engine's open seat without re-ranking other seeds; group matches use the bracket's length unless set.
- **Grand-final reset** (double elimination): built as ON by default, with a switch at creation (ADR 0015); Dan to confirm that a second grand final is played when the losers-bracket player wins the first.
- **Forfeit** as a flagged win excluded from game difference: suggested default; Dan to confirm.
- Number visibility default (visible within a shared tournament unless hidden) and guests watching by link: defaults in use; Dan to confirm.
- Who may see the audit log: default everyone in the tournament.
- Invitations are deleted when the tournament finishes (default; Dan to confirm). A reissued link moves the old entry to the new account.
- The friends' guide page that the invitation links to, and its hand-off to `#/i/<token>`: its shape is for the guide (rack-clock) to decide; the app works either way.
- Link sign-in (ADR 0008) lets a director become a player in their tournament (logged); Dan to confirm, or make it owner-only.
- Anonymous sessions may be wiped by iPhone Safari after about a week away; to check on a real phone. Self-made sign-in links and Add to Home Screen are the mitigation.
- **Buy-in ledger (ADR 0016), answered 2026-12-28:** US dollars only; paid status for directors and each player's own; no refunds (a withdrawn player's money stays in the pot); the prize pool is the buy-ins collected; no payment handle. Still open: should the amount also be changeable after the start? Draft-only for now.
- **Play now on the clock (ADR 0019), answered 2026-12-29:** nobody needs to settle who breaks rack 1 (the players work it out; the payload carries no first breaker); the clock's undo may reopen a finished match before the result is sent; the clock never shows a confirm button; rack-clock's "no `#m=` link" is reversed for this payload, with its own ADR weighing why and how it fits the clock's other ways of moving a match (ADR 0007's session link); racks from the in-app scorer and the clock are not mixed for one match (the second sender is refused, the director fixes it).
- Guest sign-in (ADR 0009) is open to anyone with the address while the owner switch is on; Dan to confirm the cap of 100 guests and whether guests should be removable by the owner in bulk.
