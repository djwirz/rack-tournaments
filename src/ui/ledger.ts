import { LitElement, html, nothing } from 'lit';
import {
  buildLedger,
  formatMoney,
  parseBuyIn,
  type LedgerStatus,
  type MarkRow,
} from '../core/ledger.ts';
import type { PlayerRow } from '../core/types.ts';
import type { SessionStore } from '../store/session.ts';
import '@djwirzz/components/button';
import { base } from './styles.ts';

const WORD: Record<LedgerStatus, string> = { paid: 'Paid', owed: 'Owes', none: 'Withdrew' };

/**
 * The buy-in ledger on the Players tab (ADR 0016): owed, paid, who marked it and when. It records
 * only; nothing here moves or asks for money. A tournament with no buy-in renders nothing at all.
 */
export class RtLedger extends LitElement {
  static override styles = base;
  static override properties = {
    session: { attribute: false },
    tournamentId: { type: String },
    buyInCents: { attribute: false },
    players: { attribute: false },
    marks: { attribute: false },
    me: { attribute: false },
    canDirect: { type: Boolean },
    draft: { type: Boolean },
    names: { state: true },
    error: { state: true },
    busy: { state: true },
  };
  declare session: SessionStore;
  declare tournamentId: string;
  declare buyInCents: number | null;
  declare players: PlayerRow[];
  declare marks: MarkRow[];
  declare me: string | null;
  declare canDirect: boolean;
  /** The amount can change only while the tournament is a draft. */
  declare draft: boolean;
  declare names: Map<string, string>;
  declare error: string;
  declare busy: boolean;

  constructor() {
    super();
    this.buyInCents = null;
    this.players = [];
    this.marks = [];
    this.me = null;
    this.canDirect = false;
    this.draft = false;
    this.names = new Map();
    this.error = '';
    this.busy = false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // Names of whoever marked, who may not be a player. Profiles are readable by everyone.
    this.session.api.listPeople().then(
      (p) => {
        this.names = new Map(p.map((x) => [x.id, x.name]));
      },
      () => undefined,
    );
  }

  private readonly mark = (entryId: string, paid: boolean): void => {
    this.busy = true;
    this.error = '';
    this.session.api.markBuyIn(this.tournamentId, entryId, paid).then(
      () => {
        this.busy = false;
        this.dispatchEvent(new CustomEvent('ledger-changed', { bubbles: true, composed: true }));
      },
      (e: unknown) => {
        this.busy = false;
        this.error = e instanceof Error ? e.message : 'Something went wrong.';
      },
    );
  };

  private readonly saveAmount = (e: SubmitEvent): void => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const raw = new FormData(form).get('amount');
    const parsed = parseBuyIn(typeof raw === 'string' ? raw : '');
    if (!parsed.ok) {
      this.error = parsed.error;
      return;
    }
    if (parsed.cents === null) {
      this.error = 'Write the new amount in dollars.';
      return;
    }
    this.busy = true;
    this.error = '';
    this.session.api.setBuyIn(this.tournamentId, parsed.cents).then(
      () => {
        this.busy = false;
        form.reset();
        this.dispatchEvent(new CustomEvent('ledger-changed', { bubbles: true, composed: true }));
      },
      (err: unknown) => {
        this.busy = false;
        this.error = err instanceof Error ? err.message : 'Something went wrong.';
      },
    );
  };

  private amountForm(amount: string) {
    return html`<form @submit=${this.saveAmount} novalidate>
      <label for="amount">Change the buy-in (now ${amount}, in dollars)</label>
      <input id="amount" name="amount" inputmode="decimal" autocomplete="off" />
      <p>
        <pb-button variant="secondary" type="submit" ?disabled=${this.busy}>Save buy-in</pb-button>
      </p>
    </form>`;
  }

  override render() {
    const cents = this.buyInCents;
    if (cents === null) return nothing;
    const amount = formatMoney(cents);
    const mine = this.players.find((p) => p.personId === this.me);
    const own = mine
      ? buildLedger(cents, [{ id: mine.id, withdrawn: mine.withdrawn }], this.marks).lines[0]
      : undefined;
    const ownCard =
      own && own.status !== 'none'
        ? html`<p class="card" data-testid="my-buy-in">
            ${own.status === 'paid' ? html`You are paid up (${amount}).` : html`You owe ${amount}.`}
          </p>`
        : '';
    // Only directors see who has paid; a player sees their own status and nothing more (ADR 0016).
    if (!this.canDirect) {
      return html`<section aria-label="Buy-in">
        <h2>Buy-in</h2>
        <p>${amount} per player. A record only: pay the director however you agree.</p>
        ${ownCard}
      </section>`;
    }
    const ledger = buildLedger(
      cents,
      this.players.map((p) => ({ id: p.id, withdrawn: p.withdrawn })),
      this.marks,
    );
    return html`<section aria-label="Buy-in">
      <h2>Buy-in</h2>
      <p>
        ${amount} per player. This is a record only: pay the director however you agree, and they
        mark it here.
      </p>
      ${ownCard} ${this.draft ? this.amountForm(amount) : ''}
      <p data-testid="ledger-totals">
        Collected ${formatMoney(ledger.collectedCents)} of ${formatMoney(ledger.expectedCents)};
        ${String(ledger.owedCount)} still owe. Prize pool (buy-ins collected):
        <strong>${formatMoney(ledger.prizePoolCents)}</strong>.
      </p>
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
      <ul class="plain" aria-label="Who has paid">
        ${ledger.lines.map((l) => {
          const p = this.players.find((x) => x.id === l.entryId);
          if (!p) return nothing;
          const by = l.markedBy ? (this.names.get(l.markedBy) ?? 'a director') : null;
          return html`<li class="card" data-status=${l.status}>
            <strong>${p.name}</strong>: ${WORD[l.status]}
            ${
              l.markedAt && by
                ? html`<span class="muted">
                    · marked ${l.status === 'paid' ? 'paid' : 'unpaid'} by ${by},
                    ${new Date(l.markedAt).toLocaleString()}</span
                  >`
                : ''
            }
            ${
              this.canDirect
                ? html`<div style="margin-top:0.25rem">
                    <pb-button
                      variant="secondary"
                      ?disabled=${this.busy}
                      @click=${() => {
                        this.mark(l.entryId, l.status !== 'paid');
                      }}
                    >
                      Mark ${p.name} ${l.status === 'paid' ? 'unpaid' : 'paid'}
                    </pb-button>
                  </div>`
                : ''
            }
          </li>`;
        })}
      </ul>
    </section>`;
  }
}
customElements.define('rt-ledger', RtLedger);
