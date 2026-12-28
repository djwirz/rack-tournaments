import { formatMoney } from './ledger.ts';
import { describeChange, parseOverride, type Namer } from './overrides.ts';

/** A row of the audit log as stored. Ids only: the log never holds phone numbers. */
export interface AuditRow {
  id: number;
  at: string;
  actor: string | null;
  action: string;
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
}

export interface AuditLine {
  id: number;
  at: string;
  who: string;
  what: string;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** One plain sentence per row, newest first. Anything unknown is shown by its action name. */
export function auditLines(
  rows: readonly AuditRow[],
  person: (id: string) => string,
  n: Namer,
): AuditLine[] {
  const who = (id: string | null): string => (id ? person(id) : 'The system');
  return [...rows]
    .sort((a, b) => b.id - a.id)
    .map((r) => {
      const p = r.new ?? {};
      const o = r.old ?? {};
      const match = (k: unknown): string => {
        const key = text(k);
        return key ? n.match(key) : 'a match';
      };
      let what: string;
      if (r.action.startsWith('override:')) {
        const change = parseOverride({ kind: r.action.slice('override:'.length), payload: p });
        what = change ? describeChange(change, n) : `made a change (${r.action.slice(9)})`;
      } else {
        switch (r.action) {
          case 'revert_override': {
            const change = parseOverride({ kind: text(o['kind']) ?? '', payload: o });
            what = change ? `took back: ${describeChange(change, n)}` : 'took back a change';
            break;
          }
          case 'director_set_rack':
            what = `entered rack ${String(p['rack'])} of ${match(p['match'])} for ${n.entry(text(p['winner']) ?? '')}`;
            break;
          case 'director_void_rack':
            what = `removed rack ${String(p['rack'])} of ${match(p['match'])}`;
            break;
          case 'director_confirm':
            what = `confirmed ${match(p['match'])} as it stood`;
            break;
          case 'reopen_match':
            what = `reopened ${match(o['match'])}`;
            break;
          case 'finish_tournament':
            what = 'finished the tournament';
            break;
          case 'start_tournament':
            what = 'started the tournament';
            break;
          case 'add_entry':
            what = `added ${person(text(p['person']) ?? '')} as a player`;
            break;
          case 'replace_player':
            what = `put ${person(text(p['person']) ?? '')} in place of ${person(text(o['person']) ?? '')}`;
            break;
          case 'buy_in_mark':
            what = `marked ${n.entry(text(p['entry']) ?? '')} ${p['paid'] === true ? 'paid' : 'unpaid'}`;
            break;
          case 'set_buy_in':
            what = `changed the buy-in from ${formatMoney(Number(o['buyInCents']))} to ${formatMoney(Number(p['buyInCents']))}`;
            break;
          case 'add_co_director':
            what = `made ${person(text(p['person']) ?? '')} a co-director`;
            break;
          default:
            what = r.action.replaceAll('_', ' ');
        }
      }
      return { id: r.id, at: r.at, who: who(r.actor), what };
    });
}
