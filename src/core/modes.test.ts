import { describe, expect, it } from 'vitest';
import { availableModes, resolveMode } from './modes.ts';

const none = { is_director_capable: false, is_owner: false };

describe('availableModes', () => {
  it('offers only Player to guests and players', () => {
    expect(availableModes(null)).toEqual(['player']);
    expect(availableModes(none)).toEqual(['player']);
  });
  it('offers the switch to director-capable people and the owner', () => {
    expect(availableModes({ ...none, is_director_capable: true })).toEqual(['player', 'director']);
    expect(availableModes({ ...none, is_owner: true })).toEqual(['player', 'director']);
  });
});

describe('resolveMode', () => {
  it('lands as a Player by default', () => {
    expect(resolveMode(null, ['player', 'director'])).toBe('player');
    expect(resolveMode('nonsense', ['player', 'director'])).toBe('player');
  });
  it('keeps a remembered Director choice only while it is offered', () => {
    expect(resolveMode('director', ['player', 'director'])).toBe('director');
    expect(resolveMode('director', ['player'])).toBe('player');
  });
});
