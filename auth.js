'use strict';
// Sign-in page: log in, create an account, or try the planner as a guest (anonymous account).
// Create Account starts a planner straight away: a guest account with the email attached and waiting for confirmation.
// The link in the email makes it a full account (the person then chooses a password) and unlocks Orion, the AI assistant.
// Guests can add their email later from inside the app; their planner stays with them (same account).
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const messageEl = byId('auth-message');
const submitButton = byId('auth-submit');
const guestButton = byId('try-guest');
const passwordInput = byId('password');
const APP_URL = new URL('app.html', location.href).href;
const UPGRADED_URL = new URL('app.html?upgraded=1', location.href).href;
const passwordLabel = document.querySelector('label[for="password"]');
let mode = 'login';
let busy = false;

// ---------- bot check (Cloudflare Turnstile) ----------
// Shown only when a site key is set in config.js. The real protection is Supabase's CAPTCHA setting, which checks the token.
const SITE_KEY = typeof TURNSTILE_SITE_KEY === 'string' ? TURNSTILE_SITE_KEY.trim() : '';
let captchaToken = null;
let widgetId = null;
if (SITE_KEY) {
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  document.head.append(script);
  let tries = 0;
  const captchaTheme = () => (window.PlannerTheme ? window.PlannerTheme.resolved() : 'auto');
  window.addEventListener('gp-theme-change', () => {
    if (widgetId === null || !window.turnstile) return;
    window.turnstile.remove(widgetId); widgetId = null; captchaToken = null; renderWhenReady();
  });
  function renderWhenReady() {
    if (window.turnstile) {
      widgetId = window.turnstile.render('#captcha', {
        sitekey: SITE_KEY, theme: captchaTheme(),
        callback: (token) => { captchaToken = token; },
        'expired-callback': () => { captchaToken = null; },
        'error-callback': () => { captchaToken = null; },
      });
    } else if (++tries < 100) setTimeout(renderWhenReady, 150);
    else showMessage('The security check could not load. Check your connection or ad blocker, then reload.');
  }
  renderWhenReady();
}
// A token works once, so a fresh one is requested after every attempt.
function resetCaptcha() {
  captchaToken = null;
  if (widgetId !== null && window.turnstile) window.turnstile.reset(widgetId);
}
function captchaOptions() {
  if (!SITE_KEY) return {};
  if (!captchaToken) throw new Error('One moment: the security check is still running. Try again in a second.');
  return { captchaToken };
}

// ---------- messages ----------
function showMessage(text, info = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle('is-info', info);
}
function friendly(error) {
  const text = String(error?.message || error || '');
  if (/anonymous sign-ins are disabled/i.test(text)) return "Guest mode isn't switched on yet. Please create an account instead.";
  if (/signups? not allowed|signup is disabled/i.test(text)) return "New accounts aren't open yet.";
  if (/captcha/i.test(text)) return 'The security check failed. Please try again.';
  if (/email not confirmed/i.test(text)) return 'Please confirm your email first: open the link we sent you.';
  if (/invalid login credentials/i.test(text)) return "That email and password don't match.";
  if (/already.*(registered|exists)|in use/i.test(text)) return 'That email already has an account. Log in instead.';
  if (/email rate limit/i.test(text)) return 'Flowly has sent a lot of emails in the last hour. Please try again later.';
  if (/rate limit|too many/i.test(text)) return 'Too many attempts. Please wait a minute and try again.';
  return text || 'Something went wrong. Please try again.';
}

async function run(label, action) {
  if (busy) return;
  busy = true;
  const buttons = [submitButton, guestButton];
  const before = buttons.map((b) => b.textContent);
  buttons.forEach((b) => { b.disabled = true; });
  (action === guest ? guestButton : submitButton).textContent = label;
  showMessage('');
  try { await action(); }
  catch (error) { showMessage(friendly(error)); if (action !== guest) byId('email').focus(); }
  finally {
    busy = false;
    buttons.forEach((b, i) => { b.disabled = false; b.textContent = before[i]; });
    resetCaptcha();
  }
}

// ---------- log in / create account ----------
function setMode(next) {
  mode = next;
  const signup = mode === 'signup';
  byId('tab-login').setAttribute('aria-selected', String(!signup));
  byId('tab-signup').setAttribute('aria-selected', String(signup));
  byId('tab-login').tabIndex = signup ? -1 : 0;
  byId('tab-signup').tabIndex = signup ? 0 : -1;
  loginForm.setAttribute('aria-labelledby', signup ? 'tab-signup' : 'tab-login');
  byId('auth-title').textContent = signup ? 'Create an account' : 'Log in';
  byId('auth-subtitle').textContent = signup ? 'Free. Start right away: we’ll email you a link to confirm your account, then you’ll choose a password.' : 'Welcome back.';
  // A password is chosen after the email is confirmed (Supabase only allows it then), so sign-up asks for the email only.
  passwordInput.hidden = signup; passwordLabel.hidden = signup; passwordInput.required = !signup; passwordInput.disabled = signup;
  forgotButton.hidden = signup;
  submitButton.textContent = signup ? 'Create Account' : 'Log In';
  passwordInput.autocomplete = signup ? 'new-password' : 'current-password';
  passwordInput.minLength = signup ? 8 : 0;
  showMessage('');
}
byId('tab-login').addEventListener('click', () => setMode('login'));
byId('tab-signup').addEventListener('click', () => setMode('signup'));
// Tabs: arrow keys move between Log In and Create Account.
document.querySelector('.auth-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 'login' : event.key === 'End' ? 'signup' : mode === 'login' ? 'signup' : 'login';
  setMode(next); byId(next === 'login' ? 'tab-login' : 'tab-signup').focus();
});

async function login() {
  const { error } = await supabaseClient.auth.signInWithPassword({
    email: byId('email').value.trim(), password: passwordInput.value, options: captchaOptions(),
  });
  if (error) throw error;
  window.location.replace(APP_URL);
}
async function signup() {
  const email = byId('email').value.trim();
  if (!email) throw new Error('Enter your email.');
  // Start the planner now, then attach the email: Supabase sends a confirmation link (it comes back to app.html?upgraded=1).
  const { error } = await supabaseClient.auth.signInAnonymously({ options: captchaOptions() });
  if (error) throw error;
  const { error: emailError } = await supabaseClient.auth.updateUser({ email, data: { needs_password: true } }, { emailRedirectTo: UPGRADED_URL });
  if (emailError) {
    // The email already has an account: log out of the new planner and say so.
    if (/already.*(registered|exists)|in use/i.test(emailError.message)) { await supabaseClient.auth.signOut().catch(() => {}); throw emailError; }
    // Anything else (often Supabase's hourly email limit): keep the new planner as a guest and explain in the app.
    try { sessionStorage.setItem('gp-signup-note', `Your planner is ready, but the confirmation email to ${email} couldn't be sent just now. ${friendly(emailError)} Use Sign Up in the banner to send it again; everything you add meanwhile is kept.`); } catch { /* storage blocked */ }
  }
  window.location.replace(APP_URL);
}
async function guest() {
  const { error } = await supabaseClient.auth.signInAnonymously({ options: captchaOptions() });
  if (error) throw error;
  window.location.replace(APP_URL);
}

const forgotButton = byId('forgot-password');
async function forgot() {
  const email = byId('email').value.trim();
  if (!email) throw new Error('Enter your email first, then choose Forgot Password.');
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: new URL('app.html?reset=1', location.href).href, ...captchaOptions() });
  if (error) throw error;
  showMessage(`If there's an account for ${email}, we sent a link to choose a new password.`, true);
}
forgotButton.addEventListener('click', () => run('Sending…', forgot));

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (mode === 'signup') run('Creating your account…', signup);
  else run('Logging in…', login);
});
guestButton.addEventListener('click', () => run('Setting up your planner…', guest));

// ---------- desktop app ----------
// The installer for this computer: Windows or Mac (built by GitHub Actions, .github/workflows/desktop.yml, and kept on
// this repository's Releases page; a new version needs these links updated). Never on phones or tablets, and never
// inside the desktop app itself (Tauri adds __TAURI_INTERNALS__ to its window). An iPad says "Macintosh" too, but has a
// touch screen.
const desktopBox = byId('desktop-download');
const inDesktopApp = '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
const ua = navigator.userAgent;
const onWindowsPc = /Windows NT/.test(ua) && !/Mobile|Xbox/.test(ua);
const onMac = /Macintosh/.test(ua) && !(navigator.maxTouchPoints > 1);
if (desktopBox && !inDesktopApp && (onWindowsPc || onMac)) {
  if (onMac) {
    const link = byId('desktop-download-link');
    link.href = 'https://github.com/mohithnikesh1/flowly-web/releases/download/v0.1.0/Flowly_0.1.0_universal.dmg';
    byId('desktop-download-note').textContent = 'Free for Mac, Intel and Apple silicon (version 0.1). Open the file and drag Flowly to Applications. If macOS blocks it the first time: System Settings, Privacy & Security, Open Anyway.';
  }
  desktopBox.hidden = false;
}

supabaseClient.auth.getSession().then(({ data, error }) => {
  if (error) showMessage(error.message);
  else if (data.session) window.location.replace(APP_URL);
}).catch(() => { showMessage('Could not check your session. Check your connection and retry.'); });
