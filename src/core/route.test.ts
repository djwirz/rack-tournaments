import { describe, expect, it } from 'vitest';
import { formatRoute, parseRoute } from './route.ts';

const id = '11111111-2222-4333-8444-555555555555';

describe('routes', () => {
  it('parses the pages', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#/')).toEqual({ name: 'home' });
    expect(parseRoute('#/signin')).toEqual({ name: 'signin' });
    expect(parseRoute('#/settings')).toEqual({ name: 'settings' });
    expect(parseRoute('#/new')).toEqual({ name: 'new' });
    expect(parseRoute(`#/t/${id}`)).toEqual({ name: 'tournament', id, tab: 'bracket' });
    expect(parseRoute(`#/t/${id}/players`)).toEqual({ name: 'tournament', id, tab: 'players' });
  });
  it('falls back for unknown tabs and ids', () => {
    expect(parseRoute(`#/t/${id}/nope`)).toEqual({ name: 'tournament', id, tab: 'bracket' });
    expect(parseRoute('#/t/not-an-id/players')).toEqual({ name: 'home' });
    expect(parseRoute('#/elsewhere')).toEqual({ name: 'home' });
  });
  it('round-trips', () => {
    const route = { name: 'tournament', id, tab: 'rules' } as const;
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });
});
