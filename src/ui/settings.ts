import { cleanName } from '../core/names.ts';
import { LitElement, html } from 'lit';
import { ABANDONED_DAYS, abandonedSummary } from '../core/cleanup.ts';
import { buildInviteLink, buildSignInText } from '../core/invite.ts';
import type { SessionStore } from '../store/session.ts';
import '@djwirzz/components/button';
import { base } from './styles.ts';

/** Name, "Hide my number" (ADR 0004), a link to sign back in, and the owner's link switch (ADR 0008). */
export class RtSettings extends LitElement {
  static override styles = base;
  static override properties = {
    message: { state: true },
    linksOn: { state: true },
    guestsOn: { state: true },
    mine: { state: true },
    abandoned: { state: true },
    removing: { state: true },
    session: { attribute: false },
    inviteBase: { attribute: false },
  };
  declare message: string;
  declare linksOn: boolean | null;
  declare guestsOn: boolean | null;
  /** The text with my own sign-in link, shown once when made. */
  declare mine: string;
  /** Owner only: abandoned guest accounts (ADR 0013); null until counted. */
  declare abandoned: number | null;
  declare removing: boolean;
  declare session: SessionStore;
  declare inviteBase: string | undefined;

  constructor() {
    super();
    this.message = '';
    this.linksOn = null;
    this.guestsOn = null;
    this.mine = '';
    this.abandoned = null;
    this.removing = false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.session.profile?.is_owner) {
      this.session.api.guestSigninEnabled().then(
        (on) => {
          this.guestsOn = on;
        },
        () => undefined,
      );
      this.session.api.countAbandonedGuests(ABANDONED_DAYS).then(
        (n) => {
          this.abandoned = n;
        },
        () => undefined,
      );
      this.session.api.linkSigninEnabled().then(
        (on) => {
          this.linksOn = on;
        },
        () => undefined,
      );
    }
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
        <pb-button variant="primary" type="submit">Save</pb-button>
        ${this.message ? html`<p role="status">${this.message}</p>` : ''}
      </form>
      <section aria-label="Sign back in" style="margin-top:1.5rem">
        <h2>Sign back in</h2>
        <p class="muted">
          Make a link that signs you in on another phone, or after your browser forgets you. It
          works once. Keep it somewhere private, like Notes. Making a new one replaces the old.
        </p>
        <pb-button variant="secondary" @click=${this.makeMine}>Make my link</pb-button>
        ${
          this.mine
            ? html`<p>
                <label for="mine">Your link (shown once)</label>
                <input id="mine" readonly .value=${this.mine} />
              </p>`
            : ''
        }
      </section>
      ${
        p.is_owner && this.linksOn !== null
          ? html`<section aria-label="Guests and links" style="margin-top:1.5rem">
              <h2>Guests and links</h2>
              ${
                this.guestsOn !== null
                  ? html`<label style="display:flex;gap:0.5rem;align-items:center">
                        <input
                          type="checkbox"
                          .checked=${this.guestsOn}
                          @change=${this.flipGuests}
                        />
                        Anyone can join as a guest
                      </label>
                      <p class="muted">
                        Shows a name box on the sign-in page. Turn it off when you are not inviting
                        people; guests already in stay in.
                      </p>`
                  : ''
              }
              <label style="display:flex;gap:0.5rem;align-items:center">
                <input type="checkbox" .checked=${this.linksOn} @change=${this.flip} />
                Personal links can be made and used
              </label>
              <p class="muted">
                Turn this off to stop every link, for example if one leaked. People already signed
                in stay signed in.
              </p>
            </section>`
          : ''
      }
      ${p.is_owner && this.abandoned !== null ? this.cleanup(this.abandoned) : ''}`;
  }

  private cleanup(count: number) {
    return html`<section aria-label="Old guest accounts" style="margin-top:1.5rem">
      <h2>Old guest accounts</h2>
      <p>${abandonedSummary(count)}</p>
      <p class="muted">
        Nobody in a tournament is ever removed. Removing frees room under the 100-guest limit.
      </p>
      ${
        count === 0
          ? ''
          : this.removing
            ? html`<p>
                  Remove ${String(Math.min(count, 100))} old guest account(s)? This cannot be
                  undone.
                </p>
                <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
                  <pb-button variant="primary" @click=${this.removeOld}>Yes, remove</pb-button>
                  <pb-button
                    variant="secondary"
                    @click=${() => {
                      this.removing = false;
                    }}
                    >Cancel</pb-button
                  >
                </div>`
            : html`<pb-button
                variant="secondary"
                @click=${() => {
                  this.removing = true;
                }}
                >Remove old guest accounts</pb-button
              >`
      }
    </section>`;
  }

  private readonly removeOld = async (): Promise<void> => {
    this.removing = false;
    try {
      const n = await this.session.api.removeAbandonedGuests(ABANDONED_DAYS);
      this.abandoned = await this.session.api.countAbandonedGuests(ABANDONED_DAYS);
      this.message = `Removed ${String(n)} old guest account(s).`;
    } catch {
      this.message = 'Could not remove them.';
    }
  };

  private readonly makeMine = async (): Promise<void> => {
    const p = this.session.profile;
    if (!p) return;
    try {
      const token = await this.session.api.mintSignInLink(p.id);
      const link = buildInviteLink(this.inviteBase, location.origin + location.pathname, token);
      this.mine = buildSignInText(p.display_name, link);
    } catch (e: unknown) {
      this.message = e instanceof Error ? e.message : 'Could not make the link.';
    }
  };

  private readonly flipGuests = async (e: Event): Promise<void> => {
    const on = (e.target as HTMLInputElement).checked;
    try {
      await this.session.api.setGuestSignin(on);
      this.guestsOn = on;
      this.message = on ? 'Guests can join.' : 'Guests are off.';
    } catch {
      this.message = 'Could not change that.';
    }
  };

  private readonly flip = async (e: Event): Promise<void> => {
    const on = (e.target as HTMLInputElement).checked;
    try {
      await this.session.api.setLinkSignin(on);
      this.linksOn = on;
      this.message = on ? 'Links are on.' : 'Links are off.';
    } catch {
      this.message = 'Could not change that.';
    }
  };

  private readonly save = async (e: Event): Promise<void> => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const name = cleanName((form.elements.namedItem('name') as HTMLInputElement).value);
    if (name === null) {
      this.message = 'Write a name of 1 to 40 characters.';
      return;
    }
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
