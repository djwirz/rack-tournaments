import { describe, expect, it } from 'vitest';
import { formatPhone, normalizeUsPhone } from './phone.ts';

// Fake numbers only (ADR 0004): the 555-01xx range is reserved for fiction.
describe('normalizeUsPhone', () => {
  it('accepts common ways of typing a number', () => {
    for (const typed of [
      '(555) 555-0101',
      '555-555-0101',
      '5555550101',
      '1 555 555 0101',
      '+1 555.555.0101',
    ]) {
      expect(normalizeUsPhone(typed)).toEqual({ ok: true, e164: '+15555550101' });
    }
  });
  it('rejects empty input', () => {
    expect(normalizeUsPhone('  ')).toEqual({ ok: false, reason: 'empty' });
  });
  it('rejects wrong lengths and impossible area codes or exchanges', () => {
    for (const typed of [
      '555555010',
      '55555501011',
      '0555550101',
      '1555550101',
      '5550550101',
      '+44 20 7946 0958',
    ]) {
      expect(normalizeUsPhone(typed)).toEqual({ ok: false, reason: 'invalid' });
    }
  });
});

describe('formatPhone', () => {
  it('formats database digits', () => {
    expect(formatPhone('15555550101')).toBe('(555) 555-0101');
    expect(formatPhone('5555550101')).toBe('(555) 555-0101');
  });
  it('leaves anything unexpected alone', () => {
    expect(formatPhone('123')).toBe('123');
  });
});
