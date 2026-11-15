'use strict';
// Sign-in page: log in, create an account (email confirmation), or try the planner as a guest (anonymous account).
// Guests can add their email later from inside the app; their planner stays with them (same account).
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const messageEl = byId('auth-message');
const submitButton = byId('auth-submit');
const guestButton = byId('try-guest');
const passwordInput = byId('password');
const APP_URL = new URL('app.html', location.href).href;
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
  byId('auth-subtitle').textContent = signup ? 'Free. We’ll send a link to confirm your email.' : 'Welcome back.';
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
  if (passwordInput.value.length < 8) throw new Error('Use at least 8 characters for your password.');
  const { data, error } = await supabaseClient.auth.signUp({
    email, password: passwordInput.value, options: { ...captchaOptions(), emailRedirectTo: APP_URL },
  });
  if (error) throw error;
  if (data.session) { window.location.replace(APP_URL); return; }
  showMessage(`Almost there: we sent a confirmation link to ${email}. Open it to finish creating your account.`, true);
}
async function guest() {
  const { error } = await supabaseClient.auth.signInAnonymously({ options: captchaOptions() });
  if (error) throw error;
  window.location.replace(APP_URL);
}

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (mode === 'signup') run('Creating your account…', signup);
  else run('Logging in…', login);
});
guestButton.addEventListener('click', () => run('Setting up your planner…', guest));

supabaseClient.auth.getSession().then(({ data, error }) => {
  if (error) showMessage(error.message);
  else if (data.session) window.location.replace(APP_URL);
}).catch(() => { showMessage('Could not check your session. Check your connection and retry.'); });
