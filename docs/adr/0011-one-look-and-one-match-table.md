# ADR-0011: One look (felt-night and parts-bin) and one match table for both apps

- Status: accepted
- Date: 2026-12-28

## Context
rack-clock is dark felt, built on `@djwirzz/tokens` (felt-night) and `@djwirzz/components` (its ADR 0013). This app was a light, hand-styled shell, and slice 3b added a second match screen that repeats the clock's. Dan wants the clock to work alone and also to be the interface for a tournament match, with an obvious tournament mode, and the two projects to look like one product.

Constraints: the clock never learns about tournaments (it depends only on `pool-match`); each repo changes only through its own sessions; tournament screens have more than a match (bracket, players, director tools).

## Options considered
1. **Embed the clock in this app** (iframe or a shared page). Cross-origin and offline problems, and the clock would need to know about tournaments.
2. **Restyle only.** Matching colours, still two match screens that drift.
3. **One match table component in parts-bin, two hosts.** The clock feeds it from its local session; this app feeds it from the database. Tournament mode is a header band and an accent token on top of felt-night.

## Decision
Option 3, in this order.
- **Look:** this app uses `@djwirzz/tokens` felt-night and `@djwirzz/components`, both exact-pinned, in place of its own colours. Tournament mode is **felt-night plus an accent and a header band**, not a second palette; the accent is a token layer in parts-bin (`data-mode="tournament"`), requested there.
- **Match table:** the scoring surface (two halves, big score, "won this rack" per player, undo, provisional banner) becomes a parts-bin component `pb-match-table` that takes plain props (names, score, race-to, status, who breaks, who may act) and emits events (`rack-won`, `undo`, `confirm`, `dispute`). It holds no rules; `pool-match` computes what the host passes in. Whether it is one element or a half plus a layout is parts-bin's call.
- **Hosts:** the clock keeps its local session and offline behaviour. This app maps `deriveMatches` to the props and the events to `report_rack`, `void_rack`, `confirm_match` and `dispute_match`, and adds the tournament band (round, opponent, race length, director tools).
- **Ownership:** parts-bin builds the component and token layer; rack-clock adopts it in its slice 9f; this repo adopts what exists now (tokens, `pb-button`) and switches its match page to `pb-match-table` when released. This repo does not edit the other two; hand-over notes carry the brief.
- ADR 0010 stands: scoring stays in this app's own page, and the clock may later open for a match through sync. Both write the same facts.

## Why
One screen for the one thing both apps do at the table, one palette, no clock changes needed for tournaments to work.

## Consequences
- Until `pb-match-table` is released, `src/ui/match.ts` stays as a restyled stand-in.
- This app now depends on two more of our own 0.x prototype packages: bumps need a changelog read and a full check run.
- The size of the bundle rises with the components; each PR states the number.
