# ADR-0004: Phone numbers are private by default and enforced by the database

- Status: accepted
- Date: 2026-12-23

## Context
Phone numbers are the login and personal data. The group wants to see who is who and message each other; some people will not want their number shown to everyone. The project is public and built in the open.

## Options considered
1. **Never show numbers; show names only.** Safest, but friends can't reach each other, and directors need to.
2. **Show numbers to everyone signed in.** Simple, but no choice for the person.
3. **Visible within a shared tournament unless the person hides theirs; directors always; guests never.**

## Decision
Option 3.
- A signed-in person sees the numbers of people in the same tournament, unless that person has chosen to hide theirs. Default is visible within a shared tournament.
- A tournament's directors (and the owner) always see the numbers of its entrants, including hidden ones. A hidden number is hidden from other players only.
- Guests never see numbers.
- Enforcement is in the database: numbers are not in the public tables; reads go through a view or function under row-level security that applies these rules. The client never relies on hiding a field.
- Numbers never appear in logs, URLs, error messages, analytics, the repository, test fixtures or PR text. Tests, seed data and demos use Supabase's test numbers or clearly fake ones.
- Display name is separate and always visible; it is what the bracket shows.

## Why
Privacy by default for the person, with the practical access directors need to run an event. Doing it in the database means a client bug cannot leak numbers.

## Consequences
- Row-level-security tests must prove: a guest sees none; a player sees only same-tournament, non-hidden numbers; a director sees all entrants'; nobody writes another person's number.
- Logging code must never log request bodies from auth routes.
- A "hide my number" setting is needed in the first app slice that shows numbers.
- If a text-notification feature arrives, consent and opt-out need their own ADR.
