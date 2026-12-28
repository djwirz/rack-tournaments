import { LitElement, html } from 'lit';
import { formatRoute } from '../core/route.ts';
import type { ClaimProblem, LinkInfo } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import '@djwirzz/components/button';
import { base } from './styles.ts';
import type { RtTurnstile } from './turnstile.ts';
import './turnstile.ts';

const PROBLEM: Record<ClaimProblem, string> = {
  used: 'This link was already used. Ask for a new one.',
  invalid: 'This link is not valid. Ask for a new one.',
  expired: 'This link has expired. Ask for a new one.',
  off: 'Links are switched off right now. Ask the owner.',
  signedin:
    'This phone is already signed in as someone else. Sign out first, then open the link again.',
  other: 'Something went wrong. Please try again.',
};

const BUTTON = { invite: 'Join', signin: 'Sign in', owner: 'Set up' } as const;

/** What any personal link opens (ADRs 0007 and 0008): who it is for, then one tap. */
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
  declare info: LinkInfo | null;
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
    this.session.api.peekLink(this.token).then(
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
      return html`<h1>Link</h1>
        <p class=${this.message ? 'error' : ''} role="alert">
          ${this.message || PROBLEM.invalid}
        </p>`;
    }
    const signedIn = this.session.status === 'signedIn';
    const title = info.tournamentName ?? 'Pool tournaments';
    // A used link only helps the person who used it, who is still signed in on this device.
    if (info.used && !signedIn)
      return html`<h1>${title}</h1>
        <p role="alert">${PROBLEM.used}</p>`;
    if (info.expired)
      return html`<h1>${title}</h1>
        <p role="alert">${PROBLEM.expired}</p>`;
    if (!info.enabled)
      return html`<h1>${title}</h1>
        <p role="alert">${PROBLEM.off}</p>`;
    return html`<h1>${title}</h1>
      ${this.intro(info)}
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
        <pb-button
          variant="primary"
          ?disabled=${this.busy || (!signedIn && this.check === '')}
          @click=${this.join}
        >
          ${BUTTON[info.kind]}
        </pb-button>
      </p>`;
  }

  private intro(info: LinkInfo) {
    if (info.kind === 'signin') {
      return html`<p>
        This signs this phone in as <strong>${info.name}</strong>. Any other phone signed in as them
        stops working.
      </p>`;
    }
    if (info.kind === 'owner') {
      return html`<p>Set up <strong>${info.name}</strong> as the owner of this site.</p>`;
    }
    return html`<p>You are invited to this pool tournament as <strong>${info.name}</strong>.</p>
      ${
        info.started
          ? html`<p class="muted">
              It has already started. Join to link this phone to your name; the director adds you to
              the bracket.
            </p>`
          : ''
      }`;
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
    const result = await this.session.api.claimLink(this.token);
    if ('problem' in result) {
      this.busy = false;
      this.message = PROBLEM[result.problem];
      return;
    }
    await this.session.reloadProfile();
    location.hash = result.tournamentId
      ? formatRoute({ name: 'tournament', id: result.tournamentId, tab: 'players' })
      : '#/';
  };
}
customElements.define('rt-claim', RtClaim);
