import { LitElement, html, type TemplateResult } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { loadConfig } from '../config.ts';
import { parseRoute, type Route } from '../core/route.ts';
import { SessionStore } from '../store/session.ts';
import './claim.ts';
import './claim.ts';
import './create.ts';
import './match.ts';
import './header.ts';
import './settings.ts';
import './signin.ts';
import './tournaments.ts';
import { base } from './styles.ts';

/** The shell: header, hash router and the page for the current route. Read-only for now. */
export class RtApp extends LitElement {
  static override styles = base;
  static override properties = { route: { state: true }, version: { state: true } };
  declare route: Route;
  declare version: number;
  private readonly config = loadConfig();
  private readonly session = this.config ? new SessionStore(this.config) : null;

  constructor() {
    super();
    this.route = parseRoute(location.hash);
    this.version = 0;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('hashchange', this.onHash);
    this.session?.addEventListener('change', this.onChange);
    void this.session?.init();
  }

  override disconnectedCallback(): void {
    window.removeEventListener('hashchange', this.onHash);
    this.session?.removeEventListener('change', this.onChange);
    super.disconnectedCallback();
  }

  private readonly onHash = (): void => {
    this.route = parseRoute(location.hash);
  };
  private readonly onChange = (): void => {
    this.version++;
  };

  override render() {
    const s = this.session;
    if (!s || !this.config) {
      return html`<main style="padding:1rem">
        <h1>rack-tournaments</h1>
        <p role="alert">
          This build is missing its settings, so it cannot connect. See .env.example.
        </p>
      </main>`;
    }
    return html`<rt-header .session=${s} .version=${this.version}></rt-header>
      <main style="padding:1rem;max-width:40rem;margin:0 auto">
        ${s.status === 'loading' ? html`<p class="muted">Loading…</p>` : this.page(s, this.config.turnstileSiteKey)}
      </main>`;
  }

  private page(s: SessionStore, siteKey: string): TemplateResult {
    const r = this.route;
    // keyed: a new page element per route, sign-in state and view mode, so its data is loaded afresh.
    switch (r.name) {
      case 'signin':
        if (s.status === 'signedIn' && s.profile) {
          location.hash = '#/';
          return html``;
        }
        return html`<rt-signin
          .phoneLogin=${this.config?.phoneLogin === true}
          .session=${s}
          .siteKey=${siteKey}
          @signed-in=${() => {
            location.hash = '#/';
          }}
        ></rt-signin>`;
      case 'claim':
        // Signing in as a guest changes the status mid-claim, so this page is keyed on the token only.
        return html`${keyed(
          r.token,
          html`<rt-claim .session=${s} .token=${r.token} .siteKey=${siteKey}></rt-claim>`,
        )}`;
      case 'new':
        return html`${keyed(s.mode, html`<rt-create .session=${s}></rt-create>`)}`;
      case 'settings':
        return html`<rt-settings
          .session=${s}
          .inviteBase=${this.config?.inviteBase}
        ></rt-settings>`;
      case 'match':
        return html`${keyed(
          `${r.id}|${r.key}|${s.status}|${s.mode}`,
          html`<rt-match
            .session=${s}
            .id=${r.id}
            .key=${r.key}
            .bundle=${r.bundle ?? ''}
          ></rt-match>`,
        )}`;
      case 'tournament':
        return html`${keyed(
          `${r.id}|${s.status}|${s.mode}`,
          html`<rt-tournament
            .session=${s}
            .id=${r.id}
            .tab=${r.tab}
            .inviteBase=${this.config?.inviteBase}
          ></rt-tournament>`,
        )}`;
      case 'home':
        return html`${keyed(`${s.status}|${s.mode}`, html`<rt-home .session=${s}></rt-home>`)}`;
    }
  }
}
customElements.define('rt-app', RtApp);
