/** An anonymous guest with no tournament and no sign-in for this many days counts as abandoned (ADR 0013). */
export const ABANDONED_DAYS = 30;

/** The owner's summary line for the old-guest section. */
export function abandonedSummary(count: number, days: number = ABANDONED_DAYS): string {
  if (count === 0) return `No guest accounts have been unused for ${String(days)} days.`;
  const unused = `been unused for ${String(days)} days`;
  return count === 1
    ? `1 guest account has ${unused} and is in no tournament.`
    : `${String(count)} guest accounts have ${unused} and are in no tournament.`;
}
