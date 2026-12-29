import { diff } from '@djwirzz/bracket-engine';
import { LitElement, html } from 'lit';
import {
  buildTournament,
  type BracketEntry,
  type MatchCard,
  type Tournament,
} from '../core/bracket.ts';
import { checkBack, encodeOut, parseBack } from '../core/playnow.ts';
import { formatRoute } from '../core/route.ts';
import { clockBase } from '../config.ts';
import { readSettings } from '../core/settings.ts';
import type { OverrideRow, PlayerRow, RackRow, ReportRow, TournamentRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { startPolling } from './poll.ts';
import '@djwirzz/components/button';
import '@djwirzz/components/match-table';
import { base } from './styles.ts';

/** One match: score it, confirm or dispute it, and, for a director, fix it (ADR 0006, 0010). */
export class RtMatch extends LitElement {
  static override styles = base;
  static override properties = {
    tournament: { state: true },
    players: { state: true },
    reports: { state: true },
    racks: { state: true },
    overrides: { state: true },
    directors: { state: true },
    error: { state: true },
    notice: { state: true },
    busy: { state: true },
    reopening: { state: true },
    loaded: { state: true },
    code: { state: true },
    session: { attribute: false },
    id: { type: String },
    key: { type: String },
    bundle: { type: String },
  };
  declare tournament: TournamentRow | null;
  declare players: PlayerRow[];
  declare reports: ReportRow[];
  declare racks: RackRow[];
  declare overrides: OverrideRow[];
  declare directors: string[];
  declare error: string;
  declare notice: string;
  declare busy: boolean;
  declare reopening: boolean;
  declare loaded: boolean;
  declare session: SessionStore;
  declare id: string;
  declare key: string;
  declare bundle: string;
  declare code: string;
  private stopPolling: (() => void) | null = null;

  constructor() {
    super();
    this.tournament = null;
    this.players = [];
    this.reports = [];
    this.racks = [];
    this.overrides = [];
    this.directors = [];
    this.error = '';
    this.notice = '';
    this.busy = false;
    this.reopening = false;
    this.loaded = false;
    this.id = '';
    this.key = '';
    this.bundle = '';
    this.code = '';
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
    this.code = this.bundle;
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
      // The director's changes count here too: a withdrawal, a forfeit, a changed length or a set
      // place all change who plays this match and how long it is (found by the full-stack tests).
      const [reports, racks, overrides] = await Promise.all([
        this.session.api.listReports(this.id),
        this.session.api.listRacks(this.id),
        this.session.api.listOverrides(this.id),
      ]);
      this.reports = reports;
      this.racks = racks;
      this.overrides = overrides;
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
    return buildTournament(settings, entries, reports, this.racks, this.overrides);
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
    return html`${back}
      <h1>${card.slots[0]} vs ${card.slots[1]}</h1>
      ${card.misreported ? this.misreported(card) : ''}
      ${ea && eb ? this.scoreboard(t, card, ea, eb) : html`<p>Waiting for earlier matches.</p>`}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
      ${this.notice ? html`<p role="status">${this.notice}</p>` : ''}`;
  }

  /** A stored result names two other players than the bracket has here: it counts for nothing. */
  private misreported(card: MatchCard) {
    return html`<section aria-label="Wrong players" style="margin:0 0 1rem">
      <p role="alert">
        A result was entered for this match with other players, so it does not count and nobody can
        score this match until it is cleared. ${this.canDirect ? '' : 'Ask a director to clear it.'}
      </p>
      ${
        this.canDirect
          ? html`<p class="muted">
                Clearing it removes that result and its racks. It changes nothing in the bracket,
                and is written to the audit log.
              </p>
              <pb-button
                variant="primary"
                ?disabled=${this.busy}
                @click=${() => {
                  void this.run(
                    () => this.session.api.clearReport(this.id, card.id),
                    'The result was cleared.',
                  );
                }}
              >
                Clear this result
              </pb-button>`
          : ''
      }
    </section>`;
  }

  private name(id: string): string {
    return this.players.find((p) => p.id === id)?.name ?? 'Player';
  }

  private scoreboard(t: Tournament, card: MatchCard, ea: string, eb: string) {
    const view = t.views.get(card.id);
    const report = this.reports.find((r) => r.matchKey === card.id);
    const confirmed = card.play === 'confirmed';
    const provisional = card.play === 'provisional';
    const me = this.me;
    const myEntry = this.players.find((p) => p.personId === me && !p.withdrawn)?.id ?? null;
    const isPlayer = myEntry !== null && (myEntry === ea || myEntry === eb);
    const iAmReporter = report !== undefined && report.reporter === me;
    const ref = { tournament: this.id, key: card.id, entryA: ea, entryB: eb };
    const live = view?.racks ?? [];
    const next = live.length + 1;
    const last = live[live.length - 1];
    const canScore =
      isPlayer && !confirmed && !provisional && card.status === 'ready' && (!report || iAmReporter);
    const title = t.rounds.find((r) => r.matches.includes(card))?.title ?? '';
    // The shared match table (ADR 0011) only shows and asks; the rules stay in pool-match, and what
    // is stored goes through the same API calls as before.
    return html`<pb-match-table
        label="${this.name(ea)} vs ${this.name(eb)}"
        .sides=${[
          { id: ea, name: this.name(ea) },
          { id: eb, name: this.name(eb) },
        ]}
        .score=${view?.score ?? [0, 0]}
        race-to=${String(card.raceTo)}
        status=${view?.status ?? 'inProgress'}
        winner=${view?.winner ?? ''}
        .canScore=${canScore ? [ea, eb] : []}
        ?can-undo=${isPlayer && iAmReporter && !confirmed && last !== undefined}
        ?can-confirm=${isPlayer && report !== undefined && !iAmReporter && provisional}
        ?can-dispute=${isPlayer && report !== undefined && !iAmReporter && provisional}
        ?busy=${this.busy}
        @pb-rack-won=${(e: CustomEvent<{ side: string }>) => {
          void this.run(
            () => this.session.api.reportRack(ref, crypto.randomUUID(), next, e.detail.side),
            `Rack ${String(next)} to ${this.name(e.detail.side)}.`,
          );
        }}
        @pb-undo=${() => {
          if (last) void this.run(() => this.session.api.voidRack(last.id), 'Last rack undone.');
        }}
        @pb-confirm=${() => {
          void this.run(() => this.session.api.confirmMatch(this.id, card.id), 'Result confirmed.');
        }}
        @pb-dispute=${() => {
          void this.run(
            () => this.session.api.disputeMatch(this.id, card.id),
            'Disputed. A director will look at it.',
          );
        }}
      >
        <div slot="band">${title} · first to ${String(card.raceTo)}</div>
        <div slot="footer">
          <p>${this.statusLine(card, report, iAmReporter, isPlayer)}</p>
          ${this.canDirect ? this.directorTools(t, card, ref, live, next) : ''}
        </div>
      </pb-match-table>
      ${canScore ? this.clockSection(card, ea, eb) : ''}`;
  }

  /** Played on the clock (ADR 0019): open it with this match, and send its result back here. */
  private clockSection(card: MatchCard, ea: string, eb: string) {
    const base = clockBase();
    const send = (): void => {
      const parsed = parseBack(this.code);
      if (!parsed.ok) {
        this.error = parsed.reason;
        return;
      }
      const checked = checkBack(parsed.back, {
        key: card.id,
        entryA: ea,
        entryB: eb,
        raceTo: card.raceTo,
      });
      if (!checked.ok) {
        this.error = checked.reason;
        return;
      }
      const ref = { tournament: this.id, key: card.id, entryA: ea, entryB: eb };
      void this.run(async () => {
        await this.session.api.reportSeries(ref, checked.racks);
        this.code = '';
        window.location.hash = formatRoute({ name: 'match', id: this.id, key: card.id });
      }, 'Result sent from the clock. Waiting for the other player to confirm.');
    };
    const out = base
      ? `${base.replace(/#.*$/, '')}#${encodeOut({
          match: card.id,
          players: [
            { id: ea, name: this.name(ea) },
            { id: eb, name: this.name(eb) },
          ],
          raceTo: card.raceTo,
          returnTo: `${window.location.href.split('#')[0] ?? ''}${formatRoute({ name: 'match', id: this.id, key: card.id })}`,
        })}`
      : null;
    return html`<section aria-label="Played on the clock" style="margin-top:1rem">
      <h2>Played it on the clock?</h2>
      ${out ? html`<p><a href=${out}>Open this match in the clock</a></p>` : ''}
      <label>
        Result from the clock
        <textarea
          rows="2"
          style="width:100%"
          .value=${this.code}
          @input=${(e: Event) => {
            this.code = (e.target as HTMLTextAreaElement).value;
          }}
        ></textarea>
      </label>
      <pb-button
        variant="secondary"
        ?disabled=${this.busy || this.code.trim() === ''}
        @click=${send}
      >
        Send result
      </pb-button>
    </section>`;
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
