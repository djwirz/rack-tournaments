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
    link: { token: tokenFor(0), invitee: 'Cy' },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByRole('heading', { name: 'Friday Night 8-Ball' })).toBeVisible();
  await expect(page.getByText('Cy', { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page).toHaveURL(new RegExp(`#/t/${TID}/players$`));
  await expect(page.getByRole('link', { name: 'Cy' })).toBeVisible(); // the header shows their name
  expect(calls.map((c) => c.name)).toEqual(['claim_invitation']);
});

test('a link that was already used says so, and a made-up link is not valid', async ({ page }) => {
  await mockBackend(page, {
    profile: null,
    phones: {},
    link: { token: tokenFor(0), invitee: 'Cy', claimed: true },
  });
  await page.goto(`/#/i/${tokenFor(0)}`);
  await expect(page.getByRole('alert')).toContainText('already used');
  await expect(page.getByRole('button', { name: 'Join' })).toHaveCount(0);
  await page.goto(`/#/i/${tokenFor(5)}`);
  await expect(page.getByRole('alert')).toContainText('not valid');
});
