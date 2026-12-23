export type PhoneResult = { ok: true; e164: string } | { ok: false; reason: 'empty' | 'invalid' };

/**
 * US numbers only (ADR 0003). Accepts what people type ("(555) 555-0101", "1 555 555 0101") and
 * returns +1XXXXXXXXXX. Area code and exchange must start with 2 to 9.
 */
export function normalizeUsPhone(input: string): PhoneResult {
  let digits = input.replace(/\D/g, '');
  if (digits === '') return { ok: false, reason: 'empty' };
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return { ok: false, reason: 'invalid' };
  return { ok: true, e164: `+1${digits}` };
}

/** Shows digits from the database ("15555550101") as "(555) 555-0101". Anything else comes back as is. */
export function formatPhone(digits: string): string {
  const d = digits.replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  if (ten.length !== 10) return digits;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}
