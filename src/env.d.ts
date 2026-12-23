interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_INVITE_BASE_URL?: string;
  readonly VITE_PHONE_LOGIN?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
