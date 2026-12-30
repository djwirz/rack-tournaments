// Sign-in by link, guests, owner recovery and clean-up, with the real sign-in service of the local
// stack. The Turnstile script is replaced by a stub (support.ts): the local stack has no captcha, so
// this exercises our code, never Cloudflare's check.
import { expect, test } from '@playwright/test';
import { makePerson, sql, type Person } from './support.ts';
import { go, visit } from './ui.ts';
import { BASE } from './ui.ts';

const tokenOf = (link: string): string => /#\/i\/([0-9a-f]{64})/.exec(link)![1]!;

test.describe.configure({ mode: 'serial' });

let owner: { person: Person } | null = null;

test('the owner sets up with the first link, once, and nobody else can use it', async ({
  browser,
}) => {
  sql(`delete from public.profiles where is_owner`);
  sql(`update public.app_settings set value = false`);
  const link = sql(
    `select public.bootstrap_owner('Olive Owner', '${BASE.replace(/\/$/, '')}')`,
  )[0]![0]!;
  expect(link).toMatch(/#\/i\/[0-9a-f]{64}$/);
  const a = await visit(browser, null);
  await go(a, `/i/${tokenOf(link)}`);
  await expect(a.page.getByText(/as the owner of this site/)).toBeVisible();
  await a.page.getByRole('button', { name: 'Set up' }).click();
  await expect(a.page.getByRole('group', { name: 'View as' })).toBeVisible();
  const id = sql(`select id from public.profiles where is_owner`)[0]![0]!;
  expect(sql(`select display_name from public.profiles where id = '${id}'`)[0]![0]).toBe(
    'Olive Owner',
  );
  // a second phone with the same link is told it is not valid
  const b = await visit(browser, null);
  await go(b, `/i/${tokenOf(link)}`);
  await expect(b.page.getByRole('alert')).toBeVisible();
  // and a signed-in stranger cannot use it either
  const stranger = await makePerson('Stan Stranger', { profile: false, anonymous: true });
  const r = await stranger.db.rpc('claim_link', { p_token: tokenOf(link) });
  expect(r.error).not.toBeNull();
  // keep the owner's browser for later
  owner = { person: { id, name: 'Olive Owner' } as Person };
  await a.context.close();
  await b.context.close();
});

test('invitations: one link per person, single use, expiry and the off switch', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const ownerId = owner!.person.id;
  // make a director-capable person through the owner's own function, as the app does
  const ownerPerson = await makePerson('unused', { profile: false });
  void ownerPerson;
  const dir = await makePerson('Dee Director', { director: true });
  const d = await visit(browser, dir, { mode: 'director' });
  await go(d, '/new');
  await d.page.getByLabel('Name', { exact: true }).fill('Invites');
  await d.page.getByLabel(/Games to win a match/).fill('2');
  await d.page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(d.page.getByRole('heading', { name: 'Invites' })).toBeVisible();
  const tid = /#\/t\/([0-9a-f-]{36})/.exec(d.page.url())![1]!;
  await go(d, `/t/${tid}/invite`);
  await d.page.getByLabel(/Who to invite/).fill('Cy Friend\nDi Friend\nEd Friend');
  await d.page.getByRole('button', { name: /Make links/ }).click();
  await expect(d.page.getByText('Cy Friend').first()).toBeVisible();
  // tokens are never stored: only hashes, and the list can't return them
  const stored = sql(`select token_hash from public.invitations where tournament_id = '${tid}'`);
  expect(stored).toHaveLength(3);
  for (const [h] of stored) expect(h).toMatch(/^[0-9a-f]{64}$/);
  // The page shows each link only at the moment it is made (to Copy or Share). To get hold of
  // them here, ask for a new link for each person, as the New link button does.
  const ids = sql(
    `select id from public.invitations where tournament_id = '${tid}' order by name`,
  ).map((r) => r[0]!);
  const links: string[] = [];
  for (const id of ids) {
    const r = await dir.db.rpc('reissue_invitation', { p_id: id });
    expect(r.error).toBeNull();
    links.push(r.data as string);
  }
  expect(new Set(links).size).toBe(3);
  const names = sql(
    `select name from public.invitations where tournament_id = '${tid}' order by name`,
  ).map((r) => r[0]);
  expect(names).toEqual(['Cy Friend', 'Di Friend', 'Ed Friend']);
  // the first in that order is Cy Friend
  // Cy opens the link on a new phone: a real anonymous sign-in, then a claim
  const cy = await visit(browser, null);
  await go(cy, `/i/${links[0]}`);
  await expect(cy.page.getByText(/invited to this pool tournament as/)).toBeVisible();
  await cy.page.getByRole('button', { name: 'Join' }).click();
  await expect(cy.page.getByRole('heading', { name: 'Invites' })).toBeVisible();
  await expect(cy.page.getByText(/Cy Friend|Di Friend|Ed Friend/).first()).toBeVisible();
  // polled: the join is written a moment after the page shows the invites on a slow runner
  await expect
    .poll(() => sql(`select count(*) from public.entries where tournament_id = '${tid}'`)[0]![0])
    .toBe('1');

  // the same link on another phone: already used
  const thief = await visit(browser, null);
  await go(thief, `/i/${links[0]}`);
  await expect(thief.page.getByRole('alert')).toContainText('already used');
  expect(sql(`select count(*) from public.entries where tournament_id = '${tid}'`)[0]![0]).toBe(
    '1',
  );

  // an expired link says so
  sql(
    `update public.invitations set expires_at = now() - interval '1 day' where tournament_id = '${tid}' and claimed_at is null`,
  );
  const late = await visit(browser, null);
  await go(late, `/i/${links[1]}`);
  await expect(late.page.getByRole('alert')).toContainText('expired');
  // a link that was never made is not valid
  const junk = await visit(browser, null);
  await go(junk, `/i/${'ab'.repeat(32)}`);
  await expect(junk.page.getByRole('alert')).toContainText('not valid');

  // the owner switches every link off: a fresh link stops working, a signed-in person stays in
  sql(
    `update public.invitations set expires_at = now() + interval '1 day' where tournament_id = '${tid}'`,
  );
  sql(`update public.app_settings set value = false where key = 'link_signin'`);
  const off = await visit(browser, null);
  await go(off, `/i/${links[1]}`);
  await expect(off.page.getByRole('alert')).toContainText('switched off');
  await go(cy, `/t/${tid}/players`);
  await expect(cy.page.getByRole('heading', { name: 'Invites' })).toBeVisible();
  sql(`update public.app_settings set value = true where key = 'link_signin'`);
  void ownerId;
});

test('guests need the owner switch and a tournament that takes them; the name box follows', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  // earlier specs leave draft tournaments that take guests; this test needs none but its own
  sql(`update public.tournaments set guests_allowed = false`);
  const dir = await makePerson('Dee Director', { director: true });
  const w = await dir.db.rpc('create_tournament', {
    p_name: 'Guest Night',
    p_format: 'single-elimination',
    p_settings: { v: 1, config: { format: 'single-elimination', raceTo: 2 } },
    p_buy_in_cents: null,
  });
  const tid = w.data as string;
  sql(`update public.app_settings set value = false where key = 'guest_signin'`);
  const nameBox = (v: Awaited<ReturnType<typeof visit>>) => v.page.getByLabel('Your name');

  // owner switch off: no box
  const a = await visit(browser, null);
  await go(a, '/signin');
  await expect(a.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(nameBox(a)).toHaveCount(0);
  // owner switch on but no tournament takes guests: still no box
  sql(`update public.app_settings set value = true where key = 'guest_signin'`);
  await go(a, '/signin');
  await expect(nameBox(a)).toHaveCount(0);

  // a director ticks the tournament's own switch in the browser
  const d = await visit(browser, dir, { mode: 'director' });
  await go(d, `/t/${tid}/players`);
  await d.page.getByLabel('Guests can join this tournament').check();
  await expect(d.page.getByRole('status')).toHaveText('Guests can join this tournament.');

  // now the box shows, and a real guest session is made
  await go(a, '/signin');
  await expect(nameBox(a)).toBeVisible();
  await nameBox(a).fill('Gus Guest');
  await a.page.getByRole('button', { name: 'Continue as a guest' }).click();
  await expect(a.page.getByRole('heading', { name: 'Tournaments' })).toBeVisible();
  expect(
    sql(
      `select count(*) from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous and p.display_name = 'Gus Guest'`,
    )[0]![0],
  ).toBe('1');
  // the guest joins, and cannot reach director tools
  await go(a, `/t/${tid}/players`);
  await a.page.getByRole('button', { name: 'Join this tournament' }).click();
  await expect(a.page.getByText('Gus Guest').first()).toBeVisible();
  const gid = sql(`select id from public.profiles where display_name = 'Gus Guest'`)[0]![0]!;
  expect(
    sql(
      `select count(*) from public.entries where tournament_id = '${tid}' and person_id = '${gid}'`,
    )[0]![0],
  ).toBe('1');
  await expect(
    a.page.getByRole('navigation', { name: 'Tournament' }).getByRole('link', { name: 'Director' }),
  ).toHaveCount(0);

  // the director turns the tournament's switch off: the box goes, the guest stays
  await d.page.getByLabel('Guests can join this tournament').uncheck();
  await expect(d.page.getByRole('status')).toHaveText('Guests can no longer join.');
  const b = await visit(browser, null);
  await go(b, '/signin');
  await expect(nameBox(b)).toHaveCount(0);
  await go(a, `/t/${tid}/players`);
  await expect(a.page.getByText('Gus Guest').first()).toBeVisible();
});

test('old guest accounts: counted, kept when in use, removed after a confirm', async ({
  browser,
}) => {
  // three abandoned guests, one old guest who is in a tournament, one fresh guest
  const make = (n: string, days: number): string => {
    const id =
      sql(`with u as (insert into auth.users (id, aud, role, is_anonymous, created_at, updated_at, last_sign_in_at)
      values (gen_random_uuid(), 'authenticated', 'authenticated', true, now() - interval '${String(days)} days', now(), now() - interval '${String(days)} days') returning id)
      insert into public.profiles (id, display_name, created_at) select id, '${n}', now() - interval '${String(days)} days' from u returning id`)[0]![0]!;
    return id;
  };
  sql(
    `delete from auth.users where id in (select p.id from public.profiles p join auth.users u on u.id = p.id where u.is_anonymous and p.display_name like 'Old %')`,
  );
  const before = Number(sql(`select count(*) from public.abandoned_guest_ids(30, 1000)`)[0]![0]);
  make('Old A', 60);
  make('Old B', 90);
  make('Old C', 45);
  const busy = make('Old Busy', 60);
  make('Fresh', 2);
  const dir = await makePerson('Dee Director', { director: true });
  const t = await dir.db.rpc('create_tournament', {
    p_name: 'Keeps',
    p_format: 'single-elimination',
    p_settings: { v: 1, config: { format: 'single-elimination', raceTo: 2 } },
    p_buy_in_cents: null,
  });
  sql(
    `insert into public.entries (tournament_id, person_id) values ('${t.data as string}', '${busy}')`,
  );
  expect(Number(sql(`select count(*) from public.abandoned_guest_ids(30, 1000)`)[0]![0])).toBe(
    before + 3,
  );

  const ownerId = sql(`select id from public.profiles where is_owner`)[0]![0]!;
  const ownerPerson = await makePerson('x', { profile: false });
  // sign in as the owner's real account: move the owner to a minted session through the recovery link
  const link = sql(`select public.recover_owner('${BASE.replace(/\/$/, '')}')`)[0]![0]!;
  const o = await visit(browser, null);
  await go(o, `/i/${tokenOf(link)}`);
  await o.page.getByRole('button', { name: 'Sign in' }).click();
  await expect(o.page.getByRole('group', { name: 'View as' })).toBeVisible();
  const newOwner = sql(`select id from public.profiles where is_owner`)[0]![0]!;
  expect(newOwner).not.toBe(ownerId);
  // the single-use link cannot be used a second time, by anyone
  const again = await visit(browser, null);
  await go(again, `/i/${tokenOf(link)}`);
  await expect(again.page.getByRole('alert')).toContainText('already used');
  // the recovery run is audited without the link
  const aud = sql(`select new::text from public.audit_log where action = 'recover_owner'`);
  expect(aud.length).toBeGreaterThan(0);
  for (const [n] of aud) expect(n).not.toContain(tokenOf(link));

  await go(o, '/settings');
  const section = o.page.getByRole('region', { name: 'Old guest accounts' });
  await expect(section).toContainText(`${String(before + 3)} guest account`);
  await section.getByRole('button', { name: 'Remove old guest accounts' }).click();
  await section.getByRole('button', { name: 'Yes, remove' }).click();
  await expect(o.page.getByRole('status')).toContainText('Removed');
  expect(
    sql(
      `select count(*) from public.profiles where display_name in ('Old A','Old B','Old C')`,
    )[0]![0],
  ).toBe('0');
  expect(
    sql(`select count(*) from public.profiles where display_name in ('Old Busy','Fresh')`)[0]![0],
  ).toBe('2');
  // a player and a spectator never see the clean-up
  const p = await visit(browser, await makePerson('Pat Player'));
  await go(p, '/settings');
  await expect(p.page.getByRole('region', { name: 'Old guest accounts' })).toHaveCount(0);
  void ownerPerson;
});
