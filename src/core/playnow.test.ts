import { describe, expect, it } from 'vitest';
import { checkBack, encodeOut, parseBack, toCode } from './playnow.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'aaaaaaaa-0000-4000-8000-000000000002';
const id = (n: number) => `dddddddd-0000-4000-8000-${String(n).padStart(12, '0')}`;
const m = { key: 'R1M1', entryA: A, entryB: B, raceTo: 2 };
const back = (racks: { n: number; w: string }[], match = 'R1M1') =>
  toCode({ v: 1, match, racks: racks.map((r) => ({ id: id(r.n), rack: r.n, winner: r.w })) });

describe('parseBack', () => {
  it('reads a bare code and a pasted link', () => {
    const code = back([{ n: 1, w: A }]);
    expect(parseBack(code).ok).toBe(true);
    expect(parseBack(`  https://x.example/app/#/t/abc/match/R1M1/r/${code}\n`).ok).toBe(true);
  });
  it('refuses junk, other versions and malformed racks without throwing', () => {
    expect(parseBack('').ok).toBe(false);
    expect(parseBack('!!!').ok).toBe(false);
    expect(parseBack('e30').ok).toBe(false); // {}
    expect(parseBack(toCode({ v: 2, match: 'x', racks: [] })).ok).toBe(false);
    expect(parseBack(toCode({ v: 1, match: 'x', racks: [] })).ok).toBe(false);
    expect(
      parseBack(toCode({ v: 1, match: 'x', racks: [{ id: 'nope', rack: 1, winner: A }] })).ok,
    ).toBe(false);
    expect(parseBack('a'.repeat(40_000)).ok).toBe(false);
  });
});

describe('checkBack', () => {
  const ok = (text: string) => {
    const p = parseBack(text);
    if (!p.ok) throw new Error(p.reason);
    return p.back;
  };
  it('accepts a part-played and a finished series', () => {
    expect(checkBack(ok(back([{ n: 1, w: A }])), m).ok).toBe(true);
    expect(
      checkBack(
        ok(
          back([
            { n: 1, w: A },
            { n: 2, w: B },
            { n: 3, w: A },
          ]),
        ),
        m,
      ).ok,
    ).toBe(true);
  });
  it('refuses another match, a stranger, a series past the win and gaps', () => {
    expect(checkBack(ok(back([{ n: 1, w: A }], 'R1M2')), m).ok).toBe(false);
    expect(checkBack(ok(back([{ n: 1, w: 'zzz' }])), m).ok).toBe(false);
    expect(
      checkBack(
        ok(
          back([
            { n: 1, w: A },
            { n: 2, w: A },
            { n: 3, w: B },
          ]),
        ),
        m,
      ).ok,
    ).toBe(false);
    expect(checkBack(ok(back([{ n: 2, w: A }])), m).ok).toBe(false);
  });
  it('refuses a repeated rack id', () => {
    const dup = toCode({
      v: 1,
      match: 'R1M1',
      racks: [
        { id: id(1), rack: 1, winner: A },
        { id: id(1), rack: 2, winner: B },
      ],
    });
    expect(checkBack(ok(dup), m).ok).toBe(false);
  });
});

describe('encodeOut', () => {
  it('carries names, race length and the way back, and no secret field', () => {
    const s = encodeOut({
      match: 'R1M1',
      players: [
        { id: A, name: 'Ann' },
        { id: B, name: 'Bo' },
      ],
      raceTo: 3,
      returnTo: 'https://app.example/#/t/x/match/R1M1',
    });
    expect(s.startsWith('pm=')).toBe(true);
    const b64 = s.slice(3).replace(/-/g, '+').replace(/_/g, '/');
    const p = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as Record<
      string,
      unknown
    >;
    expect(p).toMatchObject({ v: 1, match: 'R1M1', raceTo: 3 });
    expect(Object.keys(p).sort()).toEqual(['match', 'players', 'raceTo', 'returnTo', 'v']);
  });
});
