import { LitElement, html } from 'lit';
import { buildSettings, type FormatChoice } from '../core/settings.ts';
import { parseBuyIn } from '../core/ledger.ts';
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
    format: { state: true },
    bracket: { state: true },
    busy: { state: true },
  };
  declare session: SessionStore;
  declare error: string;
  declare format: FormatChoice;
  declare bracket: 'single-elimination' | 'double-elimination';
  declare busy: boolean;

  constructor() {
    super();
    this.error = '';
    this.format = 'single-elimination';
    this.bracket = 'single-elimination';
    this.busy = false;
  }

  private readonly pickFormat = (e: Event): void => {
    const v = (e.target as HTMLSelectElement).value;
    this.format =
      v === 'round-robin' || v === 'double-elimination' || v === 'groups-to-bracket'
        ? v
        : 'single-elimination';
  };

  private readonly pickBracket = (e: Event): void => {
    this.bracket =
      (e.target as HTMLSelectElement).value === 'double-elimination'
        ? 'double-elimination'
        : 'single-elimination';
  };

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
        <label for="format">Format</label>
        <select id="format" name="format" @change=${this.pickFormat}>
          <option value="single-elimination">Single elimination</option>
          <option value="double-elimination">Double elimination (out after two losses)</option>
          <option value="round-robin">Round robin (everyone plays everyone once)</option>
          <option value="groups-to-bracket">Groups into a bracket</option>
        </select>
        ${
          this.format === 'groups-to-bracket'
            ? html`<label for="groups">Number of groups</label>
                <input id="groups" name="groups" inputmode="numeric" value="2" autocomplete="off" />
                <label for="advance">How many from each group go on to the bracket</label>
                <input
                  id="advance"
                  name="advance"
                  inputmode="numeric"
                  value="2"
                  autocomplete="off"
                />
                <label for="bracketKind">The bracket after the groups</label>
                <select id="bracketKind" name="bracketKind" @change=${this.pickBracket}>
                  <option value="single-elimination">Single elimination</option>
                  <option value="double-elimination">Double elimination</option>
                </select>
                <label for="groupRaceTo">Games to win a group match (optional)</label>
                <input id="groupRaceTo" name="groupRaceTo" inputmode="numeric" autocomplete="off" />
                <p class="muted">
                  Everyone plays everyone in their group; the best of each group go on. Two groups
                  and two going on are proposed, to be confirmed. The group length is the bracket's
                  if empty.
                </p>`
            : ''
        }
        <label for="raceTo"
          >Games to win a match (race
          length${this.format === 'groups-to-bracket' ? ', the bracket' : ''})</label
        >
        <input id="raceTo" name="raceTo" inputmode="numeric" required autocomplete="off" />
        <p class="muted">Required. There is no default.</p>
        <label for="byRound">Different length for later rounds (optional)</label>
        <input id="byRound" name="byRound" placeholder="3=7, 4=9" autocomplete="off" />
        <label for="buyIn">Buy-in per player in dollars (optional)</label>
        <input id="buyIn" name="buyIn" inputmode="decimal" placeholder="10" autocomplete="off" />
        <p class="muted">
          Leave empty for none. The app only keeps a record of who has paid; it never handles money.
        </p>
        ${
          this.format === 'double-elimination' ||
          (this.format === 'groups-to-bracket' && this.bracket === 'double-elimination')
            ? html`<label for="losersByRound"
                  >Different length for losers-bracket rounds (optional)</label
                >
                <input
                  id="losersByRound"
                  name="losersByRound"
                  placeholder="2=5"
                  autocomplete="off"
                />
                <label for="grandFinalRaceTo"
                  >Grand final length (optional, the winners final's if empty)</label
                >
                <input
                  id="grandFinalRaceTo"
                  name="grandFinalRaceTo"
                  inputmode="numeric"
                  autocomplete="off"
                />
                <label style="display:flex;gap:0.5rem;align-items:center">
                  <input
                    type="checkbox"
                    name="grandFinalReset"
                    checked
                    style="min-height:24px;width:24px"
                  />
                  Play a second grand final if the losers-bracket player wins the first
                </label>
                <p class="muted">
                  Switched on to start with; the group's rule is still to be confirmed.
                </p>`
            : this.format === 'single-elimination' ||
                (this.format === 'groups-to-bracket' && this.bracket === 'single-elimination')
              ? html`<label style="display:flex;gap:0.5rem;align-items:center">
                  <input type="checkbox" name="thirdPlace" style="min-height:24px;width:24px" />
                  Play a third-place match
                </label>`
              : html`<p class="muted">
                  If players finish level on wins, head-to-head and games, the director records a
                  game or a coin flip.
                </p>`
        }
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
      format: this.format,
      raceTo: text(data, 'raceTo'),
      byRound: text(data, 'byRound'),
      thirdPlace: data.get('thirdPlace') !== null,
      losersByRound: text(data, 'losersByRound'),
      grandFinalRaceTo: text(data, 'grandFinalRaceTo'),
      grandFinalReset: data.get('grandFinalReset') !== null,
      groups: text(data, 'groups'),
      advance: text(data, 'advance'),
      bracket: this.bracket,
      groupRaceTo: text(data, 'groupRaceTo'),
    });
    if (!built.ok) {
      this.error = built.error;
      return;
    }
    const buyIn = parseBuyIn(text(data, 'buyIn'));
    if (!buyIn.ok) {
      this.error = buyIn.error;
      return;
    }
    this.error = '';
    this.busy = true;
    this.session.api.createTournament(built.name, built.settings, buyIn.cents).then(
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
