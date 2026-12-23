import { LitElement, html, nothing } from 'lit';
import { formatPhone } from '../core/phone.ts';
import { TABS, formatRoute, type Tab } from '../core/route.ts';
import { buildBracket, type BracketEntry, type Round } from '../core/bracket.ts';
import { readSettings } from '../core/settings.ts';
import type { PlayerRow, TournamentRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';

const TAB_LABEL: Record<Tab, string> = {
  bracket: 'Bracket',
  matches: 'Matches',
  players: 'Players',
  rules: 'Rules',
};

/** The list of tournaments. Everyone can read it, guests included. */
export class RtHome extends LitElement {
  static override styles = base;
  static override properties = {
    items: { state: true },
    error: { state: true },
    session: { attribute: false },
  };
  declare items: TournamentRow[] | null;
  declare error: string;
  declare session: SessionStore;

  constructor() {
    super();
    this.items = null;
    this.error = '';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.session.api.listTournaments().then(
      (items) => {
        this.items = items;
      },
      (e: unknown) => {
        this.error = e instanceof Error ? e.message : 'Something went wrong.';
      },
    );
  }

  override render() {
    if (this.error) return html`<p class="error" role="alert">${this.error}</p>`;
    if (!this.items) return html`<p class="muted">Loading…</p>`;
    const canCreate = this.session.status === 'signedIn' && this.session.mode === 'director';
    return html`<h1>Tournaments</h1>
      ${canCreate ? html`<p><a href="#/new">New tournament</a></p>` : ''}
      ${
        this.items.length === 0
          ? html`<p class="muted">No tournaments yet.</p>`
          : html`<ul class="plain">
              ${this.items.map(
                (t) =>
                  html`<li style="margin:0.5rem 0">
                    <a href=${formatRoute({ name: 'tournament', id: t.id, tab: 'bracket' })}
                      >${t.name}</a
                    >
                    <span class="muted"> · ${t.format} · ${t.status}</span>
                  </li>`,
              )}
            </ul>`
      }`;
  }
}
customElements.define('rt-home', RtHome);

/** One tournament: tabs for Bracket, Matches, Players and Rules. Reading needs no sign-in. */
export class RtTournament extends LitElement {
  static override styles = base;
  static override properties = {
    tournament: { state: true },
    players: { state: true },
    directors: { state: true },
    people: { state: true },
    error: { state: true },
    notice: { state: true },
    missing: { state: true },
    confirming: { state: true },
    session: { attribute: false },
    id: { type: String },
    tab: { type: String },
  };
  declare tournament: TournamentRow | null;
  declare players: PlayerRow[] | null;
  declare directors: string[];
  declare people: { id: string; name: string }[];
  declare error: string;
  declare notice: string;
  declare missing: boolean;
  declare confirming: boolean;
  declare session: SessionStore;
  declare id: string;
  declare tab: Tab;

  constructor() {
    super();
    this.tournament = null;
    this.players = null;
    this.directors = [];
    this.people = [];
    this.error = '';
    this.notice = '';
    this.missing = false;
    this.confirming = false;
    this.id = '';
    this.tab = 'bracket';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.load();
  }

  private load(): void {
    const api = this.session.api;
    const signedIn = this.session.status === 'signedIn';
    api.getTournament(this.id).then(
      (t) => {
        this.tournament = t;
        this.missing = t === null;
      },
      (e: unknown) => {
        this.error = e instanceof Error ? e.message : 'Something went wrong.';
      },
    );
    api.listPlayers(this.id, signedIn).then(
      (p) => {
        this.players = p;
      },
      () => {
        this.players = [];
      },
    );
    api.listDirectorIds(this.id).then(
      (d) => {
        this.directors = d;
      },
      () => {
        this.directors = [];
      },
    );
    if (signedIn && this.session.mode === 'director') {
      api.listPeople().then(
        (p) => {
          this.people = p;
        },
        () => {
          this.people = [];
        },
      );
    }
  }

  private get me(): string | null {
    return this.session.status === 'signedIn' ? (this.session.profile?.id ?? null) : null;
  }

  /** The Director view shows controls; the database decides whether they work (ADR 0003). */
  private get canDirect(): boolean {
    const me = this.me;
    if (me === null || this.session.mode !== 'director') return false;
    return this.session.profile?.is_owner === true || this.directors.includes(me);
  }

  private async act(work: () => Promise<void>, done: string): Promise<void> {
    this.error = '';
    this.notice = '';
    try {
      await work();
      this.notice = done;
      this.confirming = false;
      this.load();
    } catch (e: unknown) {
      this.error = e instanceof Error ? e.message : 'Something went wrong.';
    }
  }

  override render() {
    if (this.missing)
      return html`<p>That tournament was not found. <a href="#/">Back to the list</a></p>`;
    const t = this.tournament;
    if (!t) {
      return this.error
        ? html`<p class="error" role="alert">${this.error}</p>`
        : html`<p class="muted">Loading…</p>`;
    }
    return html`<h1>${t.name}</h1>
      <nav
        aria-label="Tournament"
        style="display:flex;gap:0.25rem;flex-wrap:wrap;margin:0.5rem 0 1rem"
      >
        ${TABS.map(
          (tab) =>
            html`<a
              href=${formatRoute({ name: 'tournament', id: this.id, tab })}
              aria-current=${this.tab === tab ? 'page' : nothing}
              style="padding:0.5rem 0.75rem;border-radius:8px;text-decoration:none;${
                this.tab === tab ? 'background:#1b1b1f;color:#fff' : 'border:1px solid #767680'
              }"
              >${TAB_LABEL[tab]}</a
            >`,
        )}
      </nav>
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
      ${this.notice ? html`<p role="status">${this.notice}</p>` : ''} ${this.panel(t)}`;
  }

  private panel(t: TournamentRow) {
    switch (this.tab) {
      case 'bracket':
        return this.bracketPanel(t);
      case 'matches':
        return this.matchesPanel(t);
      case 'players':
        return this.playersPanel(t);
      case 'rules':
        return this.rulesPanel(t);
    }
  }

  /** The bracket is derived by the engine from the entries; nothing about it is stored. */
  private rounds(t: TournamentRow): Round[] | null {
    const settings = readSettings(t.settings);
    if (!settings || t.status === 'draft' || !this.players) return null;
    const entries: BracketEntry[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      seed: p.seed,
      withdrawn: p.withdrawn,
    }));
    return buildBracket(settings, entries);
  }

  private notStarted(t: TournamentRow) {
    return html`<p class="muted">
      ${
        t.status === 'draft'
          ? 'The bracket appears when the director starts the tournament.'
          : 'This tournament has settings this version cannot show.'
      }
    </p>`;
  }

  private bracketPanel(t: TournamentRow) {
    const rounds = this.rounds(t);
    if (!rounds) return this.notStarted(t);
    return html`${rounds.map(
      (r) =>
        html`<section aria-label=${r.title} style="margin:0 0 1rem">
          <h2>${r.title}</h2>
          <ul class="plain">
            ${r.matches.map(
              (m) =>
                html`<li
                  style="border:1px solid #c7c7d0;border-radius:8px;padding:0.5rem 0.75rem;margin:0.5rem 0"
                >
                  <div>${m.slots[0]}</div>
                  <div class="muted">vs</div>
                  <div>${m.slots[1]}</div>
                </li>`,
            )}
          </ul>
        </section>`,
    )}`;
  }

  private matchesPanel(t: TournamentRow) {
    const rounds = this.rounds(t);
    if (!rounds) return this.notStarted(t);
    return html`<ul class="plain">
      ${rounds.flatMap((r) =>
        r.matches.map(
          (m) =>
            html`<li style="margin:0.5rem 0">
              <strong>${m.slots[0]} vs ${m.slots[1]}</strong>
              <span class="muted"> · ${r.title} · first to ${String(m.raceTo)} · ${m.status}</span>
            </li>`,
        ),
      )}
    </ul>`;
  }

  private playersPanel(t: TournamentRow) {
    if (!this.players) return html`<p class="muted">Loading…</p>`;
    const me = this.me;
    const joined = me !== null && this.players.some((p) => p.personId === me && !p.withdrawn);
    const draft = t.status === 'draft';
    const list =
      this.players.length === 0
        ? html`<p class="muted">No players yet.</p>`
        : html`<ul class="plain">
            ${this.players.map(
              (p) =>
                html`<li style="margin:0.5rem 0">
                  ${p.seed !== null ? html`<span class="muted">${String(p.seed)}. </span>` : ''}${p.name}${
                    p.withdrawn ? html` <span class="muted">(withdrawn)</span>` : ''
                  }
                  ${p.phone ? html`<span class="muted"> · ${formatPhone(p.phone)}</span>` : ''}
                </li>`,
            )}
          </ul>`;
    return html`${
      draft && me !== null && !joined
        ? html`<p>
            <button
              class="primary"
              @click=${() => {
                void this.act(() => this.session.api.addEntry(this.id, me, null), 'You joined.');
              }}
            >
              Join this tournament
            </button>
          </p>`
        : ''
    }
    ${list} ${draft && this.canDirect ? this.directorTools() : ''}`;
  }

  private directorTools() {
    const taken = new Set((this.players ?? []).map((p) => p.personId));
    const free = this.people.filter((p) => !taken.has(p.id));
    const count = (this.players ?? []).filter((p) => !p.withdrawn).length;
    return html`<section aria-label="Director tools" style="margin-top:1.5rem">
      <h2>Director</h2>
      ${
        free.length > 0
          ? html`<label for="person">Add a player</label>
              <div style="display:flex;gap:0.5rem">
                <select id="person" style="min-height:44px">
                  ${free.map((p) => html`<option value=${p.id}>${p.name}</option>`)}
                </select>
                <button
                  @click=${(e: Event) => {
                    const sel = (e.currentTarget as HTMLElement).parentElement?.querySelector(
                      'select',
                    );
                    if (sel)
                      void this.act(
                        () => this.session.api.addEntry(this.id, sel.value, null),
                        'Player added.',
                      );
                  }}
                >
                  Add
                </button>
              </div>`
          : ''
      }
      ${
        this.confirming
          ? html`<p role="alert">
                Start with ${String(count)} players? Seeds are drawn at random and the bracket is
                fixed. You can still edit it afterwards.
              </p>
              <button
                class="primary"
                @click=${() => {
                  void this.act(
                    () => this.session.api.startTournament(this.id),
                    'Tournament started.',
                  );
                }}
              >
                Yes, start
              </button>
              <button
                @click=${() => {
                  this.confirming = false;
                }}
              >
                Not yet
              </button>`
          : html`<p>
              <button
                class="primary"
                ?disabled=${count < 2}
                @click=${() => {
                  this.confirming = true;
                }}
              >
                Start tournament
              </button>
              ${count < 2 ? html`<span class="muted"> Needs at least two players.</span>` : ''}
            </p>`
      }
    </section>`;
  }

  private rulesPanel(t: TournamentRow) {
    const settings = readSettings(t.settings);
    const config = settings?.config;
    return html`<dl>
      <dt>Format</dt>
      <dd>${t.format}</dd>
      <dt>Status</dt>
      <dd>${t.status}</dd>
      ${
        config
          ? html`<dt>Games to win a match</dt>
              <dd>${String(config.raceTo)}</dd>
              ${Object.entries(config.raceToByRound ?? {}).map(
                ([round, length]) =>
                  html`<dt>Round ${round}</dt>
                    <dd>${String(length)}</dd>`,
              )}
              <dt>Third-place match</dt>
              <dd>${config.thirdPlaceMatch === true ? 'Yes' : 'No'}</dd>`
          : ''
      }
    </dl>`;
  }
}
customElements.define('rt-tournament', RtTournament);
