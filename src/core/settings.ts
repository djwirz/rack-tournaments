import type { RoundRobinConfig, SingleEliminationConfig } from '@djwirzz/bracket-engine';

export type FormatChoice = 'single-elimination' | 'round-robin';

/** What the create form collects, as typed. Race length has no default (spec §6a). */
export interface CreateForm {
  name: string;
  /** Single elimination unless said otherwise. */
  format?: FormatChoice;
  raceTo: string;
  /** Optional, like `3=7, 4=9`: a different race length for later rounds. */
  byRound: string;
  thirdPlace: boolean;
}

/** The stored settings (`v: 1`): the engine's config, kept as the engine defines it. */
export interface Settings {
  v: 1;
  config: SingleEliminationConfig | RoundRobinConfig;
}

export type Built = { ok: true; name: string; settings: Settings } | { ok: false; error: string };

const whole = (text: string): number | null => {
  const t = text.trim();
  return /^[1-9][0-9]{0,2}$/.test(t) ? Number(t) : null;
};

/** Checks only what is the app's to check; the engine decides everything about the format. */
export function buildSettings(form: CreateForm): Built {
  const name = form.name.trim();
  if (name.length < 1 || name.length > 80) {
    return { ok: false, error: 'Give the tournament a name of up to 80 characters.' };
  }
  const raceTo = whole(form.raceTo);
  if (raceTo === null) {
    return { ok: false, error: 'Choose how many games a match is played to (a whole number).' };
  }
  const raceToByRound: Record<number, number> = {};
  for (const part of form.byRound
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const m = /^([0-9]+)\s*=\s*([0-9]+)$/.exec(part);
    const round = m?.[1] === undefined ? null : whole(m[1]);
    const length = m?.[2] === undefined ? null : whole(m[2]);
    if (round === null || length === null) {
      return {
        ok: false,
        error: 'Write later rounds like 3=7, 4=9 (round, then games), or leave it empty.',
      };
    }
    raceToByRound[round] = length;
  }
  const byRound = Object.keys(raceToByRound).length > 0 ? { raceToByRound } : {};
  if (form.format === 'round-robin') {
    const config: RoundRobinConfig = { format: 'round-robin', raceTo, ...byRound };
    return { ok: true, name, settings: { v: 1, config } };
  }
  const config: SingleEliminationConfig = {
    format: 'single-elimination',
    raceTo,
    ...byRound,
    ...(form.thirdPlace ? { thirdPlaceMatch: true } : {}),
  };
  return { ok: true, name, settings: { v: 1, config } };
}

/** Reads stored settings back; null for anything this version does not understand. */
export function readSettings(raw: Record<string, unknown>): Settings | null {
  const config = raw['config'];
  if (raw['v'] !== 1 || typeof config !== 'object' || config === null) return null;
  const c = config as Record<string, unknown>;
  if (
    (c['format'] !== 'single-elimination' && c['format'] !== 'round-robin') ||
    typeof c['raceTo'] !== 'number'
  ) {
    return null;
  }
  return { v: 1, config: config as SingleEliminationConfig | RoundRobinConfig };
}
