import { LitElement, html } from 'lit';

/** A placeholder shell: the real app arrives in a later slice. */
export class RtApp extends LitElement {
  override render() {
    return html`<main>
      <h1>rack-tournaments</h1>
      <p>Coming soon.</p>
    </main>`;
  }
}

export const title = 'rack-tournaments';
