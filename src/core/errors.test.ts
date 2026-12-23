import { describe, expect, it } from 'vitest';
import { guestMessage, signInMessage } from './errors.ts';

describe('signInMessage', () => {
  it('explains rate limits differently per step', () => {
    expect(signInMessage('send', { status: 429 })).toMatch(/Too many codes/);
    expect(signInMessage('verify', { code: 'over_request_rate_limit' })).toMatch(
      /Too many attempts/,
    );
  });
  it('covers a failed check, a bad code and everything else', () => {
    expect(signInMessage('send', { code: 'captcha_failed' })).toMatch(/check did not pass/);
    expect(signInMessage('verify', { code: 'otp_expired' })).toMatch(/code did not work/);
    expect(signInMessage('send', {})).toMatch(/could not send/);
  });
});

describe('guestMessage', () => {
  it('explains a failed check, rate limits and everything else in plain words', () => {
    expect(guestMessage({ code: 'anonymous_provider_disabled' })).not.toContain('secret');
    expect(guestMessage({ code: 'captcha_failed' })).toMatch(/check/);
    expect(guestMessage({ status: 429 })).toMatch(/Too many/);
  });
});
