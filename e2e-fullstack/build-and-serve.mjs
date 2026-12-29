// Builds the app against the local stack (keys read from `supabase status`, never stored) and serves it.
import { execFileSync, spawn } from 'node:child_process';

const port = process.argv[2];
const out = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8' });
const get = (k) => new RegExp(`^${k}="?([^"\\n]+)"?$`, 'm').exec(out)?.[1];
const url = get('API_URL');
if (!url?.startsWith('http://127.0.0.1')) throw new Error('local stack not running');
const env = {
  ...process.env,
  VITE_SUPABASE_URL: url,
  VITE_SUPABASE_ANON_KEY: get('ANON_KEY'),
  // Cloudflare's published always-pass test key; the page's script is replaced by the tests anyway.
  VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  VITE_PHONE_LOGIN: '',
};
execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', 'dist-fullstack', '--emptyOutDir'], {
  env,
  stdio: 'inherit',
});
spawn('node', ['e2e/serve.mjs', 'dist-fullstack', port], { stdio: 'inherit' });
