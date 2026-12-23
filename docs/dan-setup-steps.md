# Steps only Dan can do

No secrets in the repo, ever. Keys go in the provider dashboards and GitHub's repository secrets. Claude can't and shouldn't create these accounts.

1. **GitHub:** apply `.github/rulesets/protect-main.json` (Settings > Rules) so `main` needs a pull request and green checks.
2. **Supabase:** create a project on the free plan. Note the project URL and the anon (public) key; they go in Cloudflare's environment settings as build variables. The service-role key never goes into the app or the repo; it is only for CI secrets if a job needs it.
3. **Twilio:** create an account and a Verify service; set a spending cap. Enter the Twilio credentials in Supabase's dashboard (Authentication > Providers > Phone). Check the current price per verification.
4. **Cloudflare:** create an account, a Pages project connected to this repo, and a Turnstile site. The Turnstile secret goes in Supabase's captcha settings; the site key is public and goes in the build variables.
5. **GitHub repository secrets** (names to be fixed in the backend slice; values never in chat or files): the keep-alive URL and key.
6. **Allowed origins:** tell Claude the final addresses so the allowlist (ADR 0002) can be set. Don't widen it without a decision.
7. **Owner row:** after your first sign-in, set your account as owner in the database dashboard (a one-line SQL step Claude will write for you to run).
8. Later: US carrier registration, only when text notifications are built.

## Where things stand (2026-12-23)
Done: Supabase project `rack-tournaments` with both migrations applied; Cloudflare Pages project and Turnstile widget. Twilio is on a trial account (real texts need an upgrade, which is your decision).

## Dashboard steps for the app shell (you enter every key and secret)
1. **Supabase > Authentication > Attack Protection:** turn on CAPTCHA, provider Turnstile, paste the widget's secret key. (The secret passed through an earlier tool output once; roll it in Cloudflare first if you want to be careful.)
2. **Supabase > Authentication > Rate Limits:** set SMS messages per hour and verification attempts to small numbers (single digits per hour is plenty for a friend group). Twilio Verify's own attempt cap gives the wrong-code lockout.
3. **Supabase > Authentication > URL Configuration:** Site URL and redirect `https://rack-tournaments.pages.dev` only.
4. **Cloudflare Pages > rack-tournaments > Settings > Variables and Secrets** (Production and Preview): `VITE_SUPABASE_URL` (the project's API URL), `VITE_SUPABASE_ANON_KEY` (the public anon key) and `VITE_TURNSTILE_SITE_KEY` (the widget's site key). These are public by design; the secret key never goes here. Then redeploy.
5. **GitHub > Settings > Secrets and variables > Actions:** `SUPABASE_URL` and `SUPABASE_ANON_KEY` for the keep-alive workflow.
6. Optional, for testing without Twilio: Supabase > Authentication > Providers > Phone, add a fake test number and code under test phone numbers.
