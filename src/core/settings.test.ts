import { describe, expect, it } from 'vitest';
import { buildSettings, readSettings } from './settings.ts';

const form = { name: 'Friday Eights', raceTo: '5', byRound: '', thirdPlace: false };

describe('buildSettings', () => {
  it('builds the engine config with the race length the director chose', () => {
    const r = buildSettings(form);
    expect(r).toEqual({
      ok: true,
      name: 'Friday Eights',
      settings: { v: 1, config: { format: 'single-elimination', raceTo: 5 } },
    });
  });

  it('has no default race length', () => {
    expect(buildSettings({ ...form, raceTo: '' }).ok).toBe(false);
    expect(buildSettings({ ...form, raceTo: '0' }).ok).toBe(false);
    expect(buildSettings({ ...form, raceTo: '4.5' }).ok).toBe(false);
  });

  it('needs a name', () => {
    expect(buildSettings({ ...form, name: '   ' }).ok).toBe(false);
    expect(buildSettings({ ...form, name: 'x'.repeat(81) }).ok).toBe(false);
  });

  it('reads later-round lengths and the third-place match', () => {
    const r = buildSettings({ ...form, byRound: '3=7, 4 = 9', thirdPlace: true });
    expect(r.ok && r.settings.config).toEqual({
      format: 'single-elimination',
      raceTo: 5,
      raceToByRound: { 3: 7, 4: 9 },
      thirdPlaceMatch: true,
    });
  });

  it('rejects a later-round list it cannot read', () => {
    expect(buildSettings({ ...form, byRound: 'seven' }).ok).toBe(false);
    expect(buildSettings({ ...form, byRound: '3=0' }).ok).toBe(false);
  });
});

describe('readSettings', () => {
  it('round-trips what buildSettings stores', () => {
    const r = buildSettings(form);
    expect(r.ok && readSettings(r.settings as unknown as Record<string, unknown>)).toEqual(
      r.ok && r.settings,
    );
  });

  it('returns null for another version or shape', () => {
    expect(readSettings({ v: 2 })).toBeNull();
    expect(readSettings({ v: 1 })).toBeNull();
    expect(readSettings({ v: 1, config: { format: 'double-elimination', raceTo: 3 } })).toBeNull();
  });
});
