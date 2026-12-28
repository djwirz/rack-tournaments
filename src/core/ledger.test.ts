import { describe, expect, it } from 'vitest';
import { auditLines } from './audit.ts';
import { buildLedger, formatMoney, parseBuyIn } from './ledger.ts';

describe('parseBuyIn', () => {
  it('treats empty as no buy-in', () => {
    expect(parseBuyIn('')).toEqual({ ok: true, cents: null });
    expect(parseBuyIn('   ')).toEqual({ ok: true, cents: null });
  });
  it('reads dollars and cents', () => {
    expect(parseBuyIn('10')).toEqual({ ok: true, cents: 1000 });
    expect(parseBuyIn('$12.50')).toEqual({ ok: true, cents: 1250 });
    expect(parseBuyIn('$ 5.5')).toEqual({ ok: true, cents: 550 });
    expect(parseBuyIn('0.05')).toEqual({ ok: true, cents: 5 });
    expect(parseBuyIn('10000')).toEqual({ ok: true, cents: 1_000_000 });
  });
  it('refuses nothing, too much and anything that is not an amount', () => {
    for (const bad of [
      '0',
      '0.00',
      '10000.01',
      '10001',
      '-5',
      '1.234',
      '1,000',
      'ten',
      '1e3',
      '$$5',
    ]) {
      expect(parseBuyIn(bad).ok, bad).toBe(false);
    }
  });
});

describe('formatMoney', () => {
  it('drops cents only when whole', () => {
    expect(formatMoney(1000)).toBe('$10');
    expect(formatMoney(1250)).toBe('$12.50');
    expect(formatMoney(5)).toBe('$0.05');
    expect(formatMoney(1_000_000)).toBe('$10000');
  });
});

describe('buildLedger', () => {
  const entries = [
    { id: 'a', withdrawn: false },
    { id: 'b', withdrawn: false },
    { id: 'c', withdrawn: false },
    { id: 'd', withdrawn: true },
    { id: 'e', withdrawn: true },
  ];
  const marks = [
    { entryId: 'a', paid: true, markedBy: 'dir', markedAt: '2026-12-28T10:00:00Z' },
    { entryId: 'b', paid: false, markedBy: 'dir', markedAt: '2026-12-28T11:00:00Z' },
    { entryId: 'e', paid: true, markedBy: 'dir', markedAt: '2026-12-28T12:00:00Z' },
  ];
  const l = buildLedger(1250, entries, marks);

  it('owes until marked paid, and says who marked', () => {
    expect(l.lines.map((x) => x.status)).toEqual(['paid', 'owed', 'owed', 'none', 'paid']);
    expect(l.lines[0]?.markedBy).toBe('dir');
    expect(l.lines[2]?.markedBy).toBeNull();
    expect(l.lines[1]?.markedAt).toBe('2026-12-28T11:00:00Z');
  });
  it('counts and totals', () => {
    expect(l.paidCount).toBe(2);
    expect(l.owedCount).toBe(2);
    expect(l.collectedCents).toBe(2500);
    expect(l.owedCents).toBe(2500);
    expect(l.expectedCents).toBe(5000);
  });
  it('the prize pool is what was collected, and a withdrawn player who paid still counts', () => {
    expect(l.prizePoolCents).toBe(2500);
  });
  it('an empty field is nothing owed', () => {
    const e = buildLedger(1000, [], []);
    expect(e.expectedCents).toBe(0);
    expect(e.prizePoolCents).toBe(0);
  });
});

describe('audit line for a changed amount', () => {
  it('shows old and new', () => {
    const n = { match: () => 'a match', entry: () => 'a player' };
    const row = {
      id: 1,
      at: 't',
      actor: 'd',
      action: 'set_buy_in',
      old: { buyInCents: 1000 },
      new: { buyInCents: 1250 },
    };
    expect(auditLines([row], () => 'Dan', n)[0]?.what).toBe(
      'changed the buy-in from $10 to $12.50',
    );
  });
});

describe('audit line for a mark', () => {
  const n = {
    match: () => 'a match',
    entry: (id: string) => (id === 'e1' ? 'Ann' : 'a player'),
  };
  it('says who was marked and how, by names', () => {
    const rows = [
      {
        id: 1,
        at: 't',
        actor: 'd',
        action: 'buy_in_mark',
        old: { entry: 'e1', paid: false },
        new: { entry: 'e1', paid: true },
      },
      {
        id: 2,
        at: 't',
        actor: 'd',
        action: 'buy_in_mark',
        old: { entry: 'e1', paid: true },
        new: { entry: 'e1', paid: false },
      },
    ];
    const lines = auditLines(rows, () => 'Dan', n);
    expect(lines[1]?.what).toBe('marked Ann paid');
    expect(lines[0]?.what).toBe('marked Ann unpaid');
  });
});
