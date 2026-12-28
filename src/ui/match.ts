import { diff } from '@djwirzz/bracket-engine';
import { LitElement, html } from 'lit';
import {
  buildTournament,
  type BracketEntry,
  type MatchCard,
  type Tournament,
} from '../core/bracket.ts';
import { formatRoute } from '../core/route.ts';
import { readSettings } from '../core/settings.ts';
import type { PlayerRow, RackRow, ReportRow, TournamentRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { startPolling } from './poll.ts';
import '@djwirzz/components/button';
import { base } from './styles.ts';

/** One match: score it, confirm or dispute it, and, for a director, fix it (ADR 0006, 0010). */
export class RtMatch extends LitElement {
  static override styles = base;
  static override properties = {
    tournament: { state: true },
    players: { state: true },
    reports: { state: true },
    racks: { state: true },
    directors: { state: true },
    error: { state: true },
    notice: { state: true },
    busy: { state: true },
    reopening: { state: true },
    loaded: { state: true },
    session: { attribute: false },
    id: { type: String },
    key: { type: String },
  };
  declare tournament: TournamentRow | null;
  declare players: PlayerRow[];
  declare reports: ReportRow[];
  declare racks: RackRow[];
  declare directors: string[];
  declare error: string;
  declare notice: string;
  declare busy: boolean;
  declare reopening: boolean;
  declare loaded: boolean;
  declare session: SessionStore;
  declare id: string;
  declare key: string;
  private stopPolling: (() => void) | null = null;

  constructor() {
    super();
    this.tournament = null;
    this.players = [];
    this.reports = [];
    this.racks = [];
    this.directors = [];
    this.error = '';
    this.notice = '';
    this.busy = false;
    this.reopening = false;
    this.loaded = false;
    this.id = '';
    this.key = '';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    const api = this.session.api;
    void Promise.all([
      api.getTournament(this.id),
      api.listPlayers(this.id, false),
      api.listDirectorIds(this.id),
    ]).then(
      ([t, p, d]) => {
        this.tournament = t;
        this.players = p;
        this.directors = d;
        this.loaded = true;
      },
      () => {
        this.error = 'Could not load this match.';
        this.loaded = true;
      },
    );
    void this.refresh();
    this.stopPolling = startPolling(() => void this.refresh(), 10_000);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.stopPolling?.();
  }

  /** Reads the reports and racks again. A failed poll keeps what is on screen. */
  private async refresh(): Promise<void> {
    try {
      const [reports, racks] = await Promise.all([
        this.session.api.listReports(this.id),
        this.session.api.listRacks(this.id),
      ]);
      this.reports = reports;
      this.racks = racks;
    } catch {
      /* keep the last good view */
    }
  }

  private get me(): string | null {
    return this.session.status === 'signedIn' ? (this.session.profile?.id ?? null) : null;
  }

  private get canDirect(): boolean {
    const me = this.me;
    if (me === null || this.session.mode !== 'director') return false;
    return this.session.profile?.is_owner === true || this.directors.includes(me);
  }

  private built(reports = this.reports): Tournament | null {
    const settings = this.tournament ? readSettings(this.tournament.settings) : null;
    if (!settings) return null;
    const entries: BracketEntry[] = this.players.map((p) => ({
      id: p.id,
      personId: p.personId,
      name: p.name,
      seed: p.seed,
      withdrawn: p.withdrawn,
    }));
    return buildTournament(settings, entries, reports, this.racks);
  }

  private async run(work: () => Promise<void>, done = ''): Promise<void> {
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      await work();
      this.notice = done;
    } catch (e: unknown) {
      this.error = e instanceof Error ? e.message : 'That did not work. Please try again.';
    }
    await this.refresh();
    this.busy = false;
  }

  override render() {
    if (!this.loaded) return html`<p class="muted">Loading…</p>`;
    const t = this.built();
    const card = t?.matches.get(this.key);
    const back = html`<p>
      <a href=${formatRoute({ name: 'tournament', id: this.id, tab: 'matches' })}
        >Back to matches</a
      >
    </p>`;
    if (!t || !card) {
      return html`${back}
        <p>That match was not found.</p>
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}`;
    }
    const [ea, eb] = card.entries;
    const title = t.rounds.find((r) => r.matches.includes(card))?.title ?? '';
    return html`${back}
      <h1>${card.slots[0]} vs ${card.slots[1]}</h1>
      <p class="muted">${title} · first to ${String(card.raceTo)}</p>
      ${ea && eb ? this.scoreboard(t, card, ea, eb) : html`<p>Waiting for earlier matches.</p>`}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
      ${this.notice ? html`<p role="status">${this.notice}</p>` : ''}`;
  }

  private name(id: string): string {
    return this.players.find((p) => p.id === id)?.name ?? 'Player';
  }

  private scoreboard(t: Tournament, card: MatchCard, ea: string, eb: string) {
    const view = t.views.get(card.id);
    const report = this.reports.find((r) => r.matchKey === card.id);
    const score = view?.score ?? [0, 0];
    const confirmed = card.play === 'confirmed';
    const provisional = card.play === 'provisional';
    const me = this.me;
    const myEntry = this.players.find((p) => p.personId === me && !p.withdrawn)?.id ?? null;
    const isPlayer = myEntry !== null && (myEntry === ea || myEntry === eb);
    const iAmReporter = report !== undefined && report.reporter === me;
    const ref = { tournament: this.id, key: card.id, entryA: ea, entryB: eb };
    const live = view?.racks ?? [];
    const next = live.length + 1;
    const canScore =
      isPlayer && !confirmed && !provisional && card.status === 'ready' && (!report || iAmReporter);
    const rackButton = (entry: string) =>
      html`<pb-button
        variant="secondary"
        size="large"
        style="--pb-button-min-height: 64px; width: 100%"
        ?disabled=${this.busy}
        @click=${() => {
          void this.run(
            () => this.session.api.reportRack(ref, crypto.randomUUID(), next, entry),
            `Rack ${String(next)} to ${this.name(entry)}.`,
          );
        }}
      >
        ${this.name(entry)} won this rack
      </pb-button>`;
    const last = live[live.length - 1];
    return html`<section aria-label="Score">
        <p style="font-size:1.6rem;margin:0.5rem 0" aria-live="polite">
          ${this.name(ea)} <strong>${String(score[0])}</strong> –
          <strong>${String(score[1])}</strong>
          ${this.name(eb)}
        </p>
        <p>${this.statusLine(card, report, iAmReporter, isPlayer)}</p>
      </section>
      ${
        canScore
          ? html`<div style="display:grid;gap:0.75rem;margin:1rem 0">
              ${rackButton(ea)} ${rackButton(eb)}
            </div>`
          : ''
      }
      ${
        isPlayer && iAmReporter && !confirmed && last
          ? html`<p>
              <pb-button
                variant="secondary"
                ?disabled=${this.busy}
                @click=${() => {
                  void this.run(() => this.session.api.voidRack(last.id), 'Last rack undone.');
                }}
              >
                Undo last rack
              </pb-button>
            </p>`
          : ''
      }
      ${
        isPlayer && report && !iAmReporter && provisional
          ? html`<div style="display:flex;gap:0.75rem;flex-wrap:wrap;margin:1rem 0">
              <pb-button
                variant="primary"
                size="large"
                style="--pb-button-min-height: 64px; width: 100%"
                ?disabled=${this.busy}
                @click=${() => {
                  void this.run(
                    () => this.session.api.confirmMatch(this.id, card.id),
                    'Result confirmed.',
                  );
                }}
              >
                Confirm result
              </pb-button>
              <pb-button
                variant="secondary"
                size="large"
                style="--pb-button-min-height: 64px; width: 100%"
                ?disabled=${this.busy}
                @click=${() => {
                  void this.run(
                    () => this.session.api.disputeMatch(this.id, card.id),
                    'Disputed. A director will look at it.',
                  );
                }}
              >
                Dispute
              </pb-button>
            </div>`
          : ''
      }
      ${this.canDirect ? this.directorTools(t, card, ref, view?.racks ?? [], next) : ''}`;
  }

  private statusLine(
    card: MatchCard,
    report: ReportRow | undefined,
    iAmReporter: boolean,
    isPlayer: boolean,
  ): string {
    if (card.play === 'confirmed') return `Final: ${card.winnerName ?? ''} won.`;
    if (card.disputed) return 'Disputed. A director will sort it out.';
    if (card.play === 'provisional') {
      return isPlayer && iAmReporter
        ? 'Result sent. Waiting for the other player to confirm.'
        : 'Provisional result. Waiting for the other player to confirm.';
    }
    if (!report)
      return card.status === 'ready' ? 'Not started. The first player to score keeps score.' : '';
    return iAmReporter ? 'You are keeping score.' : 'The other player is keeping score.';
  }

  private directorTools(
    t: Tournament,
    card: MatchCard,
    ref: { tournament: string; key: string; entryA: string; entryB: string },
    live: { id: string; rackNo: number; winner: string }[],
    next: number,
  ) {
    const confirmed = card.play === 'confirmed';
    const provisional = card.play === 'provisional';
    const last = live[live.length - 1];
    const add = (entry: string) =>
      html`<pb-button
        variant="secondary"
        ?disabled=${this.busy || provisional}
        @click=${() => {
          void this.run(
            () => this.session.api.directorSetRack(ref, crypto.randomUUID(), next, entry),
            `Rack ${String(next)} added for ${this.name(entry)}.`,
          );
        }}
      >
        Add rack for ${this.name(entry)}
      </pb-button>`;
    return html`<section aria-label="Director tools" style="margin-top:1.5rem">
      <h2>Director</h2>
      ${
        confirmed
          ? this.reopenPanel(t, card)
          : html`<div style="display:flex;gap:0.5rem;flex-wrap:wrap">
              ${add(ref.entryA)} ${add(ref.entryB)}
              ${
                last
                  ? html`<pb-button
                      variant="secondary"
                      ?disabled=${this.busy}
                      @click=${() => {
                        void this.run(
                          () => this.session.api.directorVoidRack(last.id),
                          'Last rack removed.',
                        );
                      }}
                    >
                      Remove last rack
                    </pb-button>`
                  : ''
              }
              ${
                provisional || card.disputed
                  ? html`<pb-button
                      variant="primary"
                      ?disabled=${this.busy}
                      @click=${() => {
                        void this.run(
                          () => this.session.api.confirmMatch(this.id, card.id),
                          'Confirmed as it stands.',
                        );
                      }}
                    >
                      Confirm as it stands
                    </pb-button>`
                  : ''
              }
            </div>`
      }
    </section>`;
  }

  /** Reopening changes the bracket, so the engine's diff is shown before it is saved. */
  private reopenPanel(t: Tournament, card: MatchCard) {
    if (!this.reopening) {
      return html`<pb-button
        variant="secondary"
        @click=${() => {
          this.reopening = true;
        }}
      >
        Reopen this match
      </pb-button>`;
    }
    const reports = this.reports.map((r) =>
      r.matchKey === card.id ? { ...r, confirmed: false } : r,
    );
    const after = this.built(reports);
    const d = after ? diff(t.state, after.state) : null;
    const others = (d?.undone ?? []).filter((id) => id !== card.id);
    const label = (id: string): string => {
      const c = t.matches.get(id);
      return c ? `${c.slots[0]} vs ${c.slots[1]}` : id;
    };
    const champion = d?.changes.find((c) => c.kind === 'champion' && c.before !== null);
    return html`<div role="group" aria-label="Reopen this match">
      <p>Reopening takes this result back. It will no longer count until it is confirmed again.</p>
      ${
        others.length > 0
          ? html`<p>These later matches would be undone:</p>
              <ul>
                ${others.map((id) => html`<li>${label(id)}</li>`)}
              </ul>`
          : html`<p class="muted">No later match depends on it.</p>`
      }
      ${champion ? html`<p>The champion would no longer be decided.</p>` : ''}
      <div style="display:flex;gap:0.5rem">
        <pb-button
          variant="primary"
          ?disabled=${this.busy}
          @click=${() => {
            this.reopening = false;
            void this.run(() => this.session.api.reopenMatch(this.id, card.id), 'Match reopened.');
          }}
        >
          Yes, reopen
        </pb-button>
        <pb-button
          variant="secondary"
          @click=${() => {
            this.reopening = false;
          }}
        >
          Cancel
        </pb-button>
      </div>
    </div>`;
  }
}
customElements.define('rt-match', RtMatch);
