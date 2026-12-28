import { LitElement, html, nothing } from 'lit';
import '@djwirzz/components/button';
import {
  buildTournament,
  previewChange,
  type BracketEntry,
  type Preview,
  type Tournament,
} from '../core/bracket.ts';
import { diffWords } from '../core/diffwords.ts';
import {
  describeChange,
  parseOverride,
  type NewOverride,
  type Namer,
  type OverrideRow,
} from '../core/overrides.ts';
import { tiebreakKey, type TableRow } from '../core/table.ts';
import { readSettings, type Settings } from '../core/settings.ts';
import type { PlayerRow, RackRow, ReportRow, TournamentRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';

type Tool =
  'tiebreak' | 'withdraw' | 'forfeit' | 'slot' | 'length' | 'deadline' | 'replace' | 'codirector';

const TOOLS: { id: Tool; label: string }[] = [
  { id: 'withdraw', label: 'A player withdraws' },
  { id: 'forfeit', label: 'A match is a forfeit' },
  { id: 'slot', label: 'Put a player in a place' },
  { id: 'replace', label: 'Replace a player with someone else' },
  { id: 'length', label: 'Change a match’s length' },
  { id: 'deadline', label: 'Set a match deadline' },
  { id: 'codirector', label: 'Add a co-director' },
];

/** The Director tab: changes to a running tournament, each shown as a diff before it is saved. */
export class RtDirector extends LitElement {
  static override styles = base;
  static override properties = {
    session: { attribute: false },
    tournament: { attribute: false },
    players: { attribute: false },
    reports: { attribute: false },
    racks: { attribute: false },
    overrides: { attribute: false },
    people: { attribute: false },
    tool: { state: true },
    form: { state: true },
    busy: { state: true },
    error: { state: true },
    notice: { state: true },
    reverting: { state: true },
  };
  declare session: SessionStore;
  declare tournament: TournamentRow;
  declare players: PlayerRow[];
  declare reports: ReportRow[];
  declare racks: RackRow[];
  declare overrides: OverrideRow[];
  declare people: { id: string; name: string }[];
  declare tool: Tool;
  declare form: Record<string, string>;
  declare busy: boolean;
  declare error: string;
  declare notice: string;
  declare reverting: string;

  constructor() {
    super();
    this.players = [];
    this.reports = [];
    this.racks = [];
    this.overrides = [];
    this.people = [];
    this.tool = 'withdraw';
    this.form = {};
    this.busy = false;
    this.error = '';
    this.notice = '';
    this.reverting = '';
  }

  private get settings(): Settings | null {
    return readSettings(this.tournament.settings);
  }

  private get entries(): BracketEntry[] {
    return this.players.map((p) => ({
      id: p.id,
      personId: p.personId,
      name: p.name,
      seed: p.seed,
      withdrawn: p.withdrawn,
    }));
  }

  private built(): Tournament | null {
    const s = this.settings;
    return s
      ? buildTournament(s, this.entries, this.reports, this.racks, this.overrides, Date.now())
      : null;
  }

  private namer(t: Tournament | null): Namer {
    return {
      entry: (id) => this.players.find((p) => p.id === id)?.name ?? 'Player',
      match: (key) => {
        const c = t?.matches.get(key);
        return c ? `${c.slots[0]} vs ${c.slots[1]}` : key;
      },
    };
  }

  private set(field: string, value: string): void {
    const kept =
      field === 'group'
        ? Object.fromEntries(Object.entries(this.form).filter(([k]) => !k.startsWith('pos')))
        : this.form;
    this.form = { ...kept, [field]: value };
    this.error = '';
    this.notice = '';
  }

  private pick(tool: Tool): void {
    this.tool = tool;
    this.form = {};
    this.error = '';
    this.notice = '';
  }

  /** The change the form describes, or null while it is not complete. */
  private change(): NewOverride | null {
    const f = this.form;
    const match = f['match'] ?? '';
    switch (this.tool) {
      case 'withdraw':
        return f['entrant'] ? { kind: 'withdraw', entrant: f['entrant'] } : null;
      case 'forfeit':
        return match && f['winner'] ? { kind: 'forfeit', match, winner: f['winner'] } : null;
      case 'slot':
        return match && f['entrant'] && (f['slot'] === '0' || f['slot'] === '1')
          ? { kind: 'setSlot', match, slot: f['slot'] === '0' ? 0 : 1, entrant: f['entrant'] }
          : null;
      case 'length': {
        const n = Number(f['raceTo']);
        return match && Number.isInteger(n) && n >= 1
          ? { kind: 'setLength', match, raceTo: n }
          : null;
      }
      case 'deadline': {
        const due = f['due'] ? Date.parse(f['due']) : Number.NaN;
        return match && !Number.isNaN(due) ? { kind: 'setDeadline', match, due } : null;
      }
      case 'tiebreak': {
        const group = (f['group'] ?? '').split(',').filter(Boolean);
        const order = group.map((_, i) => f[`pos${String(i)}`] ?? '');
        const how = f['how'];
        return group.length >= 2 &&
          (how === 'game' || how === 'coin') &&
          order.every((id) => group.includes(id)) &&
          new Set(order).size === group.length
          ? { kind: 'tiebreak', entrants: order, how }
          : null;
      }
      default:
        return null;
    }
  }

  private preview(change: NewOverride | { revert: string }): Preview | null {
    const s = this.settings;
    if (!s) return null;
    return previewChange(
      s,
      this.entries,
      this.reports,
      this.racks,
      this.overrides,
      'revert' in change ? change : { add: change },
      Date.now(),
    );
  }

  private async save(work: () => Promise<void>, done: string): Promise<void> {
    this.busy = true;
    this.error = '';
    try {
      await work();
      this.notice = done;
      this.form = {};
      this.reverting = '';
      this.dispatchEvent(new CustomEvent('rt-changed', { bubbles: true, composed: true }));
    } catch (e: unknown) {
      this.error = e instanceof Error ? e.message : 'That did not work. Please try again.';
    }
    this.busy = false;
  }

  override render() {
    const t = this.built();
    if (!t || this.tournament.status === 'draft') {
      return html`<p class="muted">
        These tools work on a started tournament. Until then, add and remove players on the Players
        tab.
      </p>`;
    }
    const n = this.namer(t);
    const change = this.change();
    return html`<section aria-label="Change the tournament">
        <h2>Change the tournament</h2>
        <label for="tool">What happened?</label>
        <select
          id="tool"
          .value=${this.tool}
          @change=${(e: Event) => {
            this.pick((e.target as HTMLSelectElement).value as Tool);
          }}
        >
          ${this.tools().map(
            (x) => html`<option value=${x.id} ?selected=${this.tool === x.id}>${x.label}</option>`,
          )}
        </select>
        ${this.fields(t)}
        ${
          change
            ? this.diffPanel(this.preview(change), n, () => {
                this.addSave(change, n);
              })
            : nothing
        }
        ${this.tool === 'replace' || this.tool === 'codirector' ? this.directSave() : nothing}
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
        ${this.notice ? html`<p role="status">${this.notice}</p>` : ''}
      </section>
      ${this.list(t, n)}`;
  }

  private tools(): { id: Tool; label: string }[] {
    return this.tournament.format === 'round-robin' ||
      this.tournament.format === 'groups-to-bracket'
      ? [{ id: 'tiebreak', label: 'Break a tie (a game or a coin flip)' }, ...TOOLS]
      : TOOLS;
  }

  /** Groups of entries the engine reports with one shared place: the ties a director can settle. */
  private tiedGroups(t: Tournament): { ids: string[]; place: number; where: string }[] {
    // A round robin has one table; groups into a bracket has one per group (ADR 0017).
    const tables: { where: string; rows: TableRow[] }[] =
      t.groups.length > 0
        ? t.groups.map((g) => ({ where: `${g.title}, `, rows: g.rows }))
        : [{ where: '', rows: t.table ?? [] }];
    return tables.flatMap(({ where, rows }) => {
      const byPlace = new Map<number, string[]>();
      for (const r of rows) {
        if (r.enginePlace === null) continue;
        byPlace.set(r.enginePlace, [...(byPlace.get(r.enginePlace) ?? []), r.entry]);
      }
      return [...byPlace]
        .filter(([, ids]) => ids.length > 1)
        .map(([place, ids]) => ({ ids: ids.sort(), place, where }));
    });
  }

  private select(id: string, label: string, options: [string, string][], blank = 'Choose…') {
    return html`<label for=${id}>${label}</label>
      <select
        id=${id}
        .value=${this.form[id] ?? ''}
        @change=${(e: Event) => {
          this.set(id, (e.target as HTMLSelectElement).value);
        }}
      >
        <option value="">${blank}</option>
        ${options.map(
          ([v, text]) => html`<option value=${v} ?selected=${this.form[id] === v}>${text}</option>`,
        )}
      </select>`;
  }

  private fields(t: Tournament) {
    const players = this.players.map((p): [string, string] => [p.id, p.name]);
    const open = [...t.matches.values()].filter(
      (c) => c.play !== 'confirmed' || this.tool === 'slot',
    );
    const matches = (all = false): [string, string][] =>
      (all ? [...t.matches.values()] : open).map((c) => [c.id, `${c.slots[0]} vs ${c.slots[1]}`]);
    const sides = (key: string): [string, string][] => {
      const c = t.matches.get(key);
      return (c?.entries ?? []).flatMap((id): [string, string][] =>
        id ? [[id, this.namer(t).entry(id)]] : [],
      );
    };
    switch (this.tool) {
      case 'tiebreak': {
        const groups = this.tiedGroups(t);
        if (groups.length === 0) {
          return html`<p class="muted">
            Nobody is level in the table right now. If two players finish level on wins,
            head-to-head and games, come back here.
          </p>`;
        }
        const group = (this.form['group'] ?? '').split(',').filter(Boolean);
        const names = this.namer(t);
        return html`${this.select(
          'group',
          'Who is level?',
          groups.map((g): [string, string] => [
            g.ids.join(','),
            `${g.where}place ${String(g.place)}: ${g.ids.map((id) => names.entry(id)).join(', ')}`,
          ]),
        )}
        ${this.select('how', 'How was it settled?', [
          ['game', 'They played a game'],
          ['coin', 'A coin flip'],
        ])}
        ${group.map((_, i) =>
          this.select(
            `pos${String(i)}`,
            i === 0 ? 'Who comes out ahead?' : `Next (number ${String(i + 1)})`,
            group.map((id): [string, string] => [id, names.entry(id)]),
          ),
        )}`;
      }
      case 'withdraw':
        return this.select(
          'entrant',
          'Who is out?',
          players.filter(([id]) => !t.withdrawn.has(id)),
        );
      case 'forfeit':
        return html`${this.select('match', 'Which match?', matches())}
        ${this.select('winner', 'Who wins?', sides(this.form['match'] ?? ''))}`;
      case 'slot':
        return html`${this.select('match', 'Which match?', matches(true))}
        ${this.select('slot', 'Which place?', [
          ['0', 'First place in the match'],
          ['1', 'Second place in the match'],
        ])}
        ${this.select('entrant', 'Who goes there?', players)}`;
      case 'length':
        return html`${this.select('match', 'Which match?', matches())}
          <label for="raceTo">First to how many games?</label>
          <input
            id="raceTo"
            type="number"
            min="1"
            .value=${this.form['raceTo'] ?? ''}
            @input=${(e: Event) => {
              this.set('raceTo', (e.target as HTMLInputElement).value);
            }}
          />`;
      case 'deadline':
        return html`${this.select('match', 'Which match?', matches())}
          <label for="due">Due by</label>
          <input
            id="due"
            type="datetime-local"
            .value=${this.form['due'] ?? ''}
            @input=${(e: Event) => {
              this.set('due', (e.target as HTMLInputElement).value);
            }}
          />`;
      case 'replace':
        return html`${this.select('entry', 'Who is being replaced?', players)}
          ${this.select(
            'person',
            'Who takes their place?',
            this.people
              .filter((x) => !this.players.some((p) => p.personId === x.id))
              .map((x): [string, string] => [x.id, x.name]),
          )}
          <p class="muted">
            They keep the same place in the bracket and every match already played.
          </p>`;
      case 'codirector':
        return html`${this.select(
            'person',
            'Who?',
            this.people.map((x): [string, string] => [x.id, x.name]),
          )}
          <p class="muted">They must already be allowed to direct. Ask the owner if not.</p>`;
    }
  }

  private addSave(change: NewOverride, n: Namer) {
    void this.save(
      () => this.session.api.addOverride(this.tournament.id, change),
      `Saved: ${describeChange(change, n)}.`,
    );
  }

  private diffPanel(p: Preview | null, n: Namer, save: () => void) {
    if (!p) return nothing;
    const w = diffWords(p, n);
    return html`<div role="group" aria-label="What this would change" style="margin:1rem 0">
      <h3>What this would change</h3>
      ${
        w.lines.length === 0
          ? html`<p class="muted">Nothing in the bracket changes.</p>`
          : html`<ul>
              ${w.lines.map((l) => html`<li>${l}</li>`)}
            </ul>`
      }
      ${
        w.undone.length > 0
          ? html`<p>These finished matches would be undone:</p>
              <ul>
                ${w.undone.map((l) => html`<li>${l}</li>`)}
              </ul>`
          : nothing
      }
      ${w.warnings.map((l) => html`<p class="error" role="status">${l}</p>`)}
      <pb-button variant="primary" ?disabled=${this.busy} @click=${save}
        >Save this change</pb-button
      >
      <pb-button
        variant="secondary"
        @click=${() => {
          this.form = {};
          this.reverting = '';
        }}
        >Cancel</pb-button
      >
    </div>`;
  }

  /** Replace and co-director have no bracket diff; they save directly once chosen. */
  private directSave() {
    const f = this.form;
    if (this.tool === 'replace' && f['entry'] && f['person']) {
      const entry = f['entry'];
      const person = f['person'];
      return html`<p>
        <pb-button
          variant="primary"
          ?disabled=${this.busy}
          @click=${() => {
            void this.save(
              () => this.session.api.replacePlayer(this.tournament.id, entry, person),
              'Player replaced.',
            );
          }}
          >Replace this player</pb-button
        >
      </p>`;
    }
    if (this.tool === 'codirector' && f['person']) {
      const person = f['person'];
      return html`<p>
        <pb-button
          variant="primary"
          ?disabled=${this.busy}
          @click=${() => {
            void this.save(
              () => this.session.api.addCoDirector(this.tournament.id, person),
              'Co-director added.',
            );
          }}
          >Add co-director</pb-button
        >
      </p>`;
    }
    return nothing;
  }

  private list(t: Tournament, n: Namer) {
    const live = this.overrides.filter((o) => o.revertedAt === null);
    if (live.length === 0) return html`<p class="muted">No changes have been made.</p>`;
    return html`<section aria-label="Changes made" style="margin-top:1.5rem">
      <h2>Changes made</h2>
      <ul class="plain">
        ${live.map((o) => {
          const c = parseOverride(o);
          const words = c ? describeChange(c, n) : `${o.kind} (this version cannot read it)`;
          const idle = c?.kind === 'tiebreak' && !t.appliedTiebreaks.has(tiebreakKey(c));
          return html`<li class="card">
            ${words}${idle ? html` <span class="muted">(not in effect now)</span>` : ''}
            ${
              this.reverting === o.id
                ? this.diffPanel(this.preview({ revert: o.id }), n, () => {
                    void this.save(
                      () => this.session.api.revertOverride(o.id),
                      'Change taken back.',
                    );
                  })
                : html`<div>
                    <pb-button
                      variant="secondary"
                      @click=${() => {
                        this.reverting = o.id;
                        this.error = '';
                        this.notice = '';
                      }}
                      >Take this back</pb-button
                    >
                  </div>`
            }
          </li>`;
        })}
      </ul>
    </section>`;
  }
}
customElements.define('rt-director', RtDirector);

/** The Audit tab: what happened, newest first. Everyone in the tournament can read it. */
export class RtAudit extends LitElement {
  static override styles = base;
  static override properties = { lines: { attribute: false } };
  declare lines: { id: number; at: string; who: string; what: string }[] | null;

  override render() {
    if (!this.lines) return html`<p class="muted">Loading…</p>`;
    if (this.lines.length === 0) return html`<p class="muted">Nothing has been logged yet.</p>`;
    return html`<ul class="plain">
      ${this.lines.map(
        (l) =>
          html`<li class="card">
            <strong>${l.who}</strong> ${l.what}
            <div class="muted">${new Date(l.at).toLocaleString()}</div>
          </li>`,
      )}
    </ul>`;
  }
}
customElements.define('rt-audit', RtAudit);
