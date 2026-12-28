/**
 * The buy-in ledger (ADR 0016). The database keeps raw facts: an optional amount in cents on the
 * tournament, and a mark per entry. Everything here is derived. The app records; it never moves money.
 */

/** Largest buy-in the database accepts, in cents (10000 dollars). */
export const MAX_BUY_IN_CENTS = 1_000_000;

export type ParsedBuyIn = { ok: true; cents: number | null } | { ok: false; error: string };

/** What the create form collects: empty means no buy-in. Dollars, with up to two decimals. */
export function parseBuyIn(input: string): ParsedBuyIn {
  const t = input.trim().replace(/^\$\s*/, '');
  if (t === '') return { ok: true, cents: null };
  const m = /^([0-9]{1,5})(?:\.([0-9]{1,2}))?$/.exec(t);
  const dollars = m?.[1];
  if (dollars === undefined) {
    return {
      ok: false,
      error: 'Write the buy-in in dollars, like 10 or 12.50, or leave it empty.',
    };
  }
  const cents = Number(dollars) * 100 + Number((m?.[2] ?? '').padEnd(2, '0'));
  if (cents < 1 || cents > MAX_BUY_IN_CENTS) {
    return { ok: false, error: 'The buy-in must be more than nothing and at most $10000.' };
  }
  return { ok: true, cents };
}

/** US dollars, whole amounts without cents: 1000 is $10, 1250 is $12.50. */
export function formatMoney(cents: number): string {
  const dollars = Math.trunc(cents / 100);
  const rest = cents % 100;
  return rest === 0
    ? `$${String(dollars)}`
    : `$${String(dollars)}.${String(rest).padStart(2, '0')}`;
}

/** A mark as stored. No mark means owed. */
export interface MarkRow {
  entryId: string;
  paid: boolean;
  /** Profile id of the director who last marked it. */
  markedBy: string;
  markedAt: string;
}

export interface LedgerEntry {
  id: string;
  withdrawn: boolean;
}

/**
 * paid: marked paid. owed: should pay and has not. none: withdrew without paying, so owes nothing
 * (any refund is outside the app).
 */
export type LedgerStatus = 'paid' | 'owed' | 'none';

export interface LedgerLine {
  entryId: string;
  status: LedgerStatus;
  /** Set when a director has marked this entry (paid or back to unpaid). */
  markedBy: string | null;
  markedAt: string | null;
}

export interface Ledger {
  lines: LedgerLine[];
  paidCount: number;
  owedCount: number;
  collectedCents: number;
  owedCents: number;
  /** What everyone who is in or has paid should put in. */
  expectedCents: number;
  /** The prize pool is the buy-ins collected, nothing more (no splits, ADR 0016). */
  prizePoolCents: number;
}

/** Totals from the raw facts; computed here, never stored. */
export function buildLedger(
  buyInCents: number,
  entries: readonly LedgerEntry[],
  marks: readonly MarkRow[],
): Ledger {
  const byEntry = new Map(marks.map((m) => [m.entryId, m]));
  const lines: LedgerLine[] = entries.map((e) => {
    const m = byEntry.get(e.id);
    const paid = m?.paid === true;
    const status: LedgerStatus = paid ? 'paid' : e.withdrawn ? 'none' : 'owed';
    return { entryId: e.id, status, markedBy: m?.markedBy ?? null, markedAt: m?.markedAt ?? null };
  });
  const paidCount = lines.filter((l) => l.status === 'paid').length;
  const owedCount = lines.filter((l) => l.status === 'owed').length;
  return {
    lines,
    paidCount,
    owedCount,
    collectedCents: paidCount * buyInCents,
    owedCents: owedCount * buyInCents,
    expectedCents: (paidCount + owedCount) * buyInCents,
    prizePoolCents: paidCount * buyInCents,
  };
}
