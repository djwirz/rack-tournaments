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
  /** Single elimination unless set. */
  format?: 'single-elimination' | 'round-robin' | 'double-elimination' | 'groups-to-bracket';
  /** Replaces the stored engine config, for formats with options. */
  config?: Record<string, unknown>;
  /** Starts as a draft unless set. */
  status?: 'draft' | 'running' | 'finished';
  /** Person ids who direct the tournament. */
  directors?: string[];
  /** Person ids already entered; everyone in `people` unless set. */
  entered?: string[];
  /** Invitations the director already made. Tokens are made up (64 hex characters). */
  invitations?: { name: string; status: 'invited' | 'expired' | 'joined' | 'in_tournament' }[];
  /** The one link the link page can look up. */
  link?: {
    token: string;
    kind?: 'invite' | 'signin' | 'owner';
    name: string;
    used?: boolean;
    expired?: boolean;
    started?: boolean;
  };
  /** The owner's switch; on unless set. */
  linksOn?: boolean;
  /** The owner's guest switch; off unless set. */
  guestsOn?: boolean;
  /** The director's per-tournament guest switch; off unless set. */
  guestsAllowed?: boolean;
  /** Abandoned guest accounts the owner can clean up. */
  abandoned?: number;
  /** A buy-in in cents (ADR 0016); none unless set. `paid` lists entry numbers already marked paid. */
  buyIn?: { cents: number; paid?: number[] };
  /** Stored director changes (kind and payload), for tests that start with some. */
  overrides?: { kind: string; payload: Record<string, unknown> }[];
  /** Matches already reported by someone else, so a test can start mid-match. */
  reports?: {
    key: string;
    a: number;
    b: number;
    /** Person id of the reporter. */
    reporter: string;
    /** Winners of the racks so far, as entry numbers (1 to 4). */
    racks: number[];
    confirmed?: boolean;
    disputed?: boolean;
  }[];
}

export const entryId = (n: number): string => `c0000000-0000-4000-8000-00000000000${String(n)}`;

export const tokenFor = (i: number): string => String(i).padStart(64, 'a');

export interface Call {
  name: string;
  body: Record<string, unknown>;
}

export const people = [
  { id: 'a0000000-0000-4000-8000-000000000001', name: 'Ann' },
  { id: 'a0000000-0000-4000-8000-000000000002', name: 'Bo' },
  { id: 'a0000000-0000-4000-8000-000000000003', name: 'Cy' },
  { id: 'a0000000-0000-4000-8000-000000000004', name: 'Di' },
  { id: 'a0000000-0000-4000-8000-000000000005', name: 'Ed' },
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

/** Answers every backend call from a small in-memory world, and records the writes. */
export async function mockBackend(page: Page, fx: Fixture): Promise<Call[]> {
  const calls: Call[] = [];
  let status = fx.status ?? 'draft';
  let profile = fx.profile;
  const invitations = (fx.invitations ?? []).map((inv, i) => ({
    id: `d0000000-0000-4000-8000-00000000000${String(i)}`,
    name: inv.name,
    status: inv.status,
  }));
  let linksOn = fx.linksOn ?? true;
  let guestsOn = fx.guestsOn ?? false;
  let guestsAllowed = fx.guestsAllowed ?? false;
  let abandoned = fx.abandoned ?? 0;
  interface MockMark {
    entry: string;
    paid: boolean;
    by: string;
    at: string;
  }
  let buyInCents = fx.buyIn?.cents ?? null;
  const marks: MockMark[] = (fx.buyIn?.paid ?? []).map((n) => ({
    entry: entryId(n),
    paid: true,
    by: ME,
    at: '2026-12-28T09:00:00Z',
  }));
  const entered = [...(fx.entered ?? people.slice(0, 3).map((p) => p.id))];
  // Seeds are drawn by the database at Start; the mock just numbers people in entry order.
  const entryRows = () =>
    entered.map((id, i) => ({
      id: `c0000000-0000-4000-8000-00000000000${String(i + 1)}`,
      person_id: id,
      seed: status === 'running' ? i + 1 : null,
      withdrawn: false,
      profiles: { display_name: people.find((p) => p.id === id)?.name ?? 'Player' },
    }));
  // Match play: a small stand-in for the report/confirm rules, so the page can be driven.
  interface MockReport {
    key: string;
    a: string;
    b: string;
    reporter: string;
    confirmed: boolean;
    disputed: boolean;
  }
  interface MockRack {
    id: string;
    key: string;
    no: number;
    winner: string;
    voided: boolean;
  }
  const reports: MockReport[] = [];
  const racks: MockRack[] = [];
  for (const r of fx.reports ?? []) {
    reports.push({
      key: r.key,
      a: entryId(r.a),
      b: entryId(r.b),
      reporter: r.reporter,
      confirmed: r.confirmed === true,
      disputed: r.disputed === true,
    });
    r.racks.forEach((w, i) =>
      racks.push({
        id: `rack-${r.key}-${String(i)}`,
        key: r.key,
        no: i + 1,
        winner: entryId(w),
        voided: false,
      }),
    );
  }
  interface MockOverride {
    id: string;
    kind: string;
    payload: Record<string, unknown>;
    reverted: boolean;
  }
  const overrides: MockOverride[] = (fx.overrides ?? []).map((o, i) => ({
    id: `f0000000-0000-4000-8000-00000000000${String(i)}`,
    kind: o.kind,
    payload: o.payload,
    reverted: false,
  }));
  const audit: { id: number; actor: string; action: string; old: unknown; new: unknown }[] = [];
  const log = (action: string, old: unknown, now: unknown) =>
    audit.push({ id: audit.length + 1, actor: ME, action, old, new: now });
  const fail = (route: Route, message: string) => json(route, { message, code: 'P0001' }, 400);
  const isDirector = () => (fx.directors ?? []).includes(ME);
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
    if (path === '/auth/v1/signup') return json(route, fakeSession()); // a guest session
    if (path === '/auth/v1/verify') return json(route, fakeSession());
    if (path === '/auth/v1/user') return json(route, fakeSession().user);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    if (path === '/rest/v1/profiles') {
      // One person by id (the signed-in profile), or everyone's names (the add-player list).
      if (url.searchParams.has('id')) return json(route, profile ? [profile] : []);
      return json(
        route,
        people.map((p) => ({ id: p.id, display_name: p.name })),
      );
    }
    if (path === '/rest/v1/tournaments') {
      const t = {
        id: TID,
        name: 'Friday Night 8-Ball',
        format: fx.format ?? 'single-elimination',
        status,
        settings: {
          v: 1,
          config: fx.config
            ? fx.config
            : fx.format === 'round-robin'
              ? { format: 'round-robin', raceTo: 3 }
              : fx.format === 'double-elimination'
                ? { format: 'double-elimination', raceTo: 3 }
                : { format: 'single-elimination', raceTo: 3, thirdPlaceMatch: true },
        },
        guests_allowed: guestsAllowed,
        buy_in_cents: buyInCents,
        created_at: '2026-12-23T00:00:00Z',
      };
      return json(route, [t]);
    }
    if (path === '/rest/v1/tournament_directors') {
      return json(
        route,
        (fx.directors ?? []).map((id) => ({ person_id: id })),
      );
    }
    if (path === '/rest/v1/entries') return json(route, entryRows());
    if (path === '/rest/v1/rpc/create_tournament') {
      calls.push({
        name: 'create_tournament',
        body: req.postDataJSON() as Record<string, unknown>,
      });
      return json(route, TID);
    }
    if (path === '/rest/v1/rpc/add_entry') {
      const body = req.postDataJSON() as Record<string, unknown>;
      calls.push({ name: 'add_entry', body });
      const person = body['p_person'];
      if (typeof person === 'string' && !entered.includes(person)) entered.push(person);
      return json(route, 'c0000000-0000-4000-8000-0000000000ff');
    }
    if (path === '/rest/v1/rpc/start_tournament') {
      calls.push({ name: 'start_tournament', body: req.postDataJSON() as Record<string, unknown> });
      status = 'running';
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/rest/v1/rpc/list_invitations') return json(route, invitations);
    if (path === '/rest/v1/rpc/link_signin_enabled') return json(route, linksOn);
    if (path === '/rest/v1/rpc/guest_signin_enabled') return json(route, guestsOn);
    if (path === '/rest/v1/rpc/set_guest_signin') {
      const body = req.postDataJSON() as { p_on: boolean };
      calls.push({ name: 'set_guest_signin', body });
      guestsOn = body.p_on;
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/rest/v1/rpc/guest_signin_open') return json(route, guestsOn && guestsAllowed);
    if (path === '/rest/v1/rpc/set_guests_allowed') {
      const body = req.postDataJSON() as { p_tournament: string; p_on: boolean };
      calls.push({ name: 'set_guests_allowed', body });
      guestsAllowed = body.p_on;
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/rest/v1/rpc/list_abandoned_guests') {
      // A read, so not logged with the writes.
      return json(route, [{ total: abandoned, ids: [] }]);
    }
    if (path === '/rest/v1/rpc/remove_abandoned_guests') {
      calls.push({
        name: 'remove_abandoned_guests',
        body: req.postDataJSON() as Record<string, unknown>,
      });
      const n = abandoned;
      abandoned = 0;
      return json(route, n);
    }
    if (path === '/rest/v1/rpc/claim_guest') {
      const body = req.postDataJSON() as { p_name: string };
      calls.push({ name: 'claim_guest', body });
      if (!guestsOn) return json(route, { message: 'guests are switched off', code: 'P0001' }, 400);
      if (!guestsAllowed) {
        return json(route, { message: 'no tournament is taking guests', code: 'P0001' }, 400);
      }
      profile = {
        id: ME,
        display_name: body.p_name,
        hide_phone: false,
        is_director_capable: false,
        is_owner: false,
      };
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/rest/v1/rpc/set_link_signin') {
      const body = req.postDataJSON() as { p_on: boolean };
      calls.push({ name: 'set_link_signin', body });
      linksOn = body.p_on;
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/rest/v1/rpc/add_invitations') {
      const body = req.postDataJSON() as { p_names: string[] };
      calls.push({ name: 'add_invitations', body });
      const made = body.p_names.map((name) => {
        const i = invitations.length;
        const row = {
          id: `d0000000-0000-4000-8000-00000000000${String(i)}`,
          name,
          status: 'invited' as const,
        };
        invitations.push(row);
        return { ...row, token: tokenFor(i) };
      });
      return json(
        route,
        made.map(({ id, name, token }) => ({ id, name, token })),
      );
    }
    if (path === '/rest/v1/rpc/reissue_invitation') {
      calls.push({
        name: 'reissue_invitation',
        body: req.postDataJSON() as Record<string, unknown>,
      });
      return json(route, tokenFor(9));
    }
    if (path === '/rest/v1/rpc/mint_sign_in_link') {
      calls.push({
        name: 'mint_sign_in_link',
        body: req.postDataJSON() as Record<string, unknown>,
      });
      return json(route, tokenFor(8));
    }
    if (path === '/rest/v1/rpc/remove_invitation') {
      const body = req.postDataJSON() as { p_id: string };
      calls.push({ name: 'remove_invitation', body });
      const at = invitations.findIndex((x) => x.id === body.p_id);
      if (at >= 0) invitations.splice(at, 1);
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === '/rest/v1/rpc/peek_link') {
      const body = req.postDataJSON() as { p_token: string };
      const l = fx.link;
      if (!l || l.token !== body.p_token) return json(route, []);
      const kind = l.kind ?? 'invite';
      return json(route, [
        {
          kind,
          tournament_id: kind === 'invite' ? TID : null,
          tournament_name: kind === 'invite' ? 'Friday Night 8-Ball' : null,
          name: l.name,
          used: l.used === true,
          started: l.started === true,
          expired: l.expired === true,
          enabled: linksOn,
        },
      ]);
    }
    if (path === '/rest/v1/rpc/claim_link') {
      const body = req.postDataJSON() as { p_token: string };
      calls.push({ name: 'claim_link', body: {} }); // the token is a secret: not recorded
      const l = fx.link;
      if (!l || l.token !== body.p_token)
        return json(route, { message: 'this link is not valid', code: 'P0001' }, 400);
      if (l.used) return json(route, { message: 'this link was already used', code: 'P0001' }, 400);
      const kind = l.kind ?? 'invite';
      profile = {
        id: ME,
        display_name: l.name,
        hide_phone: false,
        is_director_capable: kind === 'owner',
        is_owner: kind === 'owner',
      };
      return json(route, [{ kind, tournament_id: kind === 'invite' ? TID : null }]);
    }
    if (path === '/rest/v1/match_reports') {
      return json(
        route,
        reports.map((r) => ({
          match_key: r.key,
          entry_a: r.a,
          entry_b: r.b,
          reporter: r.reporter,
          confirmed_at: r.confirmed ? '2026-12-27T00:00:00Z' : null,
          disputed_at: r.disputed ? '2026-12-27T00:00:00Z' : null,
        })),
      );
    }
    if (path === '/rest/v1/rack_events') {
      return json(
        route,
        racks.map((k, i) => ({
          id: k.id,
          match_key: k.key,
          rack_no: k.no,
          winner_entry: k.winner,
          created_at: `2026-12-27T00:00:${String(10 + i).padStart(2, '0')}Z`,
          voided_at: k.voided ? '2026-12-27T01:00:00Z' : null,
        })),
      );
    }
    if (path === '/rest/v1/overrides') {
      return json(
        route,
        overrides.map((o, i) => ({
          id: o.id,
          kind: o.kind,
          payload: o.payload,
          created_by: ME,
          created_at: `2026-12-28T00:00:${String(10 + i).padStart(2, '0')}Z`,
          reverted_at: o.reverted ? '2026-12-28T02:00:00Z' : null,
        })),
      );
    }
    // The ledger belongs to the tournament's members; the database returns nothing to anyone else.
    // Directors read every mark; a player reads only their own entry's (the database's policy).
    const myEntry = () => entryRows().find((r) => r.person_id === ME)?.id;
    if (path === '/rest/v1/buy_in_marks') {
      return json(
        route,
        marks
          .filter((m) => isDirector() || m.entry === myEntry())
          .map((m) => ({ entry_id: m.entry, paid: m.paid, marked_by: m.by, marked_at: m.at })),
      );
    }
    if (path === '/rest/v1/audit_log') {
      return json(
        route,
        audit
          .filter((a) => a.action !== 'buy_in_mark' || isDirector())
          .map((a) => ({ ...a, at: '2026-12-28T03:00:00Z' }))
          .reverse(),
      );
    }
    if (path.startsWith('/rest/v1/rpc/') && req.method() === 'POST') {
      const name = path.slice('/rest/v1/rpc/'.length);
      const body = (req.postDataJSON() ?? {}) as Record<string, string | number>;
      const key = String(body['p_match_key'] ?? '');
      const rep = reports.find((r) => r.key === key);
      const ok = () => route.fulfill({ status: 204, headers: cors });
      const addRack = (director: boolean) => {
        const id = String(body['p_rack'] ?? body['p_rack_id'] ?? '');
        if (racks.some((k) => k.id === id)) return ok();
        let r = rep;
        if (!r) {
          r = {
            key,
            a: String(body['p_entry_a']),
            b: String(body['p_entry_b']),
            reporter: ME,
            confirmed: false,
            disputed: false,
          };
          reports.push(r);
        }
        if (!director && r.reporter !== ME)
          return fail(route, 'another player is reporting this match');
        if (r.confirmed)
          return fail(route, director ? 'reopen the match first' : 'this match is closed');
        const live = racks.filter((k) => k.key === key && !k.voided).length;
        if (Number(body['p_rack_no']) !== live + 1) return fail(route, 'racks go in order');
        racks.push({ id, key, no: live + 1, winner: String(body['p_winner']), voided: false });
        calls.push({
          name,
          body: { match: key, rack: live + 1, winner: String(body['p_winner']) },
        });
        return ok();
      };
      if (name === 'set_buy_in') {
        if (!isDirector()) return fail(route, 'directors only');
        if (buyInCents === null) return fail(route, 'this tournament has no buy-in');
        if (status !== 'draft')
          return fail(route, 'the buy-in can only change before the tournament starts');
        const cents = Number(body['p_cents']);
        if (cents !== buyInCents) {
          log('set_buy_in', { buyInCents }, { buyInCents: cents });
          buyInCents = cents;
        }
        calls.push({ name, body: { cents } });
        return ok();
      }
      if (name === 'mark_buy_in') {
        if (!isDirector()) return fail(route, 'directors only');
        if (buyInCents === null) return fail(route, 'this tournament has no buy-in');
        const entry = String(body['p_entry']);
        const paid = body['p_paid'] === (true as unknown);
        const was = marks.find((m) => m.entry === entry);
        if ((was?.paid ?? false) === paid) return ok();
        if (was) {
          was.paid = paid;
          was.by = ME;
          was.at = '2026-12-28T10:30:00Z';
        } else marks.push({ entry, paid, by: ME, at: '2026-12-28T10:30:00Z' });
        calls.push({ name, body: { entry, paid } });
        log('buy_in_mark', { entry, paid: !paid }, { entry, paid });
        return ok();
      }
      if (name === 'director_override') {
        if (!isDirector()) return fail(route, 'directors only');
        const payload = body['p_payload'] as unknown as Record<string, unknown>;
        overrides.push({
          id: `f0000000-0000-4000-8000-0000000000${String(10 + overrides.length)}`,
          kind: String(body['p_kind']),
          payload,
          reverted: false,
        });
        calls.push({ name, body: { kind: String(body['p_kind']) } });
        log(`override:${String(body['p_kind'])}`, null, payload);
        return json(route, 'f0000000-0000-4000-8000-0000000000ff');
      }
      if (name === 'revert_override') {
        const o = overrides.find((x) => x.id === body['p_override']);
        if (!o) return fail(route, 'no such override');
        o.reverted = true;
        calls.push({ name, body: { kind: o.kind } });
        log('revert_override', { kind: o.kind, ...o.payload }, null);
        return ok();
      }
      if (name === 'replace_player') {
        const person = String(body['p_person']);
        if (entered.includes(person))
          return fail(route, 'that person is already in this tournament');
        const at = entryRows().findIndex((r) => r.id === body['p_entry']);
        if (at < 0) return fail(route, 'no such player in this tournament');
        entered[at] = person;
        calls.push({ name, body: { person } });
        log('replace_player', { person: 'old' }, { person });
        return ok();
      }
      if (name === 'add_co_director') {
        calls.push({ name, body: { person: String(body['p_person']) } });
        return ok();
      }
      if (name === 'report_rack') return addRack(false);
      if (name === 'report_series') {
        const list = body['p_racks'] as unknown as { id: string; rack: number; winner: string }[];
        let r = rep;
        if (!r) {
          r = {
            key,
            a: String(body['p_entry_a']),
            b: String(body['p_entry_b']),
            reporter: ME,
            confirmed: false,
            disputed: false,
          };
          reports.push(r);
        }
        if (r.reporter !== ME) return fail(route, 'another player is reporting this match');
        if (r.confirmed) return fail(route, 'this match is closed');
        let added = 0;
        for (const x of list) {
          const old = racks.find((k) => k.id === x.id);
          if (old) {
            if (old.no !== x.rack || old.winner !== x.winner)
              return fail(route, 'this match already has different racks');
            continue;
          }
          if (racks.some((k) => k.key === key && k.no === x.rack && !k.voided))
            return fail(route, 'this match already has different racks');
          racks.push({ id: x.id, key, no: x.rack, winner: x.winner, voided: false });
          added += 1;
        }
        calls.push({ name, body: { match: key, added } });
        return ok();
      }
      if (name === 'director_set_rack')
        return isDirector() ? addRack(true) : fail(route, 'directors only');
      if (name === 'void_rack' || name === 'director_void_rack') {
        const k = racks.find((x) => x.id === body['p_rack']);
        if (!k) return fail(route, 'no such rack');
        k.voided = true;
        calls.push({ name, body: { match: k.key } });
        return ok();
      }
      if (name === 'confirm_match' && rep) {
        if (rep.reporter === ME && !isDirector()) return fail(route, 'the other player confirms');
        rep.confirmed = true;
        calls.push({ name, body: { match: key } });
        return ok();
      }
      if (name === 'dispute_match' && rep) {
        rep.disputed = true;
        calls.push({ name, body: { match: key } });
        return ok();
      }
      if (name === 'reopen_match' && rep) {
        if (!isDirector()) return fail(route, 'directors only');
        rep.confirmed = false;
        rep.disputed = false;
        calls.push({ name, body: { match: key } });
        log('reopen_match', { match: key }, null);
        return ok();
      }
      if (name === 'finish_tournament') {
        if (!isDirector()) return fail(route, 'directors only');
        status = 'finished';
        calls.push({ name, body: {} });
        return ok();
      }
    }
    if (path === '/rest/v1/rpc/visible_phone') {
      const body = req.postDataJSON() as { p_person: string };
      return json(route, fx.phones[body.p_person] ?? null);
    }
    if (path === '/rest/v1/rpc/set_profile') return route.fulfill({ status: 204, headers: cors });
    return json(route, { message: 'not mocked' }, 404);
  });
  return calls;
}
