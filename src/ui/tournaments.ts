import { LitElement, html, nothing } from 'lit';
import { formatPhone } from '../core/phone.ts';
import { TABS, formatRoute, type Tab } from '../core/route.ts';
import { buildBracket, type BracketEntry, type Round } from '../core/bracket.ts';
import {
  buildInviteLink,
  buildInviteText,
  buildSignInText,
  parseInvitees,
  smsHref,
} from '../core/invite.ts';
import { readSettings } from '../core/settings.ts';
import type { InvitationRow, PlayerRow, TournamentRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';

const TAB_LABEL: Record<Tab, string> = {
  bracket: 'Bracket',
  matches: 'Matches',
  players: 'Players',
  rules: 'Rules',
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
        ${TABS.filter((tab) => tab !== 'invite' || this.canDirect).map(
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
      case 'invite':
        return this.invitePanel(t);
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
                  ${this.canDirect && p.personId !== me ? this.signInTools(p) : ''}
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

  /** A director's way to get a player back in on a new phone (ADR 0008). The link is shown once. */
  private signInTools(p: PlayerRow) {
    const token = this.tokens.get(p.personId);
    return html`<div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.25rem">
      <button
        @click=${() => {
          void this.act(async () => {
            this.tokens.set(p.personId, await this.session.api.mintSignInLink(p.personId));
          }, `Sign-in link made for ${p.name}. The text is ready to send.`);
        }}
      >
        Sign-in link for ${p.name}
      </button>
      ${token ? this.sendButtons(buildSignInText(p.name, this.inviteLink(token)), p.name) : ''}
    </div>`;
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
          ? html`<button
              @click=${() => {
                void navigator.share({ text }).catch(() => undefined);
              }}
            >
              Share
            </button>`
          : ''
      }
      <button
        @click=${() => {
          void navigator.clipboard.writeText(text).then(() => {
            this.notice = `The text for ${who} is copied.`;
          });
        }}
      >
        Copy
      </button>`;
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
        style="width:100%;box-sizing:border-box;font:inherit;padding:0.5rem;border-radius:8px;border:1px solid #767680"
      ></textarea>
      <p><button class="primary" @click=${this.addInvites}>Make links</button></p>
      ${
        this.invites.length === 0
          ? html`<p class="muted">No invitations yet.</p>`
          : html`<ul class="plain">
              ${this.invites.map((row) => {
                const phone = this.phones.get(row.name.toLowerCase());
                const token = this.tokens.get(row.id);
                const text = token ? this.inviteText(t, row, token) : '';
                return html`<li
                  style="border:1px solid #c7c7d0;border-radius:8px;padding:0.5rem 0.75rem;margin:0.5rem 0"
                >
                  <strong>${row.name}</strong>
                  <span class="muted"> · ${STATUS_LABEL[row.status]}</span>
                  <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.5rem">
                    ${token ? this.sendButtons(text, row.name) : ''}
                    ${
                      token && phone
                        ? html`<a
                            href=${smsHref(phone, text)}
                            style="display:inline-flex;align-items:center;min-height:44px;padding:0 0.9rem;border:1px solid #767680;border-radius:8px;text-decoration:none"
                            >Text</a
                          >`
                        : ''
                    }
                    <button
                      @click=${() => {
                        void this.act(async () => {
                          this.tokens.set(row.id, await this.session.api.reissueInvitation(row.id));
                        }, `New link made for ${row.name}. The old one no longer works.`);
                      }}
                    >
                      New link
                    </button>
                    <button
                      @click=${() => {
                        void this.act(
                          () => this.session.api.removeInvitation(row.id),
                          `Removed ${row.name}.`,
                        );
                      }}
                    >
                      Remove
                    </button>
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
