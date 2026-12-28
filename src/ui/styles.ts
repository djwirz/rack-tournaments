import { css } from 'lit';

export const base = css`
  :host {
    display: block;
    font-family: system-ui, sans-serif;
    color: #1b1b1f;
  }
  h1,
  h2 {
    margin: 0 0 0.5rem;
  }
  a {
    color: #0b57d0;
  }
  button,
  input {
    font: inherit;
    min-height: 44px;
    padding: 0 0.9rem;
    border-radius: 8px;
    border: 1px solid #767680;
    background: #fff;
    color: inherit;
  }
  button {
    cursor: pointer;
  }
  a.button {
    display: inline-block;
    min-height: 44px;
    padding: 0.7rem 1.25rem;
    border-radius: 8px;
    border: 1px solid #767680;
    text-decoration: none;
    box-sizing: border-box;
  }
  a.button.primary,
  button.primary {
    background: #0b57d0;
    border-color: #0b57d0;
    color: #fff;
  }
  button[aria-pressed='true'] {
    background: #1b1b1f;
    color: #fff;
    border-color: #1b1b1f;
  }
  .muted {
    color: #55555c;
  }
  .error {
    color: #a3120c;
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
`;
