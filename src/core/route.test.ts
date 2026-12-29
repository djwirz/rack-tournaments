import { describe, expect, it } from 'vitest';
import { formatRoute, parseRoute } from './route.ts';

const id = '11111111-2222-4333-8444-555555555555';
const token = 'ab12'.repeat(16);

describe('routes', () => {
  it('parses the pages', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#/')).toEqual({ name: 'home' });
    expect(parseRoute('#/signin')).toEqual({ name: 'signin' });
    expect(parseRoute('#/settings')).toEqual({ name: 'settings' });
    expect(parseRoute('#/new')).toEqual({ name: 'new' });
    expect(parseRoute(`#/i/${token}`)).toEqual({ name: 'claim', token });
    expect(parseRoute(`#/t/${id}/invite`)).toEqual({ name: 'tournament', id, tab: 'invite' });
    expect(parseRoute(`#/t/${id}`)).toEqual({ name: 'tournament', id, tab: 'bracket' });
    expect(parseRoute(`#/t/${id}/table`)).toEqual({ name: 'tournament', id, tab: 'table' });
    expect(parseRoute(`#/t/${id}/players`)).toEqual({ name: 'tournament', id, tab: 'players' });
  });
  it('falls back for unknown tabs and ids', () => {
    expect(parseRoute(`#/t/${id}/nope`)).toEqual({ name: 'tournament', id, tab: 'bracket' });
    expect(parseRoute('#/t/not-an-id/players')).toEqual({ name: 'home' });
    expect(parseRoute('#/elsewhere')).toEqual({ name: 'home' });
    expect(parseRoute('#/i/short')).toEqual({ name: 'home' });
  });
  it('round-trips', () => {
    const route = { name: 'tournament', id, tab: 'rules' } as const;
    expect(parseRoute(formatRoute(route))).toEqual(route);
    const claim = { name: 'claim', token } as const;
    expect(parseRoute(formatRoute(claim))).toEqual(claim);
  });
});

describe('match routes', () => {
  it('round-trips a match key, even one with odd characters', () => {
    const route = { name: 'match', id, key: 'main:2/1' } as const;
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });
  it('carries a result from the clock after /r/', () => {
    const route = { name: 'match', id, key: 'R1M1', bundle: 'abc_-9' } as const;
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });
});
