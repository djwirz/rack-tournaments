// Helpers for the full-stack tests: the real app against a LOCAL Supabase stack (supabase start).
// Everything is synthetic: names, ids, links. Keys are read from `supabase status` at run time and
// never written anywhere. People sign in the way the real app does (an anonymous session plus a
// profile), so no phone number or login code is involved at all.
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { BrowserContext, Page } from '@playwright/test';

interface LocalEnv {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
  JWT_SECRET: string;
}

let cached: LocalEnv | undefined;
export function localEnv(): LocalEnv {
  if (cached) return cached;
  const out = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8' });
  const get = (k: string): string => {
    const m = new RegExp(`^${k}="?([^"\\n]+)"?$`, 'm').exec(out);
    if (!m?.[1]) throw new Error(`supabase status has no ${k}; is the local stack running?`);
    return m[1];
  };
  cached = {
    API_URL: get('API_URL'),
    ANON_KEY: get('ANON_KEY'),
    SERVICE_ROLE_KEY: get('SERVICE_ROLE_KEY'),
    JWT_SECRET: get('JWT_SECRET'),
  };
  // Refuse to run against anything that is not this machine.
  const host = new URL(cached.API_URL).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost')
    throw new Error('The full-stack tests only run against a local stack.');
  return cached;
}

const DB_CONTAINER = 'supabase_db_rack-tournaments';

/** Runs SQL as the database owner and returns rows as arrays of text (tuples only, tab-separated). */
export function sql(statement: string): string[][] {
  const out = execFileSync(
    'docker',
    [
      'exec',
      '-i',
      DB_CONTAINER,
      'psql',
      '-U',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-F',
      '\t',
      '-c',
      statement,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  return out
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => l.split('\t'));
}

/** One value, or null. */
export function sqlOne(statement: string): string | null {
  return sql(statement)[0]?.[0] ?? null;
}

export function client(): SupabaseClient {
  const e = localEnv();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return createClient(e.API_URL, e.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export interface Person {
  id: string;
  name: string;
  session: Session;
  db: SupabaseClient;
}

export interface PersonOptions {
  /** Profile flags. A person with no profile is a bare anonymous session (an outsider). */
  profile?: boolean;
  director?: boolean;
  owner?: boolean;
  /** A guest-style anonymous account (default: a full member, like a phone or linked account). */
  anonymous?: boolean;
}

const b64 = (o: object | Buffer): string =>
  (Buffer.isBuffer(o) ? o : Buffer.from(JSON.stringify(o))).toString('base64url');

/** A person: an anonymous auth user made in SQL (the way link sign-in makes one) with an access
 *  token signed by the local stack's own secret, plus a profile when asked. Making users in SQL
 *  keeps the tests clear of the auth service's sign-up rate limit; the real anonymous sign-in and
 *  link claim are exercised separately (links.spec.ts). Local only: the secret is the local one. */
export async function makePerson(name: string, opts: PersonOptions = {}): Promise<Person> {
  const id = randomUUID();
  sql(
    `insert into auth.users (id, aud, role, is_anonymous, created_at, updated_at)
     values ('${id}', 'authenticated', 'authenticated', ${String(!!opts.anonymous)}, now(), now())`,
  );
  if (opts.profile !== false) {
    const safe = name.replaceAll("'", "''");
    sql(
      `insert into public.profiles (id, display_name, is_director_capable, is_owner)
       values ('${id}', '${safe}', ${String(!!(opts.director || opts.owner))}, ${String(!!opts.owner)})`,
    );
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 3600 * 12;
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({
    aud: 'authenticated',
    role: 'authenticated',
    sub: id,
    iat: now,
    exp,
    is_anonymous: !!opts.anonymous,
    session_id: randomUUID(),
  });
  const sig = createHmac('sha256', localEnv().JWT_SECRET).update(`${head}.${body}`).digest();
  const token = `${head}.${body}.${b64(sig)}`;
  const session = {
    access_token: token,
    refresh_token: 'local-test-refresh',
    token_type: 'bearer',
    expires_in: 3600 * 12,
    expires_at: exp,
    user: { id, aud: 'authenticated', role: 'authenticated', is_anonymous: !!opts.anonymous },
  } as unknown as Session;
  const e = localEnv();
  const db = createClient(e.API_URL, e.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { id, name, session, db };
}

/** A person with a real anonymous session from the auth service (for the link and guest flows). */
export async function realAnonymous(): Promise<{ id: string; db: SupabaseClient }> {
  const db = client();
  const { data, error } = await db.auth.signInAnonymously();
  if (error || !data.session)
    throw new Error('anonymous sign-in failed: ' + (error?.message ?? ''));
  return { id: data.session.user.id, db };
}

/** Puts a person's session where the app's supabase-js client looks for it. */
export async function signInPage(context: BrowserContext, person: Person): Promise<void> {
  const key = `sb-${new URL(localEnv().API_URL).hostname.split('.')[0]}-auth-token`;
  await context.addInitScript(
    ([k, v]) => {
      if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    },
    [key, JSON.stringify(person.session)] as const,
  );
}

/** The Turnstile script is replaced by a stub that returns a dummy token. The local auth service
 *  has no captcha configured, so this only lets the sign-in forms run; it passes no real check. */
export async function stubTurnstile(context: BrowserContext): Promise<void> {
  await context.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.turnstile = { render(el, o) { setTimeout(() => o.callback('local-dummy-token'), 0); return 'w'; }, reset() {} };`,
    }),
  );
}

/** A fresh page for a person in their own browser context. */
export async function openAs(
  browser: import('@playwright/test').Browser,
  person: Person | null,
  baseURL: string,
  viewport = { width: 390, height: 844 },
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ baseURL, viewport, hasTouch: true, isMobile: true });
  await stubTurnstile(context);
  if (person) await signInPage(context, person);
  return { page: await context.newPage(), context };
}

/** Wipes every table the tests fill, so each file starts clean. Leaves the schema alone. */
export function resetData(): void {
  sql(`truncate public.audit_log, public.rack_events, public.match_reports, public.overrides,
    public.invitations, public.sign_in_links, public.entries, public.tournament_directors,
    public.tournaments, public.profiles cascade`);
  sql(`delete from auth.users`);
  sql(`update public.app_settings set value = false`);
}
