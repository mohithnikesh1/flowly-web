# Guest accounts, sign-up and usage limits: setup checklist

What's built: "Try it free" guest accounts (no email), "Create account" with email confirmation, saving a guest's planner by
adding an email later, beta usage limits, and AI cost cuts. The database part (`sql/11-limits-guests.sql`) and the two Edge
Functions are handled by Claude. The steps below need your dashboards. **Do them in this order**: the CAPTCHA step in particular
breaks logging in if it's switched on before the page that sends the bot-check token is live.

## Limits (beta)
| | Signed-up user | Guest |
|---|---|---|
| Assistant messages | 15 a day and 200 a month (typed or spoken) | 3 typed and 10 spoken turns with Orion, in total |
| Speech sent to transcription | 10 minutes a day | 3 minutes a day |
| All guests together | | 150 typed messages, 300 spoken turns and 30 minutes of speech per UTC day |

Change any of them with SQL, e.g. `update private.app_limits set user_daily_messages = 20;` (no redeploy needed).

## 1. OpenAI: a hard spending limit
OpenAI dashboard → your project → Limits: set a monthly budget and turn on hard-limit enforcement (not just an email alert).
Suggested for the beta: $25-50 a month.

## 2. Supabase: email that actually reaches people
Supabase's built-in email only sends to your own team and a few emails an hour, so real people won't get confirmation links.
Authentication → Emails → SMTP settings: connect a provider (for example Resend's free plan) and verify your sending domain.

## 3. Supabase: URLs
Authentication → URL Configuration: set the Site URL to your Space address, and add these Redirect URLs:
`https://<your-space-address>/app.html*`, `http://127.0.0.1:5500/app.html*` (Live Server) and `http://localhost:5500/app.html*`.

## 4. Supabase: turn on sign-ups and guests
Authentication → Sign In / Providers:
- **Allow new users to sign up**: on.
- **Confirm email**: on.
- **Allow anonymous sign-ins**: on.
- **Allow manual linking**: on (Supabase needs this to turn a guest into a normal account when they add an email).

Then test on localhost: "Try it free" → add a goal → Settings → "Save my progress" → open the email link → choose a password →
log out → log in with that email and password. The goal must still be there.

## 5. Cloudflare Turnstile (bot check)
1. Cloudflare dashboard → Turnstile → Add widget. Hostnames: your Space domain, `127.0.0.1` and `localhost`. Mode: Managed.
2. Put the **site key** (public) in `config.js`: `const TURNSTILE_SITE_KEY = "...";`
3. Push the page files to the Space and check that the login page shows the bot check there.
4. Only then: Supabase → Authentication → Attack Protection (Bot and Abuse Protection) → enable CAPTCHA, provider
   Turnstile, and paste the **secret key**. From now on every log in, sign up and "Try it" needs the token.

## 6. Clean up old guest accounts
Guests who never sign up leave accounts behind. Once a month run `select private.delete_stale_guests();` in the SQL Editor
(removes guest accounts older than 30 days and their planner data). To automate it, enable the pg_cron extension
(Database → Extensions) and run once:
`select cron.schedule('delete-stale-guests', '0 4 * * *', 'select private.delete_stale_guests()');`

## 7. Check costs after a week
`select usage_date, sum(message_count) msgs, sum(input_tokens) input, sum(cached_tokens) cached, sum(cache_write_tokens) written, sum(output_tokens) output from ai_usage_daily group by 1 order by 1 desc;`
If `cached` stays near zero, caching isn't working; if voice replies are worse than before, set the Edge Function secret
`VOICE_OPENAI_MODEL` to `gpt-5.6-terra` to switch voice back to the main model.
