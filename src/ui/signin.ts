import { LitElement, html } from 'lit';
import { normalizeUsPhone } from '../core/phone.ts';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';
import type { RtTurnstile } from './turnstile.ts';
import './turnstile.ts';

/** Phone number, the check, then the texted code (ADR 0003). The number and code are never logged. */
export class RtSignin extends LitElement {
  static override styles = base;
  static override properties = {
    step: { state: true },
    message: { state: true },
    busy: { state: true },
    token: { state: true },
    session: { attribute: false },
    siteKey: { attribute: false },
    phoneLogin: { attribute: false },
  };
  declare step: 'phone' | 'code';
  declare message: string;
  declare busy: boolean;
  declare token: string;
  declare session: SessionStore;
  declare siteKey: string;
  declare phoneLogin: boolean;
  private e164 = '';

  constructor() {
    super();
    this.step = 'phone';
    this.message = '';
    this.busy = false;
    this.token = '';
    this.siteKey = '';
    this.phoneLogin = false;
  }

  override render() {
    if (!this.phoneLogin) {
      return html`<h1>Sign in</h1>
        <p>
          Open the personal link your director sent you. It signs this phone in; there is no
          password and no code.
        </p>
        <p class="muted">
          Lost your phone or signed out? Ask your director for a new link, or use the one you saved
          in Settings.
        </p>`;
    }
    return html`<h1>Sign in</h1>
      ${this.step === 'phone' ? this.phoneForm() : this.codeForm()}
      ${this.message ? html`<p class="error" role="alert">${this.message}</p>` : ''}`;
  }

  private phoneForm() {
    return html`<form @submit=${this.send}>
      <label for="phone">US mobile number</label>
      <input
        id="phone"
        name="phone"
        type="tel"
        inputmode="tel"
        autocomplete="tel-national"
        required
      />
      <p class="muted">We text you a code. US numbers only.</p>
      <rt-turnstile
        site-key=${this.siteKey}
        @token=${(e: CustomEvent<string>) => {
          this.token = e.detail;
        }}
      ></rt-turnstile>
      <p><button class="primary" ?disabled=${this.busy || this.token === ''}>Send code</button></p>
    </form>`;
  }

  private codeForm() {
    return html`<form @submit=${this.verify}>
      <label for="code">Code from the text</label>
      <input
        id="code"
        name="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        pattern="[0-9]{6}"
        maxlength="6"
        required
      />
      <p><button class="primary" ?disabled=${this.busy}>Sign in</button></p>
      <p>
        <button
          type="button"
          @click=${() => {
            this.step = 'phone';
            this.message = '';
          }}
        >
          Use a different number
        </button>
      </p>
    </form>`;
  }

  private readonly send = async (e: Event): Promise<void> => {
    e.preventDefault();
    const input = this.renderRoot.querySelector<HTMLInputElement>('#phone');
    const parsed = normalizeUsPhone(input?.value ?? '');
    if (!parsed.ok) {
      this.message = 'Enter a US number with 10 digits.';
      return;
    }
    this.busy = true;
    this.message = '';
    const problem = await this.session.requestCode(parsed.e164, this.token);
    this.busy = false;
    if (problem) {
      this.message = problem;
      this.renderRoot.querySelector<RtTurnstile>('rt-turnstile')?.reset();
      return;
    }
    this.e164 = parsed.e164;
    this.step = 'code';
  };

  private readonly verify = async (e: Event): Promise<void> => {
    e.preventDefault();
    const input = this.renderRoot.querySelector<HTMLInputElement>('#code');
    this.busy = true;
    this.message = '';
    const problem = await this.session.verifyCode(this.e164, input?.value.trim() ?? '');
    this.busy = false;
    if (problem) {
      this.message = problem;
      return;
    }
    this.dispatchEvent(new CustomEvent('signed-in'));
  };
}
customElements.define('rt-signin', RtSignin);
