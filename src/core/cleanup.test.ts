import { describe, expect, it } from 'vitest';
import { abandonedSummary } from './cleanup.ts';

describe('abandonedSummary', () => {
  it('says so when there is nothing to remove', () => {
    expect(abandonedSummary(0)).toBe('No guest accounts have been unused for 30 days.');
  });
  it('handles one and many', () => {
    expect(abandonedSummary(1)).toBe(
      '1 guest account has been unused for 30 days and is in no tournament.',
    );
    expect(abandonedSummary(12, 45)).toBe(
      '12 guest accounts have been unused for 45 days and are in no tournament.',
    );
  });
});
