import type { Page, Route } from '@playwright/test';

// Everything here is fake: people, numbers, ids and tokens. The page talks to a made-up host and
// every call is answered below, so no real backend or text message is involved.
export const API = 'https://fake.supabase.test';
export const TID = '11111111-2222-4333-8444-555555555555';

export interface Fixture {
  profile: {
    id: string;
    display_name: string;
    hide_phone: boolean;
    is_director_capable: boolean;
    is_owner: boolean;
  } | null;
  /** phone digits per person the signed-in viewer may see; others come back null */
  phones: Record<string, string>;
}

const people = [
  { id: 'a0000000-0000-4000-8000-000000000001', name: 'Ann' },
  { id: 'a0000000-0000-4000-8000-000000000002', name: 'Bo' },
  { id: 'a0000000-0000-4000-8000-000000000003', name: 'Cy' },
];
export const ME = 'a0000000-0000-4000-8000-000000000001';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    headers: { ...cors, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A made-up token that looks like a JWT without putting one in the repo. */
function fakeToken(): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ sub: ME, exp: 4102444800 })}.x`;
}

export function fakeSession() {
  return {
    access_token: fakeToken(),
    refresh_token: 'fake-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 4102444800,
    user: {
      id: ME,
      aud: 'authenticated',
      role: 'authenticated',
      phone: '15555550101',
      app_metadata: {},
      user_metadata: {},
    },
  };
}

/** Starts the page already signed in (the sign-in flow has its own test). */
export async function signedIn(page: Page): Promise<void> {
  await page.addInitScript((s) => {
    localStorage.setItem('sb-fake-auth-token', JSON.stringify(s));
  }, fakeSession());
}

export async function mockBackend(page: Page, fx: Fixture): Promise<void> {
  // Turnstile: the real script is replaced by one that passes at once.
  await page.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.turnstile = { render(el, o) { setTimeout(() => o.callback('fake-token'), 0); return 'w'; }, reset() {} };`,
    }),
  );
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const path = url.pathname;
    if (path === '/auth/v1/otp') return json(route, {});
    if (path === '/auth/v1/verify') return json(route, fakeSession());
    if (path === '/auth/v1/user') return json(route, fakeSession().user);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    if (path === '/rest/v1/profiles') return json(route, fx.profile ? [fx.profile] : []);
    if (path === '/rest/v1/tournaments') {
      const t = {
        id: TID,
        name: 'Friday Night 8-Ball',
        format: 'single-elimination',
        status: 'draft',
        settings: { v: 1, raceTo: 3, thirdPlace: true },
        created_at: '2026-12-23T00:00:00Z',
      };
      return json(route, [t]);
    }
    if (path === '/rest/v1/entries') {
      return json(
        route,
        people.map((p, i) => ({
          id: `c0000000-0000-4000-8000-00000000000${String(i + 1)}`,
          person_id: p.id,
          seed: null,
          withdrawn: false,
          profiles: { display_name: p.name },
        })),
      );
    }
    if (path === '/rest/v1/rpc/visible_phone') {
      const body = req.postDataJSON() as { p_person: string };
      return json(route, fx.phones[body.p_person] ?? null);
    }
    if (path === '/rest/v1/rpc/set_profile') return route.fulfill({ status: 204, headers: cors });
    return json(route, { message: 'not mocked' }, 404);
  });
}
