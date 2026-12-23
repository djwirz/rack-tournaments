import { defineConfig } from 'vitest/config';

// The app has its own origin (ADR 0002), so it is served from the root.
export default defineConfig({
  base: '/',
  test: { include: ['src/**/*.test.ts'] },
});
