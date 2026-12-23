import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The app has its own origin (ADR 0002), so it is served from the root.

/** Cloudflare Pages `_headers` and the preview server share one policy, so the end-to-end tests run under it. */
function policy(supabaseUrl: string): Record<string, string> {
  const connect = ["'self'", 'https://challenges.cloudflare.com'];
  if (supabaseUrl) connect.push(new URL(supabaseUrl).origin);
  return {
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' https://challenges.cloudflare.com",
      'frame-src https://challenges.cloudflare.com',
      `connect-src ${connect.join(' ')}`,
      // Inline style attributes in the templates need this until they move to classes.
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
}

function headersFile(supabaseUrl: string): Plugin {
  let outDir = 'dist';
  return {
    name: 'rack-tournaments-headers',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const lines = Object.entries(policy(supabaseUrl)).map(([k, v]) => `  ${k}: ${v}`);
      writeFileSync(join(outDir, '_headers'), `/*\n${lines.join('\n')}\n`);
    },
  };
}

const supabaseUrl = process.env.VITE_SUPABASE_URL ?? '';

export default defineConfig({
  base: '/',
  plugins: [headersFile(supabaseUrl)],
  preview: { headers: policy(supabaseUrl) },
  test: { include: ['src/**/*.test.ts'] },
});
