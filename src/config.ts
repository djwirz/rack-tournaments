/** The plain-words guide, opened from the sign-in screen so people know what this is before logging in. */
export const GUIDE_URL = 'https://djwirz.github.io/rack-clock/guide/';

export interface Config {
  supabaseUrl: string;
  supabaseAnonKey: string;
  turnstileSiteKey: string;
  /** Optional: the friends' guide page that invitations link to. Unset means the app's own page. */
  inviteBase?: string;
  /** Show the phone-number sign-in form. Off by default: links are the way in (ADR 0008). */
  phoneLogin: boolean;
}

/** The three public build settings, or null if any is missing (the app then says so). */
export function loadConfig(): Config | null {
  const { VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_TURNSTILE_SITE_KEY } = import.meta.env;
  if (!VITE_SUPABASE_URL || !VITE_SUPABASE_ANON_KEY || !VITE_TURNSTILE_SITE_KEY) return null;
  const { VITE_INVITE_BASE_URL, VITE_PHONE_LOGIN } = import.meta.env;
  return {
    supabaseUrl: VITE_SUPABASE_URL,
    supabaseAnonKey: VITE_SUPABASE_ANON_KEY,
    turnstileSiteKey: VITE_TURNSTILE_SITE_KEY,
    phoneLogin: VITE_PHONE_LOGIN === 'on',
    ...(VITE_INVITE_BASE_URL ? { inviteBase: VITE_INVITE_BASE_URL } : {}),
  };
}

/** Where the clock lives, when Play now should offer to open it (ADR 0019). Unset: the button stays hidden. */
export function clockBase(): string | null {
  const url = import.meta.env.VITE_CLOCK_URL;
  return url && /^https:\/\//.test(url) ? url : null;
}
