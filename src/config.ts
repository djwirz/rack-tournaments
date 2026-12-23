export interface Config {
  supabaseUrl: string;
  supabaseAnonKey: string;
  turnstileSiteKey: string;
}

/** The three public build settings, or null if any is missing (the app then says so). */
export function loadConfig(): Config | null {
  const { VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_TURNSTILE_SITE_KEY } = import.meta.env;
  if (!VITE_SUPABASE_URL || !VITE_SUPABASE_ANON_KEY || !VITE_TURNSTILE_SITE_KEY) return null;
  return {
    supabaseUrl: VITE_SUPABASE_URL,
    supabaseAnonKey: VITE_SUPABASE_ANON_KEY,
    turnstileSiteKey: VITE_TURNSTILE_SITE_KEY,
  };
}
