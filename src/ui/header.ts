import { LitElement, html } from 'lit';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';

export class RtHeader extends LitElement {
  static override styles = base;
  static override properties = { session: { attribute: false }, version: { type: Number } };
  declare session: SessionStore;
  /** Changes whenever the session store does, so the header redraws. */
  declare version: number;

  constructor() {
    super();
    this.version = 0;
  }

  override render() {
    const s = this.session;
    const modes = s.modes;
    return html`<header
      style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;padding:0.5rem 1rem;border-bottom:1px solid var(--pb-color-line)"
    >
      <a href="#/" style="font-weight:700;margin-right:auto;text-decoration:none"
        >rack-tournaments</a
      >
      ${
        modes.length > 1
          ? html`<div role="group" aria-label="View as" style="display:flex;gap:0.25rem">
              ${modes.map(
                (m) =>
                  html`<button
                    aria-pressed=${s.mode === m ? 'true' : 'false'}
                    @click=${() => {
                      s.setMode(m);
                    }}
                  >
                    ${m === 'player' ? 'Player' : 'Director'}
                  </button>`,
              )}
            </div>`
          : ''
      }
      ${
        s.status === 'signedIn'
          ? html`<a href="#/settings">${s.profile?.display_name ?? 'Settings'}</a>
              <button
                @click=${() => {
                  void s.signOut();
                }}
              >
                Sign out
              </button>`
          : s.status === 'guest'
            ? html`<a href="#/signin">Sign in</a>`
            : ''
      }
    </header>`;
  }
}
customElements.define('rt-header', RtHeader);
