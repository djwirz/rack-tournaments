import { LitElement, html } from 'lit';
import { buildSettings } from '../core/settings.ts';
import { formatRoute } from '../core/route.ts';
import type { SessionStore } from '../store/session.ts';
import '@djwirzz/components/button';
import { base } from './styles.ts';

const text = (data: FormData, key: string): string => {
  const v = data.get(key);
  return typeof v === 'string' ? v : '';
};

/** Create a tournament. Director mode only; the database also checks who may (ADR 0003). */
export class RtCreate extends LitElement {
  static override styles = base;
  static override properties = {
    session: { attribute: false },
    error: { state: true },
    busy: { state: true },
  };
  declare session: SessionStore;
  declare error: string;
  declare busy: boolean;

  constructor() {
    super();
    this.error = '';
    this.busy = false;
  }

  override render() {
    const s = this.session;
    if (s.status !== 'signedIn' || s.mode !== 'director') {
      return html`<h1>New tournament</h1>
        <p>Switch to Director mode to create a tournament. <a href="#/">Back to the list</a></p>`;
    }
    return html`<h1>New tournament</h1>
      <form @submit=${this.submit} novalidate>
        <label for="name">Name</label>
        <input id="name" name="name" maxlength="80" required autocomplete="off" />
        <label for="raceTo">Games to win a match (race length)</label>
        <input id="raceTo" name="raceTo" inputmode="numeric" required autocomplete="off" />
        <p class="muted">Required. There is no default.</p>
        <label for="byRound">Different length for later rounds (optional)</label>
        <input id="byRound" name="byRound" placeholder="3=7, 4=9" autocomplete="off" />
        <label style="display:flex;gap:0.5rem;align-items:center">
          <input type="checkbox" name="thirdPlace" style="min-height:24px;width:24px" />
          Play a third-place match
        </label>
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
        <p>
          <pb-button variant="primary" type="submit" ?disabled=${this.busy}
            >Create tournament</pb-button
          >
        </p>
      </form>`;
  }

  private readonly submit = (e: SubmitEvent): void => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const data = new FormData(form);
    const built = buildSettings({
      name: text(data, 'name'),
      raceTo: text(data, 'raceTo'),
      byRound: text(data, 'byRound'),
      thirdPlace: data.get('thirdPlace') !== null,
    });
    if (!built.ok) {
      this.error = built.error;
      return;
    }
    this.error = '';
    this.busy = true;
    this.session.api.createTournament(built.name, built.settings).then(
      (id) => {
        location.hash = formatRoute({ name: 'tournament', id, tab: 'players' });
      },
      (err: unknown) => {
        this.busy = false;
        this.error = err instanceof Error ? err.message : 'Something went wrong.';
      },
    );
  };
}
customElements.define('rt-create', RtCreate);
