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

## Dashboard steps for link sign-in, no Twilio (ADRs 0007 and 0008)
Each step is complete on its own: where to find it, what to do, how to know it worked. Steps 3 and 4 come after the database migration is applied (Claude runs it only when you say so).
1. **Allow anonymous sign-ins.** Supabase > Authentication > Sign In / Providers. Turn on "Allow anonymous sign-ins" and Save. Worked if it stays on after a reload. What it exposes: anyone who passes the Turnstile check can create an inert guest account with no rights and no profile; Supabase limits these per address. "Allow new users to sign up" stays on, because anonymous sign-in needs it.
2. **Turn off Email.** Same page, the Email provider: switch it off and Save. Leave Phone off. Leave "Allow manual linking" off. Turnstile and the rate limits stay as they are.
3. **Make yourself the owner.** Supabase > SQL Editor: run `select public.bootstrap_owner('Dan');` (type the name you want shown). It prints one link, once. Copy it into your phone's browser. Do not paste it into chat or anywhere else. It works once and for 24 hours.
4. **Join.** On the page the link opens, tap Set up. Worked if you land on the tournaments list and the Player | Director switch appears. Then Settings > Sign back in > Make my link, and keep that text somewhere private: it signs you in again if this phone forgets you.

If link sign-in is ever switched off, only the owner can switch it on again, in Settings. People already signed in are not affected.

## Guests (ADR 0009), after the guest migration is applied
1. Open the site signed in as owner, then **Settings > Guests and links**. Tick "Anyone can join as a guest". Worked if it says "Guests can join."
2. Open the site in a private window: the sign-in page shows a name box. Type a made-up name and tap Continue as a guest. Worked if you land on the tournaments list with that name.
3. When you are not inviting people, untick it. Guests already in stay in.


## If you are locked out as owner (ADR 0013), after the auth-gaps migration is applied
Use this when your browser forgot you and you have no saved link. It needs only your Supabase login.
1. Open the site on the phone you want to use, in the browser you will keep using, so it is ready. Do not sign in. Keep that tab.
2. On a computer, Supabase > SQL Editor: run `select public.recover_owner();`. It prints one link, once. (The default address is the Pages site; to use another, pass it: `select public.recover_owner('https://example.com');`.)
3. Get that link to the phone without pasting it into chat, a document or anywhere shared (for example, copy it in Notes on your own devices, or type it into the phone's address bar). It works once and for one hour. Running step 2 again replaces it.
4. Open the link on the phone and tap the button. Worked if you land on the tournaments list as owner (the Player | Director switch appears, and Settings shows the owner sections). Your old session on any other device stops working: that is intended.
5. Then, in Settings > Sign back in, tap Make my link and keep that text privately, so next time you do not need the dashboard.
What it exposes: the same access the Supabase login already gives. It turns "personal links can be made and used" on if it was off. The run is recorded in the audit log without any link.

## Old guest accounts and guests per tournament (ADR 0013)
1. **Clean-up:** as owner, Settings > Old guest accounts shows how many guest accounts have been unused for 30 days and are in no tournament. Tap Remove, then Yes, remove. Nobody in a tournament is touched. Worked if the count drops to none.
2. **Guests per tournament:** the owner's "Anyone can join as a guest" (Settings) is still the master switch. For each tournament where you want guests, open its Players tab in Director mode and tick "Guests can join this tournament". The sign-in page shows the name box only while the master switch is on and some tournament that has not started allows guests. Existing tournaments start with guests off.
