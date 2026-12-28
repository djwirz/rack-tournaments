import { css } from 'lit';

/**
 * Shared styles, all from the felt-night tokens (`@djwirzz/tokens`, ADR 0011) so the app looks
 * like rack-clock. Custom properties inherit into every shadow root.
 */
export const base = css`
  :host {
    display: block;
    font-family: var(--pb-font-family-sans);
    color: var(--pb-color-text);
  }
  h1,
  h2 {
    margin: 0 0 0.5rem;
  }
  a {
    color: var(--pb-color-accent);
  }
  button,
  input,
  select {
    font: inherit;
    min-height: 44px;
    padding: 0 0.9rem;
    border-radius: var(--pb-radius-md);
    border: 1px solid var(--pb-color-green-500);
    background: var(--pb-color-surface);
    color: inherit;
  }
  input,
  select {
    box-sizing: border-box;
  }
  button {
    cursor: pointer;
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible,
  a:focus-visible {
    outline: 3px solid var(--pb-color-focus);
    outline-offset: 2px;
  }
  a.button {
    display: inline-block;
    min-height: 44px;
    padding: 0.7rem 1.25rem;
    border-radius: var(--pb-radius-md);
    border: 1px solid var(--pb-color-green-500);
    text-decoration: none;
    box-sizing: border-box;
    color: var(--pb-color-text);
  }
  a.button.primary,
  button.primary {
    background: var(--pb-color-action);
    border-color: var(--pb-color-action);
    color: var(--pb-color-action-text);
  }
  button[aria-pressed='true'] {
    background: var(--pb-color-accent);
    color: var(--pb-color-accent-text);
    border-color: var(--pb-color-accent);
  }
  .muted {
    color: var(--pb-color-muted);
  }
  .error {
    color: var(--pb-color-bad);
  }
  label {
    display: block;
    margin: 0.75rem 0 0.25rem;
  }
  ul.plain {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .card {
    border: 1px solid var(--pb-color-line);
    background: var(--pb-color-surface);
    border-radius: var(--pb-radius-md);
    padding: 0.5rem 0.75rem;
    margin: 0.5rem 0;
  }
`;
