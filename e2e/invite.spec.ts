import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ME, TID, mockBackend, signedIn, tokenFor, type Fixture } from './support.ts';

const base = {
  id: ME,
  display_name: 'Ann',
  hide_phone: false,
  is_director_capable: false,
  is_owner: false,
};
const director: Fixture['profile'] = { ...base, is_director_capable: true };

async function directorMode(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'View as' })
    .getByRole('button', { name: 'Director' })
    .click();
}

test('a director makes personal links by name; a typed number is never sent', async ({ page }) => {
  const calls = await mockBackend(page, { profile: director, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await page.getByRole('link', { name: 'Invite' }).click();
  await page.getByLabel(/Who to invite/).fill('Cy\nBo 555-555-0104');
  await page.getByRole('button', { name: 'Make links' }).click();
  await expect(page.getByRole('status')).toHaveText('Made 2 links.');
  await expect(page.getByText('Cy')).toBeVisible();
  await expect(page.getByText('link not used yet')).toHaveCount(2);
  // Only Bo had a number, so only Bo gets a Text button, which opens Messages to that one number.
  const text = page.getByRole('link', { name: 'Text' });
  await expect(text).toHaveCount(1);
  await expect(text).toHaveAttribute('href', /^sms:\+15555550104\?&body=/);
  const href = (await text.getAttribute('href')) ?? '';
  expect(decodeURIComponent(href)).toContain(`#/i/${tokenFor(1)}`);
  // The server got names only.
  expect(calls).toEqual([
    { name: 'add_invitations', body: { p_tournament: TID, p_names: ['Cy', 'Bo'] } },
  ]);
  expect(JSON.stringify(calls)).not.toContain('5550104');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('the list shows who has used their link, joined, and is in the tournament', async ({
  page,
}) => {
  await mockBackend(page, {
    profile: director,
    phones: {},
    directors: [ME],
    invitations: [
      { name: 'Cy', status: 'invited' },
      { name: 'Bo', status: 'joined' },
      { name: 'Di', status: 'in_tournament' },
    ],
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await page.getByRole('link', { name: 'Invite' }).click();
  await expect(page.getByText('link not used yet')).toHaveCount(1);
  await expect(page.getByText('· joined')).toHaveCount(1);
  await expect(page.getByText('in the tournament')).toHaveCount(1);
  // Links are shown once, when made; a list loaded later has nothing to send until a new link.
  await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(0);
});

test('a director makes a new link and removes an invitation', async ({ page }) => {
  const calls = await mockBackend(page, {
    profile: director,
    phones: {},
    directors: [ME],
    invitations: [{ name: 'Cy', status: 'joined' }],
  });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await page.getByRole('link', { name: 'Invite' }).click();
  await page.getByRole('button', { name: 'New link' }).click();
  await expect(page.getByRole('status')).toContainText('New link made for Cy');
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No invitations yet.')).toBeVisible();
  expect(calls.map((c) => c.name)).toEqual(['reissue_invitation', 'remove_invitation']);
});

test('a player has no Invite tab and cannot use it by address', async ({ page }) => {
  await mockBackend(page, { profile: base, phones: {} });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await expect(page.getByRole('link', { name: 'Invite' })).toHaveCount(0);
  await page.goto(`/#/t/${TID}/invite`);
  await expect(page.getByText('Invitations are for directors')).toBeVisible();
});

test('a friend opens their link, joins with one tap and lands in the tournament', async ({
  page,
}) => {
  const calls = await mockBackend(page, {
    profile: null,
    phones: {},
    link: { token: tokenFor(0), name: 'Cy' },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  await expect(page.getByText('Cy', { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page).toHaveURL(new RegExp(`#/t/${TID}/players$`));
  await expect(page.getByRole('link', { name: 'Cy' })).toBeVisible(); // the header shows their name
  expect(calls.map((c) => c.name)).toEqual(['claim_link']);
});

test('a link that was already used says so, and a made-up link is not valid', async ({ page }) => {
  await mockBackend(page, {
    profile: null,
    phones: {},
    link: { token: tokenFor(0), name: 'Cy', used: true },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByRole('alert')).toContainText('already used');
  await expect(page.getByRole('button', { name: 'Join' })).toHaveCount(0);
  await page.goto(`/#/i/${tokenFor(5)}`);
  await expect(page.getByRole('alert')).toContainText('not valid');
});

test('a link for a new phone: sign in as the person it was made for', async ({ page }) => {
  const calls = await mockBackend(page, {
    profile: null,
    phones: {},
    link: { token: tokenFor(0), kind: 'signin', name: 'Cy' },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByText('signs this phone in as')).toContainText('Cy');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/#\/$/);
  expect(calls.map((c) => c.name)).toEqual(['claim_link']);
});

test('the first owner link sets up the owner', async ({ page }) => {
  await mockBackend(page, {
    profile: null,
    phones: {},
    link: { token: tokenFor(0), kind: 'owner', name: 'Zed' },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByText('as the owner')).toContainText('Zed');
  await page.getByRole('button', { name: 'Set up' }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('button', { name: 'Director' })).toBeVisible();
});

test('an expired link and a switched-off link say so', async ({ page }) => {
  await mockBackend(page, {
    profile: null,
    phones: {},
    link: { token: tokenFor(0), name: 'Cy', expired: true },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByRole('alert')).toContainText('expired');
  const off = await page.context().newPage();
  await mockBackend(off, {
    profile: null,
    phones: {},
    linksOn: false,
    link: { token: tokenFor(0), name: 'Cy' },
  });
  await off.goto(`/#/i/${tokenFor(0)}`);
  await expect(off.getByRole('alert')).toContainText('switched off');
  await expect(off.getByRole('button', { name: 'Join' })).toHaveCount(0);
});

async function expectGuideLink(page: Page): Promise<void> {
  const link = page.getByRole('link', { name: /What is this\?/ });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://djwirz.github.io/rack-clock/guide/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
}

test('the sign-in page asks for a link, with no phone form by default', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); // the narrowest phone we care about
  await mockBackend(page, { profile: null, phones: {} });
  await page.goto('/#/signin');
  await expect(page.getByText('Have a personal link')).toBeVisible();
  await expect(page.getByLabel('US mobile number')).toHaveCount(0);
  await expectGuideLink(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a person makes their own way back in; only the owner sees the switch', async ({ page }) => {
  const calls = await mockBackend(page, { profile: base, phones: {} });
  await signedIn(page);
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Make my link' }).click();
  await expect(page.getByLabel('Your link (shown once)')).toHaveValue(
    new RegExp(`#/i/${tokenFor(8)}$`),
  );
  await expect(page.getByLabel('Personal links can be made and used')).toHaveCount(0);
  expect(calls.map((c) => c.name)).toEqual(['mint_sign_in_link']);
});

test('the owner can switch links off', async ({ page }) => {
  const calls = await mockBackend(page, { profile: { ...base, is_owner: true }, phones: {} });
  await signedIn(page);
  await page.goto('/#/settings');
  await page.getByLabel('Personal links can be made and used').uncheck();
  await expect(page.getByRole('status')).toHaveText('Links are off.');
  expect(calls).toEqual([{ name: 'set_link_signin', body: { p_on: false } }]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a director gets a sign-in link for a player; a player has no such button', async ({
  page,
}) => {
  const calls = await mockBackend(page, { profile: director, phones: {}, directors: [ME] });
  await signedIn(page);
  await page.goto(`/#/t/${TID}/players`);
  await directorMode(page);
  await page.getByRole('button', { name: 'Sign-in link for Bo' }).click();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  expect(calls.map((c) => c.name)).toEqual(['mint_sign_in_link']);
  const other = await page.context().newPage();
  await mockBackend(other, { profile: base, phones: {} });
  await other.goto(`/#/t/${TID}/players`);
  await expect(other.getByRole('button', { name: /Sign-in link for/ })).toHaveCount(0);
});
