import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built app on a phone-sized screen.
const PORT = Number(process.env['E2E_PORT'] ?? 4190);
// A second build with the phone sign-in form switched on (VITE_PHONE_LOGIN, ADR 0008).
const PHONE_PORT = PORT + 1;
// Fake public settings: the tests answer every call to the fake backend themselves (e2e/support.ts),
// and Cloudflare publishes the always-pass Turnstile site key below for tests.
const env = {
  VITE_SUPABASE_URL: 'https://fake.supabase.test',
  VITE_SUPABASE_ANON_KEY: 'fake-anon-key',
  VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
};

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${String(PORT)}/`,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'portrait', testIgnore: /phone\.spec/ },
    {
      name: 'phone-login',
      testMatch: /phone\.spec/,
      use: { baseURL: `http://localhost:${String(PHONE_PORT)}/` },
    },
  ],
  webServer: [
    {
      command: `pnpm build && pnpm exec vite preview --port ${String(PORT)} --strictPort`,
      url: `http://localhost:${String(PORT)}/`,
      env,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm exec vite build --outDir dist-phone --emptyOutDir && node e2e/serve.mjs dist-phone ${String(PHONE_PORT)}`,
      url: `http://localhost:${String(PHONE_PORT)}/`,
      env: { ...env, VITE_PHONE_LOGIN: 'on' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
