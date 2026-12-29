/**
 * Display names (ADR 0020). Names are not unique on purpose (ADR 0009: friends share first names),
 * so the check for "someone already uses this" is only ever a hint, never a reason to refuse.
 */

export const MAX_NAME = 40;

/** Trimmed name, or null when it is blank, too long, or has control characters. Same rule as the database. */
export function cleanName(text: string): string | null {
  const n = text.replace(/^\s+|\s+$/g, '');
  // eslint-disable-next-line no-control-regex
  if (n.length < 1 || n.length > MAX_NAME || /[\u0000-\u001f\u007f-\u009f]/.test(n)) return null;
  return n;
}

/** The same name for a person's eye: case and runs of spaces do not count. */
export function sameName(a: string, b: string): boolean {
  const key = (s: string): string => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  return key(a) !== '' && key(a) === key(b);
}

/** True when any of `others` shares `name`. */
export function nameInUse(name: string, others: readonly string[]): boolean {
  return others.some((o) => sameName(name, o));
}

export const NAME_HINT = 'Someone here already uses this name. That is fine; a nickname can help.';
