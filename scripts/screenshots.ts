// Shoots the real app for the README and the guide: `pnpm screenshots`.
// Everything is synthetic: the page talks to the same mock backend the end-to-end tests use
// (e2e/support.ts), so no Supabase project, phone number or link token is involved.
// Output: docs/media/*.png. Pass --notes <folder> to also copy them somewhere with a README.txt.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { ME, TID, mockBackend, people, signedIn, tokenFor, type Fixture } from '../e2e/support.ts';

const PORT = 4390;
const out = resolve(import.meta.dirname, '../docs/media');
const notesAt = process.argv.indexOf('--notes');
const notes = notesAt > 0 ? process.argv[notesAt + 1] : undefined;

const env = {
  ...process.env,
  VITE_SUPABASE_URL: 'https://fake.supabase.test',
  VITE_SUPABASE_ANON_KEY: 'fake-anon-key',
  VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
};

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const director = { ...base, is_director_capable: true };
const ids = (n: number) => people.slice(0, n).map((p) => p.id);
type Report = NonNullable<Fixture['reports']>[number];
const won = (key: string, a: number, b: number, winner: number): Report => ({
  key,
  a,
  b,
  reporter: ME,
  racks: [winner, winner, winner],
  confirmed: true,
});
const running = (extra: Partial<Fixture>): Fixture => ({
  profile: base,
  phones: {},
  status: 'running',
  entered: ids(4),
  directors: [],
  ...extra,
});

async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

interface Shot {
  file: string;
  shows: string;
  wide?: boolean;
  fixture: Fixture;
  signedIn?: boolean;
  go: string;
  steps?: (page: Page) => Promise<void>;
  /** Wait for this text before shooting. */
  ready: string | RegExp;
}

const shots: Shot[] = [
  {
    file: 'bracket-single-elimination',
    shows: 'A single-elimination bracket mid-tournament: round 1 played, the winners moved on.',
    fixture: running({
      reports: [
        won('R1M1', 1, 4, 1),
        { key: 'R1M2', a: 2, b: 3, reporter: ME, racks: [2, 3, 2], confirmed: false },
      ],
    }),
    go: `/#/t/${TID}/bracket`,
    ready: 'Friday Night 8-Ball',
  },
  {
    file: 'bracket-single-elimination-wide',
    shows: 'The same bracket on a laptop-width screen.',
    wide: true,
    fixture: running({ reports: [won('R1M1', 1, 4, 1), won('R1M2', 2, 3, 3)] }),
    go: `/#/t/${TID}/bracket`,
    ready: 'Friday Night 8-Ball',
  },
  {
    file: 'table-round-robin-tie',
    shows: 'A round-robin Table where three players finished level; the tied places are marked.',
    fixture: running({
      format: 'round-robin',
      entered: ids(3),
      reports: [
        { key: 'R1M1', a: 2, b: 3, reporter: ME, racks: [2, 2, 2], confirmed: true },
        { key: 'R2M1', a: 1, b: 3, reporter: ME, racks: [3, 3, 3], confirmed: true },
        { key: 'R3M1', a: 1, b: 2, reporter: ME, racks: [1, 1, 1], confirmed: true },
      ],
    }),
    go: `/#/t/${TID}/table`,
    ready: /T means level/,
  },
  {
    file: 'bracket-double-elimination',
    shows: 'A double-elimination Bracket with the Winners bracket and the Losers bracket.',
    fixture: running({
      format: 'double-elimination',
      reports: [
        won('R1M1', 1, 4, 1),
        won('R1M2', 2, 3, 2),
        won('R2M1', 1, 2, 1),
        won('L1M1', 4, 3, 3),
      ],
    }),
    go: `/#/t/${TID}/bracket`,
    ready: 'Losers bracket',
  },
  {
    file: 'match-provisional',
    shows: 'A match page where the other player reported the score; it waits for confirmation.',
    fixture: running({
      reports: [{ key: 'R1M1', a: 1, b: 4, reporter: people[3]?.id ?? '', racks: [4, 4, 1, 4] }],
    }),
    go: `/#/t/${TID}/match/R1M1`,
    ready: /Provisional result/,
  },
  {
    file: 'director-diff',
    shows: 'The director picks a change; the app shows what it would change before saving.',
    fixture: running({ profile: director, directors: [ME] }),
    go: `/#/t/${TID}/director`,
    steps: async (page) => {
      await directorMode(page);
      await page.getByLabel('Who is out?').selectOption({ label: 'Bo' });
      await page.getByRole('group', { name: 'What this would change' }).scrollIntoViewIfNeeded();
    },
    ready: 'What happened?',
  },
  {
    file: 'needs-you',
    shows: 'The director’s Needs you list: a disputed result waiting for a decision.',
    fixture: running({
      profile: director,
      directors: [ME],
      reports: [
        {
          key: 'R1M1',
          a: 1,
          b: 4,
          reporter: people[3]?.id ?? '',
          racks: [4, 4, 1, 4],
          disputed: true,
        },
      ],
    }),
    go: `/#/t/${TID}/matches`,
    steps: directorMode,
    ready: 'Needs you',
  },
  {
    file: 'audit',
    shows: 'The Audit tab: every director change is listed for everyone to read.',
    fixture: running({ profile: director, directors: [ME] }),
    go: `/#/t/${TID}/director`,
    steps: async (page) => {
      await directorMode(page);
      await page.getByLabel('What happened?').selectOption('forfeit');
      await page.getByLabel('Which match?').selectOption({ label: 'Ann vs Di' });
      await page.getByLabel('Who wins?').selectOption({ label: 'Di' });
      await page
        .getByRole('group', { name: 'What this would change' })
        .getByRole('button', { name: 'Save this change' })
        .click();
      await page.getByText('Saved:').waitFor();
      await page.getByRole('link', { name: 'Audit' }).click();
    },
    ready: 'Di wins by forfeit',
  },
  {
    file: 'invite-join',
    shows: 'What a friend sees when they open their personal link: one button to join.',
    fixture: {
      profile: null,
      phones: {},
      link: { token: tokenFor(0), name: 'Cy' },
    },
    signedIn: false,
    go: `/#/i/${tokenFor(0)}`,
    ready: 'Join',
  },
  {
    file: 'sign-in',
    shows: 'The sign-in screen, with the "What is this?" link to the guide.',
    fixture: { profile: null, phones: {}, guestsOn: true, guestsAllowed: true },
    signedIn: false,
    go: '/#/signin',
    ready: /What is this/,
  },
];

async function main(): Promise<void> {
  const build = spawnSync(
    'pnpm',
    ['exec', 'vite', 'build', '--outDir', 'dist-screens', '--emptyOutDir'],
    { env, stdio: 'inherit' },
  );
  if (build.status !== 0) throw new Error('build failed');
  const server = spawn(
    'pnpm',
    ['exec', 'vite', 'preview', '--outDir', 'dist-screens', '--port', String(PORT), '--strictPort'],
    { env, stdio: 'ignore', detached: true },
  );
  try {
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(`http://localhost:${String(PORT)}/`)).ok) break;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    mkdirSync(out, { recursive: true });
    const browser = await chromium.launch();
    const lines: string[] = [];
    for (const shot of shots) {
      const context = await browser.newContext({
        baseURL: `http://localhost:${String(PORT)}/`,
        viewport: shot.wide ? { width: 1100, height: 760 } : { width: 375, height: 560 },
        deviceScaleFactor: shot.wide ? 1 : 2,
        hasTouch: !shot.wide,
        isMobile: !shot.wide,
        colorScheme: 'dark',
        locale: 'en-US',
        timezoneId: 'UTC',
      });
      const page = await context.newPage();
      await mockBackend(page, shot.fixture);
      if (shot.signedIn !== false) await signedIn(page);
      await page.goto(shot.go);
      await shot.steps?.(page);
      await page.getByText(shot.ready).first().waitFor();
      await page.waitForTimeout(400);
      const file = `${shot.file}.png`;
      await page.screenshot({ path: join(out, file), fullPage: !shot.wide });
      await context.close();
      const kb = Math.round(statSync(join(out, file)).size / 1024);
      lines.push(
        `${file}  (${shot.wide ? 'wide' : 'phone, 375 px'}, ${String(kb)} KB)\n    ${shot.shows}`,
      );
      console.log(`${file}: ${String(kb)} KB`);
    }
    await browser.close();
    if (notes) {
      const dir = join(notes, 'tournament-screens');
      mkdirSync(dir, { recursive: true });
      for (const shot of shots)
        copyFileSync(join(out, `${shot.file}.png`), join(dir, `${shot.file}.png`));
      writeFileSync(
        join(dir, 'README.txt'),
        `Screens of rack-tournaments, all synthetic (Ann, Bo, Cy, Di; no phone numbers, no tokens).\nMade by \`pnpm screenshots\` in the rack-tournaments repo; the same files live in docs/media/.\n\n${lines.join('\n\n')}\n`,
      );
    }
  } finally {
    // pnpm starts vite as a child: stop the whole group we started, nothing else
    if (server.pid) process.kill(-server.pid);
  }
}

await main();
