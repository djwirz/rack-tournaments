import { describe, expect, it } from 'vitest';
import {
  buildInviteLink,
  buildInviteText,
  buildSignInText,
  parseInvitees,
  smsHref,
} from './invite.ts';

describe('parseInvitees', () => {
  it('reads one name per line, with an optional number', () => {
    const r = parseInvitees('Cy\nBo 555-555-0104\n(555) 555-0105 Di\nEd: +1 555 555 0106');
    expect(r.people).toEqual([
      { name: 'Cy', phone: null },
      { name: 'Bo', phone: '+15555550104' },
      { name: 'Di', phone: '+15555550105' },
      { name: 'Ed', phone: '+15555550106' },
    ]);
    expect(r.unreadable).toBe(0);
  });

  it('allows the same name twice (two friends can share a first name)', () => {
    expect(parseInvitees('Sam\nSam').people).toHaveLength(2);
  });

  it('counts unusable lines without echoing them', () => {
    const r = parseInvitees('555-555-0104\nBo 12345678\n   \nCy');
    expect(r.people).toEqual([{ name: 'Cy', phone: null }]);
    expect(r.unreadable).toBe(2);
    expect(JSON.stringify(r)).not.toContain('12345678');
  });

  it('keeps names to 40 characters', () => {
    expect(parseInvitees('x'.repeat(60)).people[0]?.name).toHaveLength(40);
  });

  it('returns nothing for empty text', () => {
    expect(parseInvitees('  \n ')).toEqual({ people: [], unreadable: 0 });
  });
});

describe('invite link and text', () => {
  const token = 'a'.repeat(64);
  it('uses the app page when there is no guide base', () => {
    expect(buildInviteLink(undefined, 'https://app.test/#/t/x', token)).toBe(
      `https://app.test/#/i/${token}`,
    );
  });
  it('puts the token in the fragment of the guide page', () => {
    expect(buildInviteLink('https://guide.test/invite/', 'https://app.test/', token)).toBe(
      `https://guide.test/invite/#i=${token}`,
    );
    expect(buildInviteLink('https://guide.test/invite/#old', 'https://app.test/', token)).toBe(
      `https://guide.test/invite/#i=${token}`,
    );
  });
  it('builds the text and a one-recipient sms link', () => {
    const text = buildInviteText('Dan', 'Friday Eights', 'Cy', 'https://x.test/#/i/1');
    expect(text).toBe(
      'Dan invited you to Friday Eights (pool tournament), Cy. Start here: https://x.test/#/i/1',
    );
    expect(smsHref('+15555550104', text)).toBe(
      `sms:+15555550104?&body=${encodeURIComponent(text)}`,
    );
  });
});

describe('buildSignInText', () => {
  it('names the person and carries the link', () => {
    expect(buildSignInText('Cy', 'https://x.test/#/i/1')).toBe(
      'Cy, here is your link to sign back in: https://x.test/#/i/1',
    );
  });
});
