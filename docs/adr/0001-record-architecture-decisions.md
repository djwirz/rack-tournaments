# ADR-0001: Record architecture decisions

- Status: accepted
- Date: 2026-12-23

## Context
rack-tournaments is built in the open with Claude Code. Decisions made in chat are lost; decisions made silently in code are hard to review or explain later.

## Options considered
1. **ADRs in the repo**, reviewed in pull requests like code.
2. **Decisions in PR descriptions only.** No extra files, but scattered and hard to find once merged.
3. **A single design doc kept up to date.** One place to read, but the history of why things changed is lost.

## Decision
ADRs in `docs/adr/`, numbered in order, in this format (the same as in rack-clock).

## Why
The PR is where a decision is debated, and merging is the acceptance, so an ADR is written as `accepted` in the PR that adds it.

## Consequences
- A merged ADR is not rewritten. To change a decision, a new ADR supersedes it and the old one is marked "superseded by ADR-n". Typos and broken links can be fixed in place.
- Only decisions that would be expensive to reverse get one; trivial choices don't.
