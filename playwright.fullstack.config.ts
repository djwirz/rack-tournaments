import { defineConfig } from '@playwright/test';

// Full-stack tests: the built app and plain function calls against a LOCAL Supabase stack
// (`supabase start`, see docs/testing-report-2026-12.md). Separate from the mock-backend config
// on purpose; `pnpm e2e` never touches the local database.
const PORT = Number(process.env['FULLSTACK_PORT'] ?? 4290);
// One seed for the main process and its workers, so test titles agree; FUZZ_SEED=n replays a run.
process.env['FUZZ_SEED'] ??= String(Date.now() % 1_000_000);

export default defineConfig({
  testDir: 'e2e-fullstack',
  testMatch: /\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  expect: { timeout: 8000 },
  reporter: [['list']],
  globalSetup: './e2e-fullstack/global-setup.ts',
  use: {
    actionTimeout: 10_000,
    baseURL: `http://127.0.0.1:${String(PORT)}/`,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node e2e-fullstack/build-and-serve.mjs ${String(PORT)}`,
    url: `http://127.0.0.1:${String(PORT)}/`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
