import type { Flag } from '@djwirzz/bracket-engine';
import type { Preview } from './bracket.ts';
import type { Namer } from './overrides.ts';

export interface DiffWords {
  /** What would change, one line each: places, winners, the champion. */
  lines: string[];
  /** Matches that are complete now and would not be (or would have another winner). */
  undone: string[];
  /** Things the engine noticed. Shown, never blocking (the director is never blocked). */
  warnings: string[];
}

const flagWords = (f: Flag, n: Namer): string => {
  switch (f.kind) {
    case 'duplicateEntrant':
      return `${n.match(f.match)} would have the same player on both sides.`;
    case 'unknownMatch':
      return `A stored result names a match that does not exist (${f.match}).`;
    case 'staleResult':
      return `${n.match(f.match)} has a stored result that no longer fits who is in it.`;
    case 'forfeit':
      return `${n.match(f.match)} is a forfeit.`;
  }
};

/** The engine's diff in plain words, so a director sees what saving would do. */
export function diffWords(p: Preview, n: Namer): DiffWords {
  const lines: string[] = [];
  for (const c of p.diff.changes) {
    switch (c.kind) {
      case 'slot':
        lines.push(
          `${n.match(c.match)}, place ${String(c.slot + 1)}: ${c.before ? n.entry(c.before) : 'empty'} becomes ${c.after ? n.entry(c.after) : 'empty'}`,
        );
        break;
      case 'winner':
        lines.push(
          c.after
            ? `${n.match(c.match)}: ${n.entry(c.after)} wins${c.before ? ` (was ${n.entry(c.before)})` : ''}`
            : `${n.match(c.match)}: no winner any more`,
        );
        break;
      case 'champion':
        // A round robin's winner can come from a recorded tiebreak, so it is worded below.
        if (p.after.format === 'round-robin') break;
        lines.push(
          c.after
            ? `Champion: ${n.entry(c.after)}`
            : `The champion (${c.before ? n.entry(c.before) : 'none'}) is no longer decided`,
        );
        break;
      case 'status':
        break;
    }
  }
  for (const r of p.rankChanges) {
    if (r.after !== null) {
      lines.push(
        `Table: ${n.entry(r.entry)} is in place ${String(r.after)}${r.before === null ? '' : ` (was ${String(r.before)})`}`,
      );
    }
  }
  if (p.winnerChange) {
    const { before, after } = p.winnerChange;
    lines.push(
      after
        ? `Winner: ${n.entry(after)}`
        : `The winner (${before ? n.entry(before) : 'none'}) is no longer decided`,
    );
  }
  return {
    lines,
    undone: p.diff.undone.map((k) => n.match(k)),
    warnings: p.flags.filter((f) => f.kind !== 'forfeit').map((f) => flagWords(f, n)),
  };
}
