import { LitElement, html } from 'lit';
import type { SessionStore } from '../store/session.ts';
import { base } from './styles.ts';

/** Display name and "Hide my number" (ADR 0004). Directors still see a hidden number. */
export class RtSettings extends LitElement {
  static override styles = base;
  static override properties = { message: { state: true }, session: { attribute: false } };
  declare message: string;
  declare session: SessionStore;

  constructor() {
    super();
    this.message = '';
  }

  override render() {
    const p = this.session.profile;
    if (!p) return html`<p class="muted">Sign in to change your settings.</p>`;
    return html`<h1>Settings</h1>
      <form @submit=${this.save}>
        <label for="name">Name shown to everyone</label>
        <input id="name" name="name" maxlength="40" required .value=${p.display_name} />
        <p>
          <label style="display:flex;gap:0.5rem;align-items:center">
            <input type="checkbox" name="hide" .checked=${p.hide_phone} />
            Hide my number from other players
          </label>
        </p>
        <p class="muted">Directors of a tournament you are in can always see it.</p>
        <button class="primary">Save</button>
        ${this.message ? html`<p role="status">${this.message}</p>` : ''}
      </form>`;
  }

  private readonly save = async (e: Event): Promise<void> => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
    const hide = (form.elements.namedItem('hide') as HTMLInputElement).checked;
    try {
      await this.session.saveProfile(name, hide);
      this.message = 'Saved.';
    } catch {
      this.message = 'Could not save your settings.';
    }
  };
}
customElements.define('rt-settings', RtSettings);
