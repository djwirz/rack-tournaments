// Browser helpers: one browser context per person, each already signed in (or not, for a spectator).
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { openAs, type Person } from './support.ts';

export const BASE = `http://127.0.0.1:${process.env['FULLSTACK_PORT'] ?? '4290'}/`;

export interface Visitor {
  page: Page;
  context: BrowserContext;
}

/** A person in their own browser context. Pass null for a spectator who never signed in.
 *  Director-capable people start in Director mode, as a director would after tapping the switch. */
export async function visit(
  browser: Browser,
  who: Person | null,
  opts: { size?: { width: number; height: number }; mode?: 'player' | 'director' } = {},
): Promise<Visitor> {
  const v = await openAs(browser, who, BASE, opts.size ?? { width: 390, height: 844 });
  if (opts.mode === 'director') {
    await v.context.addInitScript(() => {
      localStorage.setItem('rt.mode', 'director');
    });
  }
  return v;
}

export async function go(v: Visitor, hash: string): Promise<void> {
  await v.page.goto(`${BASE}#${hash}`);
  await v.page.reload(); // hash-only navigations do not reload; make sure the app starts fresh
}

export async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

export async function playerMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Player' })
    .click();
}

export async function tab(page: Page, name: string): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Tournament' })
    .getByRole('link', { name, exact: true })
    .click();
}

/** No horizontal scroll at the page level, so nothing runs off a phone screen. */
export async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${label} overflows sideways by ${String(over)}px`).toBeLessThanOrEqual(1);
}

/** All visible text on the page, including inside shadow roots (innerText stops at them). */
export async function deepText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walk = (n: Node): void => {
      if (n.nodeType === Node.TEXT_NODE) out.push(n.textContent ?? '');
      if (n instanceof Element && ['SCRIPT', 'STYLE'].includes(n.tagName)) return;
      if (n instanceof Element && n.shadowRoot) walk(n.shadowRoot);
      n.childNodes.forEach(walk);
    };
    walk(document.body);
    return out.join(' ').replace(/\s+/g, ' ');
  });
}
