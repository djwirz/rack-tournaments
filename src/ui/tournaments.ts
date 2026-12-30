import { LitElement, html, nothing } from 'lit';
import { formatPhone } from '../core/phone.ts';
import { TABS, formatRoute, type Tab } from '../core/route.ts';
import {
  buildTournament,
  nextMatchFor,
  type BracketEntry,
  type MatchCard,
  type Round,
  type Tournament,
} from '../core/bracket.ts';
import type { TableRow } from '../core/table.ts';
import { needsYou } from '../core/matchstate.ts';
import {
  buildInviteLink,
  buildInviteText,
  buildSignInText,
  parseInvitees,
  smsHref,
} from '../core/invite.ts';
import { NAME_HINT, nameInUse } from '../core/names.ts';
import { readSettings } from '../core/settings.ts';
import type { InvitationRow, PlayerRow, RackRow, ReportRow, TournamentRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { auditLines, type AuditRow } from '../core/audit.ts';
import type { OverrideRow } from '../core/overrides.ts';
import './director.ts';
import './ledger.ts';
import { buildLedger, type MarkRow } from '../core/ledger.ts';
import { startPolling } from './poll.ts';
import '@djwirzz/components/button';
import { base } from './styles.ts';

const TAB_LABEL: Record<Tab, string> = {
  bracket: 'Bracket',
  table: 'Table',
  matches: 'Matches',
  players: 'Players',
  rules: 'Rules',
  audit: 'Audit',
  director: 'Director',
  invite: 'Invite',
};

const STATUS_LABEL = {
  invited: 'link not used yet',
  expired: 'link expired',
  joined: 'joined',
  in_tournament: 'in the tournament',
} as const;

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
    invites: { state: true },
    error: { state: true },
    notice: { state: true },
    missing: { state: true },
    confirming: { state: true },
    addPick: { state: true },
    reports: { state: true },
    racks: { state: true },
    finishing: { state: true },
    overrides: { state: true },
    audit: { state: true },
    marks: { state: true },
    session: { attribute: false },
    id: { type: String },
    tab: { type: String },
    inviteBase: { attribute: false },
  };
  declare tournament: TournamentRow | null;
  declare players: PlayerRow[] | null;
  declare directors: string[];
  declare people: { id: string; name: string }[];
  declare invites: InvitationRow[];
  declare inviteBase: string | undefined;
  /** Numbers typed on the add form, kept only here to open Messages; never sent or stored. */
  private readonly phones = new Map<string, string>();
  /** Links shown once when made (ADR 0008): kept only here, by invitation id or person id. */
  private readonly tokens = new Map<string, string>();
  declare error: string;
  declare notice: string;
  declare missing: boolean;
  declare confirming: boolean;
  /** The person chosen in the director's Add list, for the shared-name hint. */
  declare addPick: string;
  declare reports: ReportRow[];
  declare racks: RackRow[];
  declare finishing: boolean;
  declare overrides: OverrideRow[];
  declare audit: AuditRow[] | null;
  declare marks: MarkRow[];
  private stopPolling: (() => void) | null = null;
  declare session: SessionStore;
  declare id: string;
  declare tab: Tab;

  constructor() {
    super();
    this.tournament = null;
    this.players = null;
    this.directors = [];
    this.people = [];
    this.invites = [];
    this.error = '';
    this.notice = '';
    this.missing = false;
    this.confirming = false;
    this.addPick = '';
    this.reports = [];
    this.racks = [];
    this.finishing = false;
    this.overrides = [];
    this.audit = null;
    this.marks = [];
    this.id = '';
    this.tab = 'bracket';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.load();
    this.stopPolling = startPolling(() => void this.loadResults(), 10_000);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.stopPolling?.();
  }

  /** The audit log is read when its tab opens, not on every poll. */
  override updated(changed: Map<string, unknown>): void {
    if (changed.has('tab') && this.tab === 'audit') this.load();
  }

  /** The results change while people play, so these are read again on a timer. */
  private async loadResults(): Promise<void> {
    try {
      const [reports, racks, overrides] = await Promise.all([
        this.session.api.listReports(this.id),
        this.session.api.listRacks(this.id),
        this.session.api.listOverrides(this.id),
      ]);
      this.reports = reports;
      this.racks = racks;
      this.overrides = overrides;
      if (this.tab === 'audit') this.audit = await this.session.api.listAudit(this.id);
    } catch {
      /* keep the last good view */
    }
    await this.loadMarks();
  }

  /** The ledger's marks, only for a tournament with a buy-in and a signed-in viewer (ADR 0016). */
  private async loadMarks(): Promise<void> {
    if (this.session.status !== 'signedIn' || (this.tournament?.buy_in_cents ?? null) === null) {
      return;
    }
    try {
      this.marks = await this.session.api.listBuyIns(this.id);
    } catch {
      /* keep the last good view */
    }
  }

  private load(): void {
    const api = this.session.api;
    const signedIn = this.session.status === 'signedIn';
    void this.loadResults();
    api.getTournament(this.id).then(
      (t) => {
        this.tournament = t;
        this.missing = t === null;
        void this.loadMarks();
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
    if (this.tab === 'audit') {
      api.listPeople().then(
        (p) => {
          this.people = p;
        },
        () => undefined,
      );
      api.listAudit(this.id).then(
        (rows) => {
          this.audit = rows;
        },
        () => {
          this.audit = [];
        },
      );
    }
    if (signedIn && this.session.mode === 'director') {
      api.listInvitations(this.id).then(
        (rows) => {
          this.invites = rows;
        },
        () => {
          this.invites = [];
        },
      );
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
        ${TABS.filter((tab) => (tab !== 'invite' && tab !== 'director') || this.canDirect)
          .filter(
            (tab) =>
              t.format === 'groups-to-bracket' ||
              tab !== (t.format === 'round-robin' ? 'bracket' : 'table'),
          )
          .map(
            (tab) =>
              html`<a
                href=${formatRoute({ name: 'tournament', id: this.id, tab })}
                aria-current=${this.shownTab(t) === tab ? 'page' : nothing}
                style="padding:0.5rem 0.75rem;border-radius:8px;text-decoration:none;${
                  this.shownTab(t) === tab
                    ? 'background:var(--pb-color-accent);color:var(--pb-color-accent-text)'
                    : 'border:1px solid var(--pb-color-green-500)'
                }"
                >${tab === 'table' && t.format === 'groups-to-bracket' ? 'Groups' : TAB_LABEL[tab]}</a
              >`,
          )}
      </nav>
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
      ${this.notice ? html`<p role="status">${this.notice}</p>` : ''} ${this.panel(t)}`;
  }

  /** Bracket and Table are one tab: the format decides which name a link to it carries. */
  private shownTab(t: TournamentRow): Tab {
    if (this.tab !== 'bracket' && this.tab !== 'table') return this.tab;
    if (t.format === 'groups-to-bracket') return this.tab;
    return t.format === 'round-robin' ? 'table' : 'bracket';
  }

  private panel(t: TournamentRow) {
    switch (this.tab) {
      case 'bracket':
      case 'table':
        if (t.format === 'groups-to-bracket') {
          return this.tab === 'table' ? this.groupsPanel(t) : this.bracketPanel(t);
        }
        return t.format === 'round-robin' ? this.tablePanel(t) : this.bracketPanel(t);
      case 'matches':
        return this.matchesPanel(t);
      case 'players':
        return this.playersPanel(t);
      case 'rules':
        return this.rulesPanel(t);
      case 'audit':
        return this.auditPanel();
      case 'director':
        return this.canDirect
          ? html`<rt-director
              .session=${this.session}
              .tournament=${t}
              .players=${this.players ?? []}
              .reports=${this.reports}
              .racks=${this.racks}
              .overrides=${this.overrides}
              .people=${this.people}
              @rt-changed=${() => {
                this.load();
              }}
            ></rt-director>`
          : html`<p class="muted">Switch to Director to use these tools.</p>`;
      case 'invite':
        return this.invitePanel(t);
    }
  }

  /** The bracket is derived by the engine from the entries and confirmed results; nothing about it is stored. */
  private built(t: TournamentRow): Tournament | null {
    const settings = readSettings(t.settings);
    if (!settings || t.status === 'draft' || !this.players) return null;
    const entries: BracketEntry[] = this.players.map((p) => ({
      id: p.id,
      personId: p.personId,
      name: p.name,
      seed: p.seed,
      withdrawn: p.withdrawn,
    }));
    return buildTournament(settings, entries, this.reports, this.racks, this.overrides, Date.now());
  }

  private entryName(_built: Tournament, id: string): string {
    return this.players?.find((p) => p.id === id)?.name ?? 'Player';
  }

  /** Groups into a bracket: a warning at Start when a group would be too small to play. */
  private groupSizeWarning(t: TournamentRow | null, count: number) {
    const config = t ? readSettings(t.settings)?.config : undefined;
    if (config?.format !== 'groups-to-bracket') return '';
    const groups = Math.min(config.groups, Math.max(count, 1));
    const smallest = Math.floor(count / groups);
    return smallest < 2
      ? html`With ${String(count)} players in ${String(config.groups)} groups, some groups would
        have one player and play no matches.`
      : '';
  }

  private matchHref(m: MatchCard): string {
    return formatRoute({ name: 'match', id: this.id, key: m.id });
  }

  private playLabel(m: MatchCard): string {
    if (m.forfeit) return 'forfeit';
    if (m.overdue) return 'overdue';
    if (m.disputed) return 'disputed';
    switch (m.play) {
      case 'confirmed':
        return 'final';
      case 'provisional':
        return 'waiting for confirmation';
      case 'inProgress':
        return 'in progress';
      case 'none':
        return m.status === 'ready'
          ? 'ready to play'
          : m.status === 'waiting'
            ? 'waiting'
            : m.status;
    }
  }

  private scoreText(m: MatchCard): string {
    return m.score ? `${String(m.score[0])}–${String(m.score[1])}` : '';
  }

  /** Banner for the champion, and the director's Finish button. */
  private championBanner(t: TournamentRow, built: Tournament) {
    if (!built.champion) return '';
    const label = built.format === 'round-robin' ? 'Winner' : 'Champion';
    return html`<section aria-label=${label} style="margin:0 0 1rem">
      <p role="status" style="font-size:1.25rem">
        <strong>${label}: ${built.champion.name}</strong>
      </p>
      ${
        this.canDirect && t.status === 'running'
          ? this.finishing
            ? html`<p>Finish the tournament? It can no longer be changed by players.</p>
                <pb-button
                  variant="primary"
                  @click=${() => {
                    this.finishing = false;
                    void this.act(
                      () => this.session.api.finishTournament(this.id),
                      'Tournament finished.',
                    );
                  }}
                >
                  Yes, finish
                </pb-button>
                <pb-button
                  variant="secondary"
                  @click=${() => {
                    this.finishing = false;
                  }}
                >
                  Not yet
                </pb-button>`
            : html`<pb-button
                variant="primary"
                @click=${() => {
                  this.finishing = true;
                }}
              >
                Finish tournament
              </pb-button>`
          : ''
      }
    </section>`;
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

  private standingsTable(label: string, rows: TableRow[], caption: string) {
    const place = (r: TableRow): string =>
      r.place === null ? '–' : `${r.tied ? 'T' : ''}${String(r.place)}`;
    return html`<div role="region" aria-label=${label} tabindex="0" style="overflow-x:auto">
      <table style="border-collapse:collapse;width:100%">
        <caption class="muted" style="text-align:left">
          ${caption}
        </caption>
        <thead>
          <tr>
            <th scope="col" style="text-align:left">Place</th>
            <th scope="col" style="text-align:left">Player</th>
            <th scope="col"><abbr title="Played">P</abbr></th>
            <th scope="col"><abbr title="Wins">W</abbr></th>
            <th scope="col"><abbr title="Losses">L</abbr></th>
            <th scope="col"><abbr title="Games won–lost">Games</abbr></th>
            <th scope="col"><abbr title="Game difference">+/−</abbr></th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (r) =>
              html`<tr style="border-top:1px solid var(--pb-color-line)">
                <td>${place(r)}</td>
                <th scope="row" style="text-align:left;font-weight:normal">
                  ${r.name}${r.withdrawn ? html` <span class="muted">(withdrawn)</span>` : ''}
                  ${
                    r.brokenBy
                      ? html`<div class="muted">
                          broken by ${r.brokenBy === 'game' ? 'a game' : 'a coin flip'}
                        </div>`
                      : ''
                  }
                </th>
                <td style="text-align:center">${String(r.played)}</td>
                <td style="text-align:center">${String(r.wins)}</td>
                <td style="text-align:center">${String(r.losses)}</td>
                <td style="text-align:center">${String(r.gamesWon)}–${String(r.gamesLost)}</td>
                <td style="text-align:center">
                  ${r.gameDifference > 0 ? '+' : ''}${String(r.gameDifference)}
                </td>
              </tr>`,
          )}
        </tbody>
      </table>
    </div>`;
  }

  /** Round robin: the table the engine derives, with any recorded tiebreak (ADR 0014). */
  private tablePanel(t: TournamentRow) {
    const built = this.built(t);
    if (!built?.table) return this.notStarted(t);
    const tied = built.table.some((r) => r.tied);
    return html`${this.championBanner(t, built)} ${this.myNext(built)} ${this.needsYouPanel(built)}
      ${this.standingsTable('Table', built.table, 'Ranked by wins, then head-to-head, then game difference. Forfeits count as a win and not in games.')}
      ${
        tied
          ? html`<p class="muted">
              T means level. A tie is settled by a game or a coin flip that a director records.
            </p>`
          : ''
      }
      <p>
        <a href=${formatRoute({ name: 'tournament', id: this.id, tab: 'matches' })}
          >See every match by round</a
        >
      </p>`;
  }

  /** Groups into a bracket: a table for each group (ADR 0017). */
  private groupsPanel(t: TournamentRow) {
    const built = this.built(t);
    if (!built) return this.notStarted(t);
    const caption =
      'Ranked by wins, then head-to-head, then game difference. Forfeits count as a win and not in games.';
    return html`${this.championBanner(t, built)} ${this.myNext(built)} ${this.needsYouPanel(built)}
      ${built.groups.map(
        (g) =>
          html`<section aria-label=${g.title} style="margin:0 0 1.5rem">
            <h2>${g.title}</h2>
            <p class="muted">
              The top ${String(g.advance)} go on to the bracket${g.complete ? '. Group done.' : '.'}
            </p>
            ${this.standingsTable(`${g.title} table`, g.rows, caption)}
            ${
              g.rows.some((r) => r.tied && (r.place ?? 99) <= g.advance + 1)
                ? html`<p class="muted">
                    T means level. A tie that decides who goes on is settled by a game or a coin
                    flip that a director records.
                  </p>`
                : ''
            }
          </section>`,
      )}
      <p>
        <a href=${formatRoute({ name: 'tournament', id: this.id, tab: 'bracket' })}
          >See the bracket</a
        >
        ·
        <a href=${formatRoute({ name: 'tournament', id: this.id, tab: 'matches' })}
          >See every match by round</a
        >
      </p>`;
  }

  private bracketPanel(t: TournamentRow) {
    const built = this.built(t);
    if (!built) return this.notStarted(t);
    const rounds = (list: Round[], nested: boolean) =>
      list.map(
        (r) =>
          html`<section aria-label=${r.title} style="margin:0 0 1rem">
            ${nested ? html`<h3>${r.title}</h3>` : html`<h2>${r.title}</h2>`}
            <ul class="plain">
              ${r.matches.map(
                (m) =>
                  html`<li
                    style="border:1px solid var(--pb-color-line);border-radius:8px;padding:0.5rem 0.75rem;margin:0.5rem 0"
                  >
                    <div>${m.slots[0]}</div>
                    <div class="muted">vs</div>
                    <div>${m.slots[1]}</div>
                    ${
                      m.score || m.forfeit || m.overdue
                        ? html`<div class="muted">
                            ${this.scoreText(m)} · ${this.playLabel(m)}
                            <a href=${this.matchHref(m)}>Open</a>
                          </div>`
                        : ''
                    }
                  </li>`,
              )}
            </ul>
          </section>`,
      );
    const seats = built.openSeats.map(
      (o) =>
        html`<li>
          Seat ${String(o.rank)} is open:
          ${
            o.candidates.length > 0
              ? html`${o.candidates.map((id) => this.entryName(built, id)).join(' and ')} are level
                for place ${String(o.place)} in Group ${String.fromCharCode(65 + o.group)}.`
              : html`nobody holds place ${String(o.place)} in Group
                ${String.fromCharCode(65 + o.group)}.`
          }
          ${this.canDirect ? 'Record a tiebreak, or set the place, in the Director tab.' : 'A director will settle it.'}
        </li>`,
    );
    const waiting = built.format === 'groups-to-bracket' && built.groups.some((g) => !g.complete);
    return html`${this.championBanner(t, built)}
    ${waiting ? html`<p class="muted">The bracket fills when every group has finished.</p>` : ''}
    ${
      seats.length > 0
        ? html`<div role="status">
            <ul class="plain">
              ${seats}
            </ul>
          </div>`
        : ''
    }
    ${built.sections
      .filter((sec) => sec.key !== 'groups')
      .map((sec) =>
        sec.key === 'all'
          ? rounds(sec.rounds, false)
          : html`<section aria-label=${sec.title}>
              <h2>${sec.title}</h2>
              ${rounds(sec.rounds, true)}
            </section>`,
      )}`;
  }

  /** What this person plays next, if they are in the tournament. */
  private myNext(built: Tournament) {
    const me = this.me;
    const mine = this.players?.find((p) => p.personId === me && !p.withdrawn);
    if (!mine) return '';
    const m = nextMatchFor(built, mine.id);
    if (!m) {
      return built.champion?.id === mine.id
        ? html`<p role="status"><strong>You won the tournament.</strong></p>`
        : '';
    }
    return html`<section aria-label="My next match" style="margin:0 0 1rem">
      <h2>My next match</h2>
      <p>
        ${m.slots[0]} vs ${m.slots[1]}
        <span class="muted"> · first to ${String(m.raceTo)} · ${this.playLabel(m)}</span>
      </p>
      <a class="button primary" href=${this.matchHref(m)}>Play now</a>
    </section>`;
  }

  private needsYouPanel(built: Tournament) {
    if (!this.canDirect) return '';
    const wrong = [...built.matches.values()].filter((m) => m.misreported);
    const needs = needsYou(built.views).filter((n) => !built.matches.get(n.key)?.misreported);
    const overdue = [...built.matches.values()].filter(
      (m) =>
        m.overdue &&
        m.play !== 'confirmed' &&
        m.status !== 'complete' &&
        !needs.some((n) => n.key === m.id),
    );
    if (needs.length === 0 && overdue.length === 0 && wrong.length === 0) return '';
    return html`<section aria-label="Needs you" style="margin:0 0 1rem">
      <h2>Needs you</h2>
      <ul class="plain">
        ${needs.map((n) => {
          const m = built.matches.get(n.key);
          if (!m) return '';
          return html`<li style="margin:0.5rem 0">
            <a href=${this.matchHref(m)}>${m.slots[0]} vs ${m.slots[1]}</a>
            <span class="muted">
              · ${n.reason === 'disputed' ? 'disputed' : 'waiting for the other player'} ·
              ${this.scoreText(m)}</span
            >
          </li>`;
        })}
        ${wrong.map(
          (m) =>
            html`<li style="margin:0.5rem 0">
              <a href=${this.matchHref(m)}>${m.slots[0]} vs ${m.slots[1]}</a>
              <span class="muted"> · a result was entered for other players</span>
            </li>`,
        )}
        ${overdue.map(
          (m) =>
            html`<li style="margin:0.5rem 0">
              <a href=${this.matchHref(m)}>${m.slots[0]} vs ${m.slots[1]}</a>
              <span class="muted">
                · overdue, was due ${new Date(m.due ?? 0).toLocaleString()}</span
              >
            </li>`,
        )}
      </ul>
    </section>`;
  }

  private matchesPanel(t: TournamentRow) {
    const built = this.built(t);
    if (!built) return this.notStarted(t);
    return html`${this.championBanner(t, built)} ${this.myNext(built)} ${this.needsYouPanel(built)}
      <ul class="plain">
        ${built.rounds.flatMap((r) =>
          r.matches.map(
            (m) =>
              html`<li style="margin:0.5rem 0">
                <strong>${m.slots[0]} vs ${m.slots[1]}</strong>
                <span class="muted">
                  · ${r.title} · first to ${String(m.raceTo)} · ${this.scoreText(m)}
                  ${this.playLabel(m)}</span
                >
                ${
                  m.status === 'ready' || m.play !== 'none'
                    ? html` <a href=${this.matchHref(m)}>Open</a>`
                    : ''
                }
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
                  ${this.canDirect && p.personId !== me ? this.signInTools(p) : ''}
                </li>`,
            )}
          </ul>`;
    return html`${
      draft && me !== null && !joined
        ? html`<p>
              <pb-button
                variant="primary"
                @click=${() => {
                  void this.act(() => this.session.api.addEntry(this.id, me, null), 'You joined.');
                }}
              >
                Join this tournament
              </pb-button>
            </p>
            ${
              nameInUse(
                this.session.profile?.display_name ?? '',
                this.players.filter((p) => p.personId !== me).map((p) => p.name),
              )
                ? html`<p class="muted" role="note">
                    ${NAME_HINT} You can change yours in Settings.
                  </p>`
                : ''
            }`
        : ''
    }
    ${list} ${this.ledger(t)} ${draft && this.canDirect ? this.directorTools() : ''}`;
  }

  /** Starting is never blocked; a tournament with a buy-in just says how many have not paid. */
  private unpaidWarning(t: TournamentRow | null) {
    const cents = t?.buy_in_cents ?? null;
    if (cents === null || !this.canDirect) return nothing;
    const live = (this.players ?? []).filter((p) => !p.withdrawn);
    const owing = buildLedger(
      cents,
      live.map((p) => ({ id: p.id, withdrawn: false })),
      this.marks,
    ).owedCount;
    if (owing === 0) return nothing;
    return html`<br /><strong data-testid="start-unpaid"
        >${String(owing)} of ${String(live.length)} have not paid.</strong
      >
      You can still start.`;
  }

  /** The buy-in ledger; renders nothing for a tournament without a buy-in (ADR 0016). */
  private ledger(t: TournamentRow) {
    if ((t.buy_in_cents ?? null) === null) return nothing;
    return html`<rt-ledger
      .session=${this.session}
      .tournamentId=${this.id}
      .buyInCents=${t.buy_in_cents}
      .players=${this.players ?? []}
      .marks=${this.marks}
      .me=${this.me}
      .canDirect=${this.canDirect}
      .draft=${t.status === 'draft'}
      @ledger-changed=${() => {
        this.load();
      }}
    ></rt-ledger>`;
  }

  /** A director's way to get a player back in on a new phone (ADR 0008). The link is shown once. */
  private signInTools(p: PlayerRow) {
    const token = this.tokens.get(p.personId);
    return html`<div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.25rem">
      <pb-button
        variant="secondary"
        @click=${() => {
          void this.act(async () => {
            this.tokens.set(p.personId, await this.session.api.mintSignInLink(p.personId));
          }, `Sign-in link made for ${p.name}. The text is ready to send.`);
        }}
      >
        Sign-in link for ${p.name}
      </pb-button>
      ${token ? this.sendButtons(buildSignInText(p.name, this.inviteLink(token)), p.name) : ''}
    </div>`;
  }

  private directorTools() {
    const taken = new Set((this.players ?? []).map((p) => p.personId));
    const free = this.people.filter((p) => !taken.has(p.id));
    const count = (this.players ?? []).filter((p) => !p.withdrawn).length;
    return html`<section aria-label="Director tools" style="margin-top:1.5rem">
      <h2>Director</h2>
      <label style="display:flex;gap:0.5rem;align-items:center;min-height:44px">
        <input
          type="checkbox"
          .checked=${this.tournament?.guests_allowed === true}
          @change=${(e: Event) => {
            const on = (e.target as HTMLInputElement).checked;
            void this.act(
              () => this.session.api.setGuestsAllowed(this.id, on),
              on ? 'Guests can join this tournament.' : 'Guests can no longer join.',
            );
          }}
        />
        Guests can join this tournament
      </label>
      <p class="muted">
        Anyone with a typed name, no link. Also needs the owner's guest switch on (Settings). People
        already in stay in.
      </p>
      ${
        free.length > 0
          ? html`<label for="person">Add a player</label>
              <div style="display:flex;gap:0.5rem">
                <select
                  id="person"
                  style="min-height:44px"
                  @change=${(e: Event) => {
                    this.addPick = (e.target as HTMLSelectElement).value;
                  }}
                >
                  ${free.map((p) => html`<option value=${p.id}>${p.name}</option>`)}
                </select>
                <pb-button
                  variant="secondary"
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
                </pb-button>
              </div>
              ${
                nameInUse(
                  (free.find((p) => p.id === this.addPick) ?? free[0])?.name ?? '',
                  (this.players ?? []).map((p) => p.name),
                )
                  ? html`<p class="muted" role="note">${NAME_HINT}</p>`
                  : ''
              }`
          : ''
      }
      ${
        this.confirming
          ? html`<p role="alert">
                Start with ${String(count)} players? Seeds are drawn at random and the bracket is
                fixed. You can still edit it afterwards. ${this.unpaidWarning(this.tournament)}
                ${this.groupSizeWarning(this.tournament, count)}
              </p>
              <pb-button
                variant="primary"
                @click=${() => {
                  void this.act(
                    () => this.session.api.startTournament(this.id),
                    'Tournament started.',
                  );
                }}
              >
                Yes, start
              </pb-button>
              <pb-button
                variant="secondary"
                @click=${() => {
                  this.confirming = false;
                }}
              >
                Not yet
              </pb-button>`
          : html`<p>
              <pb-button
                variant="primary"
                ?disabled=${count < 2}
                @click=${() => {
                  this.confirming = true;
                }}
              >
                Start tournament
              </pb-button>
              ${count < 2 ? html`<span class="muted"> Needs at least two players.</span>` : ''}
            </p>`
      }
    </section>`;
  }

  private inviteLink(token: string): string {
    return buildInviteLink(this.inviteBase, location.origin + location.pathname, token);
  }

  private inviteText(t: TournamentRow, row: InvitationRow, token: string): string {
    const director = this.session.profile?.display_name ?? 'Your director';
    return buildInviteText(director, t.name, row.name, this.inviteLink(token));
  }

  /** Share and Copy for a text that holds a link. */
  private sendButtons(text: string, who: string) {
    return html`${
        typeof navigator.share === 'function'
          ? html`<pb-button
              variant="secondary"
              @click=${() => {
                void navigator.share({ text }).catch(() => undefined);
              }}
            >
              Share
            </pb-button>`
          : ''
      }
      <pb-button
        variant="secondary"
        @click=${() => {
          void navigator.clipboard.writeText(text).then(() => {
            this.notice = `The text for ${who} is copied.`;
          });
        }}
      >
        Copy
      </pb-button>`;
  }

  private invitePanel(t: TournamentRow) {
    if (!this.canDirect) {
      return html`<p class="muted">Invitations are for directors. Switch to Director mode.</p>`;
    }
    return html`<p class="muted">
        Each person gets their own link. Send it from your own phone; opening it joins them to this
        tournament under that name. A link works once and is shown only when you make it: to send
        one again, make a new link.
      </p>
      <label for="names">Who to invite (one name per line; add a number to open Messages)</label>
      <textarea
        id="names"
        rows="4"
        style="width:100%;box-sizing:border-box;font:inherit;padding:0.5rem;border-radius:8px;border:1px solid var(--pb-color-green-500)"
      ></textarea>
      <p><pb-button variant="primary" @click=${this.addInvites}>Make links</pb-button></p>
      ${
        this.invites.length === 0
          ? html`<p class="muted">No invitations yet.</p>`
          : html`<ul class="plain">
              ${this.invites.map((row) => {
                const phone = this.phones.get(row.name.toLowerCase());
                const token = this.tokens.get(row.id);
                const text = token ? this.inviteText(t, row, token) : '';
                return html`<li
                  style="border:1px solid var(--pb-color-line);border-radius:8px;padding:0.5rem 0.75rem;margin:0.5rem 0"
                >
                  <strong>${row.name}</strong>
                  <span class="muted"> · ${STATUS_LABEL[row.status]}</span>
                  <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.5rem">
                    ${token ? this.sendButtons(text, row.name) : ''}
                    ${
                      token && phone
                        ? html`<a
                            href=${smsHref(phone, text)}
                            style="display:inline-flex;align-items:center;min-height:44px;padding:0 0.9rem;border:1px solid var(--pb-color-green-500);border-radius:8px;text-decoration:none"
                            >Text</a
                          >`
                        : ''
                    }
                    <pb-button
                      variant="secondary"
                      @click=${() => {
                        void this.act(async () => {
                          this.tokens.set(row.id, await this.session.api.reissueInvitation(row.id));
                        }, `New link made for ${row.name}. The old one no longer works.`);
                      }}
                    >
                      New link
                    </pb-button>
                    <pb-button
                      variant="secondary"
                      @click=${() => {
                        void this.act(
                          () => this.session.api.removeInvitation(row.id),
                          `Removed ${row.name}.`,
                        );
                      }}
                    >
                      Remove
                    </pb-button>
                  </div>
                </li>`;
              })}
            </ul>`
      }`;
  }

  private readonly addInvites = (): void => {
    const box = this.renderRoot.querySelector<HTMLTextAreaElement>('#names');
    const parsed = parseInvitees(box?.value ?? '');
    if (parsed.people.length === 0) {
      this.error = 'Type at least one name.';
      return;
    }
    for (const p of parsed.people) {
      if (p.phone) this.phones.set(p.name.toLowerCase(), p.phone);
    }
    const skipped =
      parsed.unreadable > 0 ? ` ${String(parsed.unreadable)} lines were skipped.` : '';
    void this.act(
      async () => {
        const made = await this.session.api.addInvitations(
          this.id,
          parsed.people.map((p) => p.name),
        );
        for (const m of made) this.tokens.set(m.id, m.token);
      },
      `Made ${String(parsed.people.length)} links.${skipped}`,
    );
  };

  private auditPanel() {
    const t = this.tournament ? this.built(this.tournament) : null;
    const lines = this.audit
      ? auditLines(
          this.audit,
          (id) =>
            this.people.find((x) => x.id === id)?.name ??
            this.players?.find((p) => p.personId === id)?.name ??
            'Someone',
          {
            entry: (id) => this.players?.find((p) => p.id === id)?.name ?? 'a player',
            match: (key) => {
              const c = t?.matches.get(key);
              return c ? `${c.slots[0]} vs ${c.slots[1]}` : key;
            },
          },
        )
      : null;
    return html`<rt-audit .lines=${lines}></rt-audit>`;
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
              ${
                config.format === 'double-elimination'
                  ? html`${Object.entries(config.raceToByLosersRound ?? {}).map(
                        ([round, length]) =>
                          html`<dt>Losers round ${round}</dt>
                            <dd>${String(length)}</dd>`,
                      )}
                      ${
                        config.raceToGrandFinal === undefined
                          ? ''
                          : html`<dt>Grand final</dt>
                              <dd>${String(config.raceToGrandFinal)}</dd>`
                      }
                      <dt>Second grand final</dt>
                      <dd>${config.grandFinalReset === false ? 'No' : 'Yes'}</dd>`
                  : ''
              }
              ${
                config.format === 'groups-to-bracket'
                  ? html`<dt>Groups</dt>
                      <dd>${String(config.groups)}</dd>
                      <dt>Going on from each group</dt>
                      <dd>${String(config.advance)}</dd>
                      <dt>Bracket</dt>
                      <dd>
                        ${
                          config.bracket === 'double-elimination'
                            ? 'Double elimination'
                            : 'Single elimination'
                        }
                      </dd>
                      <dt>Games to win a group match</dt>
                      <dd>${String(config.raceToGroup ?? config.raceTo)}</dd>
                      ${
                        config.bracket === 'double-elimination'
                          ? html`<dt>Second grand final</dt>
                              <dd>${config.grandFinalReset === false ? 'No' : 'Yes'}</dd>`
                          : html`<dt>Third-place match</dt>
                              <dd>${config.thirdPlaceMatch === true ? 'Yes' : 'No'}</dd>`
                      }`
                  : ''
              }
              ${
                config.format === 'single-elimination'
                  ? html`<dt>Third-place match</dt>
                      <dd>${config.thirdPlaceMatch === true ? 'Yes' : 'No'}</dd>`
                  : ''
              }`
          : ''
      }
    </dl>`;
  }
}
customElements.define('rt-tournament', RtTournament);
