import type {
  DoubleEliminationConfig,
  GroupsConfig,
  RoundRobinConfig,
  SingleEliminationConfig,
} from '@djwirzz/bracket-engine';

export type FormatChoice =
  'single-elimination' | 'round-robin' | 'double-elimination' | 'groups-to-bracket';

export type EngineConfig =
  SingleEliminationConfig | RoundRobinConfig | DoubleEliminationConfig | GroupsConfig;

/** What the create form collects, as typed. Race length has no default (spec §6a). */
export interface CreateForm {
  name: string;
  /** Single elimination unless said otherwise. */
  format?: FormatChoice;
  raceTo: string;
  /** Optional, like `3=7, 4=9`: a different race length for later rounds. */
  byRound: string;
  thirdPlace: boolean;
  /** Double elimination: like `byRound`, for the losers bracket. */
  losersByRound?: string;
  /** Double elimination: the grand final's length; empty means the winners final's. */
  grandFinalRaceTo?: string;
  /** Double elimination: play a second grand final if the losers-bracket player wins the first. */
  grandFinalReset?: boolean;
  /** Groups into a bracket (ADR 0017): how many groups; proposed 2. */
  groups?: string;
  /** Groups into a bracket: how many from each group go on; proposed 2. */
  advance?: string;
  /** Groups into a bracket: the knockout is single elimination unless this says otherwise. */
  bracket?: 'single-elimination' | 'double-elimination';
  /** Groups into a bracket: length of group matches; empty means the same as the bracket's. */
  groupRaceTo?: string;
}

/** The stored settings (`v: 1`): the engine's config, kept as the engine defines it. */
export interface Settings {
  v: 1;
  config: EngineConfig;
}

export type Built = { ok: true; name: string; settings: Settings } | { ok: false; error: string };

const whole = (text: string): number | null => {
  const t = text.trim();
  return /^[1-9][0-9]{0,2}$/.test(t) ? Number(t) : null;
};

/** Limits the app sets on the groups form; the engine caps groups at the number of players. */
export const MAX_GROUPS = 8;
export const MAX_ADVANCE = 8;

const LENGTHS_ERROR = 'Write later rounds like 3=7, 4=9 (round, then games), or leave it empty.';

/** `3=7, 4=9` into round to games; empty is none, anything else is null. */
function parseLengths(text: string): Record<number, number> | null {
  const out: Record<number, number> = {};
  for (const part of text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const m = /^([0-9]+)\s*=\s*([0-9]+)$/.exec(part);
    const round = m?.[1] === undefined ? null : whole(m[1]);
    const length = m?.[2] === undefined ? null : whole(m[2]);
    if (round === null || length === null) return null;
    out[round] = length;
  }
  return out;
}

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
  const parsed = parseLengths(form.byRound);
  if (parsed === null) return { ok: false, error: LENGTHS_ERROR };
  const raceToByRound = parsed;
  const byRound = Object.keys(raceToByRound).length > 0 ? { raceToByRound } : {};
  if (form.format === 'groups-to-bracket') {
    const groups = whole(form.groups ?? '');
    const advance = whole(form.advance ?? '');
    if (groups === null || groups < 2 || groups > MAX_GROUPS) {
      return { ok: false, error: `Choose 2 to ${String(MAX_GROUPS)} groups.` };
    }
    if (advance === null || advance > MAX_ADVANCE) {
      return {
        ok: false,
        error: `Choose how many from each group go on to the bracket (1 to ${String(MAX_ADVANCE)}).`,
      };
    }
    const gText = (form.groupRaceTo ?? '').trim();
    const groupLength = gText === '' ? undefined : whole(gText);
    if (groupLength === null) {
      return {
        ok: false,
        error: 'Write the group match length as a whole number, or leave it empty.',
      };
    }
    const double = form.bracket === 'double-elimination';
    const losers = double ? parseLengths(form.losersByRound ?? '') : {};
    if (losers === null) return { ok: false, error: LENGTHS_ERROR };
    const gfText = (form.grandFinalRaceTo ?? '').trim();
    const gf = !double || gfText === '' ? undefined : whole(gfText);
    if (gf === null) {
      return {
        ok: false,
        error: 'Write the grand final length as a whole number, or leave it empty.',
      };
    }
    const config: GroupsConfig = {
      format: 'groups-to-bracket',
      groups,
      advance,
      raceTo,
      ...(double ? { bracket: 'double-elimination' as const } : {}),
      ...(groupLength === undefined ? {} : { raceToGroup: groupLength }),
      ...byRound,
      ...(Object.keys(losers).length > 0 ? { raceToByLosersRound: losers } : {}),
      ...(gf === undefined ? {} : { raceToGrandFinal: gf }),
      ...(double && form.grandFinalReset === false ? { grandFinalReset: false } : {}),
      ...(!double && form.thirdPlace ? { thirdPlaceMatch: true } : {}),
    };
    return { ok: true, name, settings: { v: 1, config } };
  }
  if (form.format === 'double-elimination') {
    const losers = parseLengths(form.losersByRound ?? '');
    if (losers === null) return { ok: false, error: LENGTHS_ERROR };
    const gfText = (form.grandFinalRaceTo ?? '').trim();
    const gf = gfText === '' ? undefined : whole(gfText);
    if (gf === null) {
      return {
        ok: false,
        error: 'Write the grand final length as a whole number, or leave it empty.',
      };
    }
    const config: DoubleEliminationConfig = {
      format: 'double-elimination',
      raceTo,
      ...byRound,
      ...(Object.keys(losers).length > 0 ? { raceToByLosersRound: losers } : {}),
      ...(gf === undefined ? {} : { raceToGrandFinal: gf }),
      // The engine plays the reset unless told not to, so only "off" is stored (spec section 11).
      ...(form.grandFinalReset === false ? { grandFinalReset: false } : {}),
    };
    return { ok: true, name, settings: { v: 1, config } };
  }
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
    (c['format'] !== 'single-elimination' &&
      c['format'] !== 'round-robin' &&
      c['format'] !== 'double-elimination' &&
      c['format'] !== 'groups-to-bracket') ||
    typeof c['raceTo'] !== 'number'
  ) {
    return null;
  }
  if (
    c['format'] === 'groups-to-bracket' &&
    (typeof c['groups'] !== 'number' || typeof c['advance'] !== 'number')
  ) {
    return null;
  }
  return { v: 1, config: config as EngineConfig };
}
