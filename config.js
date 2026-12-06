// Safe to be public: the Supabase publishable key is designed to
// be visible in frontend code. Real protection comes from Row
// Level Security in the database, not from hiding this key.

const SUPABASE_URL = "https://nwpgsadtpflrvfnxfung.supabase.co"; // e.g. https://abcdefgh.supabase.co
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_JtHKwN9tt81ZKa826H_pzQ_28lUeS8p"; // starts with sb_publishable_
// Cloudflare Turnstile SITE key (public, safe to commit). Leave empty until you have created the widget; the bot check is then
// not shown. Turn on CAPTCHA in Supabase only AFTER the page with this key is live (steps in the private backend repository, notes/GUEST_SETUP.md).
const TURNSTILE_SITE_KEY = "";
