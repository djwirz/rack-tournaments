import { describe, expect, it } from 'vitest';
import { title } from './app.ts';

describe('scaffold', () => {
  it('has a title', () => {
    expect(title).toBe('rack-tournaments');
  });
});
