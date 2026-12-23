import { LitElement, html } from 'lit';

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => {
      resolve();
    };
    s.onerror = () => {
      loading = null;
      reject(new Error('The check could not load.'));
    };
    document.head.append(s);
  });
  return loading;
}

/** Cloudflare Turnstile (ADR 0003). Fires `token` with the token in `detail` once the check passes. */
export class RtTurnstile extends LitElement {
  static override properties = {
    siteKey: { type: String, attribute: 'site-key' },
    failed: { state: true },
  };
  declare siteKey: string;
  declare failed: boolean;
  private widget: string | undefined;

  constructor() {
    super();
    this.siteKey = '';
    this.failed = false;
  }

  override render() {
    return html`<div id="box"></div>
      ${
        this.failed
          ? html`<p role="alert">The check could not load. Reload the page and try again.</p>`
          : ''
      }`;
  }

  override firstUpdated(): void {
    void load()
      .then(() => {
        const box = this.renderRoot.querySelector<HTMLElement>('#box');
        if (!box || !window.turnstile) throw new Error('missing');
        this.widget = window.turnstile.render(box, {
          sitekey: this.siteKey,
          callback: (token: string) => {
            this.dispatchEvent(new CustomEvent('token', { detail: token }));
          },
          'expired-callback': () => {
            this.dispatchEvent(new CustomEvent('token', { detail: '' }));
          },
        });
      })
      .catch(() => {
        this.failed = true;
      });
  }

  reset(): void {
    this.dispatchEvent(new CustomEvent('token', { detail: '' }));
    window.turnstile?.reset(this.widget);
  }
}
customElements.define('rt-turnstile', RtTurnstile);
