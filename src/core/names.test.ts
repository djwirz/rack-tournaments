import { describe, expect, it } from 'vitest';
import { cleanName, nameInUse, sameName } from './names.ts';

describe('cleanName', () => {
  it('trims and keeps a normal name', () => {
    expect(cleanName('  Ann Lee \n')).toBe('Ann Lee');
  });
  it('refuses blank, only-space and over-long names', () => {
    expect(cleanName('')).toBeNull();
    expect(cleanName('   ')).toBeNull();
    expect(cleanName(' \t\n ')).toBeNull();
    expect(cleanName('n'.repeat(41))).toBeNull();
    expect(cleanName('n'.repeat(40))).toBe('n'.repeat(40));
  });
  it('refuses control characters', () => {
    expect(cleanName('Ann\u0007')).toBeNull();
  });
});

describe('sameName and nameInUse', () => {
  it('ignores case and extra spaces', () => {
    expect(sameName('Ann  Lee', ' ann lee')).toBe(true);
    expect(sameName('Ann', 'Anna')).toBe(false);
  });
  it('never calls two blanks the same', () => {
    expect(sameName('', ' ')).toBe(false);
  });
  it('finds a shared name in a list', () => {
    expect(nameInUse('bo', ['Ann', 'Bo'])).toBe(true);
    expect(nameInUse('Cy', ['Ann', 'Bo'])).toBe(false);
  });
});
