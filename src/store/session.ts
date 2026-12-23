import { createClient, type Session as AuthSession } from '@supabase/supabase-js';
import type { Config } from '../config.ts';
import { guestMessage, signInMessage } from '../core/errors.ts';
import { availableModes, resolveMode, type Mode } from '../core/modes.ts';
import type { Profile } from '../core/types.ts';
import { Api, type Db } from './api.ts';

export type Status = 'loading' | 'guest' | 'signedIn';

const MODE_KEY = 'rt.mode';

/** Who is using the app: the sign-in session, their profile and their Player | Director mode. */
export class SessionStore extends EventTarget {
  status: Status = 'loading';
  profile: Profile | null = null;
  mode: Mode = 'player';
  readonly api: Api;
  private readonly db: Db;

  constructor(config: Config) {
    super();
    // The database has no generated types here, so the client is used untyped.
    const client: unknown = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    this.db = client as Db;
    this.api = new Api(this.db);
  }

  get modes(): Mode[] {
    return availableModes(this.profile);
  }

  async init(): Promise<void> {
    this.db.auth.onAuthStateChange((_event, session) => {
      // Not async: supabase-js holds a lock while this runs, so work is queued for later.
      setTimeout(() => void this.apply(session), 0);
    });
    const { data } = await this.db.auth.getSession();
    await this.apply(data.session);
  }

  private async apply(session: AuthSession | null): Promise<void> {
    if (!session) {
      this.status = 'guest';
      this.profile = null;
      this.mode = 'player';
    } else {
      this.profile = await this.api.getProfile(session.user.id).catch(() => null);
      this.status = 'signedIn';
      this.mode = resolveMode(localStorage.getItem(MODE_KEY), this.modes);
    }
    this.dispatchEvent(new Event('change'));
  }

  setMode(mode: Mode): void {
    if (!this.modes.includes(mode)) return;
    this.mode = mode;
    localStorage.setItem(MODE_KEY, mode);
    this.dispatchEvent(new Event('change'));
  }

  /** Returns an error message to show, or null when the code was sent. */
  async requestCode(e164: string, captchaToken: string): Promise<string | null> {
    const { error } = await this.db.auth.signInWithOtp({
      phone: e164,
      options: { captchaToken, shouldCreateUser: true },
    });
    return error ? signInMessage('send', error) : null;
  }

  /** Returns an error message to show, or null when signed in. */
  async verifyCode(e164: string, code: string): Promise<string | null> {
    const { error } = await this.db.auth.verifyOtp({ phone: e164, token: code, type: 'sms' });
    return error ? signInMessage('verify', error) : null;
  }

  /** A guest session for an invite link (ADR 0007). Returns a message to show, or null on success. */
  async signInAsGuest(captchaToken: string): Promise<string | null> {
    const { error } = await this.db.auth.signInAnonymously({ options: { captchaToken } });
    return error ? guestMessage(error) : null;
  }

  /** Guest sign-in (ADR 0009): a guest session, then a profile with the typed name. Returns a message, or null on success. */
  async continueAsGuest(name: string, captchaToken: string): Promise<string | null> {
    const problem = await this.signInAsGuest(captchaToken);
    if (problem) return problem;
    const failed = await this.api.claimGuest(name);
    if (failed) {
      await this.signOut(); // do not leave a half-made session behind
      return failed;
    }
    await this.reloadProfile();
    return null;
  }

  /** Reloads the profile, which an invite claim creates after the session already exists. */
  async reloadProfile(): Promise<void> {
    const { data } = await this.db.auth.getSession();
    await this.apply(data.session);
  }

  async signOut(): Promise<void> {
    await this.db.auth.signOut();
  }

  async saveProfile(name: string, hidePhone: boolean): Promise<void> {
    await this.api.setProfile(name, hidePhone);
    if (this.profile) {
      this.profile = await this.api.getProfile(this.profile.id);
      this.dispatchEvent(new Event('change'));
    }
  }
}
