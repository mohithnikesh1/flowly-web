'use strict';
// Sign-in page: log in, create an account, or try the planner as a guest (anonymous account).
// Create Account starts a planner straight away: a guest account with the email attached and waiting for confirmation.
// The link in the email makes it a full account (the person then chooses a password) and unlocks Orion, the AI assistant.
// Guests can add their email later from inside the app; their planner stays with them (same account).
const SIGNIN_UNAVAILABLE = 'Sign-in could not load. Check your connection and reload this page.';
const supabaseClient = typeof SUPABASE_URL === 'string' && typeof SUPABASE_PUBLISHABLE_KEY === 'string'
  ? window.supabase?.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) : null;
const accountView = document.documentElement.dataset.account;
const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const messageEl = byId(accountView ? 'auth-message' : 'guest-message');
const submitButton = byId('auth-submit');
const guestButton = byId(accountView ? 'try-guest' : 'hero-guest');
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
let waitingForCheck = false;
function loadCheck() {
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  document.head.append(script);
  let tries = 0;
  const captchaTheme = () => document.documentElement.dataset.theme || window.PlannerTheme?.resolved() || 'auto';
  window.addEventListener('gp-theme-change', () => {
    if (widgetId === null || !window.turnstile) return;
    window.turnstile.remove(widgetId); widgetId = null; captchaToken = null; renderWhenReady();
  });
  function renderWhenReady() {
    if (window.turnstile) {
      widgetId = window.turnstile.render(accountView ? '#captcha' : '#guest-check', {
        sitekey: SITE_KEY, theme: captchaTheme(),
        callback: (token) => {
          captchaToken = token;
          if (waitingForCheck) {
            waitingForCheck = false;
            run('Opening…', guest);
          }
        },
        'expired-callback': () => { captchaToken = null; },
        'error-callback': () => {
          captchaToken = null;
          waitingForCheck = false;
          showMessage('The security check failed. Please try again.');
        },
      });
    } else if (++tries < 100) setTimeout(renderWhenReady, 150);
    else {
      waitingForCheck = false;
      showMessage('The security check could not load. Check your connection or ad blocker, then reload.');
    }
  }
  renderWhenReady();
}
if (SITE_KEY && accountView) loadCheck();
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
  if (!supabaseClient) {
    showMessage(SIGNIN_UNAVAILABLE);
    return;
  }
  busy = true;
  const buttons = [submitButton, guestButton, forgotButton, byId('tab-login'), byId('tab-signup')];
  const active = action === guest ? guestButton : action === forgot ? forgotButton : submitButton;
  const caption = active.querySelector('span') || active;
  const before = caption.textContent;
  buttons.forEach((b) => { b.disabled = true; });
  caption.textContent = label;
  showMessage('');
  try { await action(); }
  catch (error) { showMessage(friendly(error)); if (action !== guest) byId('email').focus(); }
  finally {
    busy = false;
    buttons.forEach((b) => { b.disabled = false; });
    caption.textContent = before;
    resetCaptcha();
  }
}

// ---------- log in / create account ----------
function setMode(next) {
  if (busy) return;
  mode = next;
  const signup = mode === 'signup';
  if (accountView) {
    document.documentElement.dataset.account = mode;
    document.title = (signup ? 'Sign up' : 'Log in') + ' · Flowly';
    const url = new URL(location.href);
    if (url.searchParams.get('auth') !== mode) {
      url.searchParams.set('auth', mode);
      history.replaceState(history.state, '', url);
    }
  }
  byId('tab-login').setAttribute('aria-selected', String(!signup));
  byId('tab-signup').setAttribute('aria-selected', String(signup));
  byId('tab-login').tabIndex = signup ? -1 : 0;
  byId('tab-signup').tabIndex = signup ? 0 : -1;
  byId('auth-panel').setAttribute('aria-labelledby', signup ? 'tab-signup' : 'tab-login');
  // A password is chosen after the email is confirmed (Supabase only allows it then), so sign-up asks for the email only.
  passwordInput.hidden = signup; passwordLabel.hidden = signup; passwordInput.required = !signup; passwordInput.disabled = signup;
  forgotButton.hidden = signup;
  submitButton.textContent = signup ? 'Create Account' : 'Log In';
  passwordInput.autocomplete = signup ? 'new-password' : 'current-password';
  passwordInput.minLength = signup ? 8 : 0;
  showMessage(supabaseClient ? '' : SIGNIN_UNAVAILABLE);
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
  // Reuse a returning visitor's planner, including an existing guest session.
  const session = await supabaseClient.auth.getSession();
  if (session.error) throw session.error;
  if (session.data.session) return window.location.replace(APP_URL);
  const { error } = await supabaseClient.auth.signInAnonymously({ options: captchaOptions() });
  if (error) throw error;
  window.location.replace(APP_URL);
}

const forgotButton = byId('forgot-password');
// Keep a single label for the busy state to restore. Direct login stays on its original URL.
if (accountView === 'signup') setMode('signup');
else submitButton.textContent = 'Log In';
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
guestButton.addEventListener('click', () => {
  if (busy || waitingForCheck) return;
  if (!accountView && SITE_KEY && !captchaToken && supabaseClient) {
    waitingForCheck = true;
    showMessage('Checking your browser…', true);
    if (widgetId === null) loadCheck();
    else resetCaptcha();
    return;
  }
  run('Opening…', guest);
});

// ---------- desktop app ----------
// The installer for this computer: Windows or Mac (built by GitHub Actions, .github/workflows/desktop.yml, and kept on
// this repository's Releases page; a new version needs these links updated). Never on phones or tablets, and never
// inside the desktop app itself (Tauri adds __TAURI_INTERNALS__ to its window). An iPad says "Macintosh" too, but has a
// touch screen.
const desktopBox = byId('desktop-download');
const inDesktopApp = '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
if (inDesktopApp) {
  // Retain the wordmark without a link back to the website.
  const brand = document.querySelector('.lp-return');
  brand.removeAttribute('href');
  brand.removeAttribute('aria-label');
  byId('landing').remove();
}
const ua = navigator.userAgent;
const onWindowsPc = /Windows NT/.test(ua) && !/Mobile|Xbox/.test(ua);
const onMac = /Macintosh/.test(ua) && !(navigator.maxTouchPoints > 1);
if (desktopBox && !inDesktopApp && !('installed' in document.documentElement.dataset) && (onWindowsPc || onMac)) {
  if (onMac) {
    const link = byId('desktop-download-link');
    link.href = 'https://github.com/mohithnikesh1/flowly-web/releases/download/v0.1.1/Flowly_0.1.1_universal.dmg';
    byId('desktop-download-note').textContent = 'Free for Intel and Apple silicon Macs (v0.1.1). Drag Flowly to Applications. This test build is unsigned, so macOS may show a warning.';
  }
  desktopBox.hidden = false;
  // Share the account page's installer choice with the public homepage.
  const heroDownload = byId('hero-download');
  if (heroDownload && !accountView) {
    heroDownload.href = byId('desktop-download-link').href;
    const platform = document.createElement('span');
    platform.textContent = onMac ? ' for Mac' : ' for Windows';
    heroDownload.querySelector('span').replaceChildren('Download', platform);
  }
}

// Explicit visits from the planner stay on Home. Normal startup still resumes
// the current planner, including an anonymous planner, without a second signup.
async function checkSession() {
  if (!supabaseClient) return showMessage(SIGNIN_UNAVAILABLE);
  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (busy) return;
    if (error) return showMessage(friendly(error));
    const entry = document.documentElement.dataset;
    if ('home' in entry) {
      if (data.session) entry.returning = '';
      else delete entry.returning;
    } else if (data.session) window.location.replace(APP_URL);
  } catch {
    showMessage('Could not check your session. Check your connection and retry.');
  }
}
checkSession();
window.addEventListener?.('pageshow', event => { if (event.persisted) checkSession(); });
