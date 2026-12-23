import { LitElement, html } from 'lit';
import { formatRoute } from '../core/route.ts';
import type { InviteInfo } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';
import type { RtTurnstile } from './turnstile.ts';
import './turnstile.ts';

const PROBLEM = {
  used: 'This link was already used. Ask the director for a new one.',
  invalid: 'This link is not valid. Ask the director for a new one.',
  other: 'Something went wrong. Please try again.',
} as const;

/** What a personal invite link opens (ADR 0007): who you are invited as, then one tap to join. */
export class RtClaim extends LitElement {
  static override styles = base;
  static override properties = {
    info: { state: true },
    loaded: { state: true },
    message: { state: true },
    busy: { state: true },
    check: { state: true },
    token: { type: String },
    session: { attribute: false },
    siteKey: { attribute: false },
  };
  declare info: InviteInfo | null;
  declare loaded: boolean;
  declare message: string;
  declare busy: boolean;
  declare check: string;
  declare token: string;
  declare session: SessionStore;
  declare siteKey: string;

  constructor() {
    super();
    this.info = null;
    this.loaded = false;
    this.message = '';
    this.busy = false;
    this.check = '';
    this.token = '';
    this.siteKey = '';
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.session.api.peekInvitation(this.token).then(
      (info) => {
        this.info = info;
        this.loaded = true;
      },
      () => {
        this.message = PROBLEM.other;
        this.loaded = true;
      },
    );
  }

  override render() {
    if (!this.loaded) return html`<p class="muted">Loading…</p>`;
    const info = this.info;
    if (!info) {
      return html`<h1>Invitation</h1>
        <p class=${this.message ? 'error' : ''} role="alert">
          ${this.message || PROBLEM.invalid}
        </p>`;
    }
    const signedIn = this.session.status === 'signedIn';
    // A used link only helps the person who used it, who is still signed in on this device.
    if (info.claimed && !signedIn) {
      return html`<h1>${info.tournamentName}</h1>
        <p role="alert">${PROBLEM.used}</p>`;
    }
    return html`<h1>${info.tournamentName}</h1>
      <p>You are invited to this pool tournament as <strong>${info.invitee}</strong>.</p>
      ${
        info.started
          ? html`<p class="muted">
              It has already started. Join to link this phone to your name; the director adds you to
              the bracket.
            </p>`
          : ''
      }
      ${
        signedIn
          ? ''
          : html`<rt-turnstile
              site-key=${this.siteKey}
              @token=${(e: CustomEvent<string>) => {
                this.check = e.detail;
              }}
            ></rt-turnstile>`
      }
      ${this.message ? html`<p class="error" role="alert">${this.message}</p>` : ''}
      <p>
        <button
          class="primary"
          ?disabled=${this.busy || (!signedIn && this.check === '')}
          @click=${this.join}
        >
          Join
        </button>
      </p>`;
  }

  private readonly join = async (): Promise<void> => {
    if (!this.info) return;
    this.busy = true;
    this.message = '';
    if (this.session.status !== 'signedIn') {
      const problem = await this.session.signInAsGuest(this.check);
      if (problem) {
        this.busy = false;
        this.message = problem;
        this.renderRoot.querySelector<RtTurnstile>('rt-turnstile')?.reset();
        this.check = '';
        return;
      }
    }
    const result = await this.session.api.claimInvitation(this.token);
    if ('problem' in result) {
      this.busy = false;
      this.message = PROBLEM[result.problem];
      return;
    }
    await this.session.reloadProfile();
    location.hash = formatRoute({ name: 'tournament', id: result.id, tab: 'players' });
  };
}
customElements.define('rt-claim', RtClaim);
