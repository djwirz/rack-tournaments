import { LitElement, html } from 'lit';
import { normalizeUsPhone } from '../core/phone.ts';
import { GUIDE_URL } from '../config.ts';
import type { SessionStore } from '../store/session.ts';
import '@djwirzz/components/button';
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
    guestsOn: { state: true },
  };
  declare step: 'phone' | 'code';
  declare message: string;
  declare busy: boolean;
  declare token: string;
  declare session: SessionStore;
  declare siteKey: string;
  declare phoneLogin: boolean;
  declare guestsOn: boolean;
  private e164 = '';

  constructor() {
    super();
    this.step = 'phone';
    this.message = '';
    this.busy = false;
    this.token = '';
    this.siteKey = '';
    this.phoneLogin = false;
    this.guestsOn = false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.session.api.guestSigninOpen().then(
      (on) => {
        this.guestsOn = on;
      },
      () => undefined,
    );
  }

  override render() {
    if (!this.phoneLogin) {
      return html`<h1>Sign in</h1>
        ${this.guestsOn ? this.guestForm() : ''}
        <p>
          Have a personal link from your director? Open it. It signs this phone in; there is no
          password and no code.
        </p>
        <p class="muted">
          Lost your phone or signed out? Ask your director for a new link, or use the one you saved
          in Settings.
        </p>
        ${this.message ? html`<p class="error" role="alert">${this.message}</p>` : ''}
        ${this.about()}`;
    }
    return html`<h1>Sign in</h1>
      ${this.step === 'phone' ? this.phoneForm() : this.codeForm()}
      ${this.message ? html`<p class="error" role="alert">${this.message}</p>` : ''} ${this.about()}`;
  }

  /** A way in for people who have not seen the guide: plain words about what this is. */
  private about() {
    return html`<p>
      <a href=${GUIDE_URL} target="_blank" rel="noopener">What is this? (opens a new tab)</a>
    </p>`;
  }

  private guestForm() {
    return html`<form @submit=${this.guest}>
      <label for="guest-name">Your name</label>
      <input id="guest-name" name="name" maxlength="40" autocomplete="given-name" required />
      <p class="muted">
        No password and no number. This phone remembers you; a director can get you back in if it
        forgets.
      </p>
      <rt-turnstile
        site-key=${this.siteKey}
        @token=${(e: CustomEvent<string>) => {
          this.token = e.detail;
        }}
      ></rt-turnstile>
      <p>
        <pb-button variant="primary" type="submit" ?disabled=${this.busy || this.token === ''}>
          Continue as a guest
        </pb-button>
      </p>
    </form>`;
  }

  private readonly guest = async (e: Event): Promise<void> => {
    e.preventDefault();
    const input = this.renderRoot.querySelector<HTMLInputElement>('#guest-name');
    this.busy = true;
    this.message = '';
    const problem = await this.session.continueAsGuest(input?.value.trim() ?? '', this.token);
    this.busy = false;
    if (problem) {
      this.message = problem;
      this.renderRoot.querySelector<RtTurnstile>('rt-turnstile')?.reset();
      this.token = '';
      return;
    }
    this.dispatchEvent(new CustomEvent('signed-in'));
  };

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
      <p>
        <pb-button variant="primary" type="submit" ?disabled=${this.busy || this.token === ''}
          >Send code</pb-button
        >
      </p>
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
      <p><pb-button variant="primary" type="submit" ?disabled=${this.busy}>Sign in</pb-button></p>
      <p>
        <pb-button
          variant="secondary"
          type="button"
          @click=${() => {
            this.step = 'phone';
            this.message = '';
          }}
        >
          Use a different number
        </pb-button>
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
