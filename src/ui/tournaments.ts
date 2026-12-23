import { LitElement, html, nothing } from 'lit';
import { formatPhone } from '../core/phone.ts';
import { TABS, formatRoute, type Tab } from '../core/route.ts';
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
    return html`<h1>Tournaments</h1>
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

/** One tournament, read-only: tabs for Bracket, Matches, Players and Rules. */
export class RtTournament extends LitElement {
  static override styles = base;
  static override properties = {
    tournament: { state: true },
    players: { state: true },
    error: { state: true },
    missing: { state: true },
    session: { attribute: false },
    id: { type: String },
    tab: { type: String },
  };
  declare tournament: TournamentRow | null;
  declare players: PlayerRow[] | null;
  declare error: string;
  declare missing: boolean;
  declare session: SessionStore;
  declare id: string;
  declare tab: Tab;

  constructor() {
    super();
    this.tournament = null;
    this.players = null;
    this.error = '';
    this.missing = false;
    this.id = '';
    this.tab = 'bracket';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    const signedIn = this.session.status === 'signedIn';
    this.session.api.getTournament(this.id).then(
      (t) => {
        this.tournament = t;
        this.missing = t === null;
      },
      (e: unknown) => {
        this.error = e instanceof Error ? e.message : 'Something went wrong.';
      },
    );
    this.session.api.listPlayers(this.id, signedIn).then(
      (p) => {
        this.players = p;
      },
      () => {
        this.players = [];
      },
    );
  }

  override render() {
    if (this.error) return html`<p class="error" role="alert">${this.error}</p>`;
    if (this.missing)
      return html`<p>That tournament was not found. <a href="#/">Back to the list</a></p>`;
    const t = this.tournament;
    if (!t) return html`<p class="muted">Loading…</p>`;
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
      ${this.panel(t)}`;
  }

  private panel(t: TournamentRow) {
    switch (this.tab) {
      case 'bracket':
      case 'matches':
        return html`<p class="muted">
          The ${this.tab} appears here once the bracket engine is connected. Nothing is derived in
          this app yet.
        </p>`;
      case 'players':
        return this.playersPanel();
      case 'rules':
        return this.rulesPanel(t);
    }
  }

  private playersPanel() {
    if (!this.players) return html`<p class="muted">Loading…</p>`;
    if (this.players.length === 0) return html`<p class="muted">No players yet.</p>`;
    return html`<ul class="plain">
      ${this.players.map(
        (p) =>
          html`<li style="margin:0.5rem 0">
            ${p.name}${p.withdrawn ? html` <span class="muted">(withdrawn)</span>` : ''}
            ${p.phone ? html`<span class="muted"> · ${formatPhone(p.phone)}</span>` : ''}
          </li>`,
      )}
    </ul>`;
  }

  private rulesPanel(t: TournamentRow) {
    // Settings belong to the engine; show the plain values only, and a break rule only if set.
    const entries = Object.entries(t.settings).filter(
      ([k, v]) => k !== 'v' && v !== null && ['string', 'number', 'boolean'].includes(typeof v),
    );
    return html`<dl>
      <dt>Format</dt>
      <dd>${t.format}</dd>
      <dt>Status</dt>
      <dd>${t.status}</dd>
      ${entries.map(
        ([k, v]) =>
          html`<dt>${k}</dt>
            <dd>${String(v)}</dd>`,
      )}
    </dl>`;
  }
}
customElements.define('rt-tournament', RtTournament);
