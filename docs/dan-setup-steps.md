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
