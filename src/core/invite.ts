import { normalizeUsPhone } from './phone.ts';

export interface Invitee {
  name: string;
  /** E.164 if the director typed one. Held in memory to open Messages; never sent or stored. */
  phone: string | null;
}

export interface ParsedInvitees {
  people: Invitee[];
  /** Lines that had no usable name or an unusable number. Never says which. */
  unreadable: number;
}

const NUMBER = /\+?\(?\d[\d\s().-]{5,}\d/;

/** One person per line (or separated by semicolons): a name, optionally followed by a number. */
export function parseInvitees(text: string): ParsedInvitees {
  const people: Invitee[] = [];
  let unreadable = 0;
  for (const raw of text.split(/[\n;]+/)) {
    const line = raw.trim();
    if (line === '') continue;
    const match = NUMBER.exec(line);
    let phone: string | null = null;
    let rest = line;
    if (match) {
      const parsed = normalizeUsPhone(match[0]);
      if (!parsed.ok) {
        unreadable++;
        continue;
      }
      phone = parsed.e164;
      rest = line.replace(match[0], ' ');
    }
    const name = rest
      .replace(/[,:\-–—]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    if (name === '') {
      unreadable++;
      continue;
    }
    people.push({ name, phone });
  }
  return { people, unreadable };
}

/**
 * The one link in the text. With a base (the friends' guide page) the token rides in the fragment,
 * which is not sent to servers; without one it is the app's own page.
 */
export function buildInviteLink(base: string | undefined, appUrl: string, token: string): string {
  const clean = base?.trim();
  if (clean) return `${clean.replace(/#.*$/, '')}#i=${token}`;
  return `${appUrl.replace(/#.*$/, '')}#/i/${token}`;
}

export function buildInviteText(
  director: string,
  tournament: string,
  name: string,
  link: string,
): string {
  return `${director} invited you to ${tournament} (pool tournament), ${name}. Start here: ${link}`;
}

/** Opens the director's own Messages app with one recipient, so invitees never see each other. */
export function smsHref(phone: string, text: string): string {
  return `sms:${phone}?&body=${encodeURIComponent(text)}`;
}

export function buildSignInText(name: string, link: string): string {
  return `${name}, here is your link to sign back in: ${link}`;
}
