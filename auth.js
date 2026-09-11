'use strict';
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const loginForm = document.getElementById('login-form');
const messageEl = document.getElementById('auth-message');
const submitButton = loginForm.querySelector('button[type="submit"]');
let signingIn = false;
supabaseClient.auth.getSession().then(({ data, error }) => {
  if (error) messageEl.textContent = error.message;
  else if (data.session) window.location.replace('app.html');
}).catch(() => { messageEl.textContent = 'Could not check your session. Check your connection and retry.'; });
loginForm.addEventListener('submit', async event => {
  event.preventDefault(); if (signingIn) return;
  signingIn = true; submitButton.disabled = true; submitButton.textContent = 'Logging in…'; messageEl.textContent = '';
  try {
    const { error } = await supabaseClient.auth.signInWithPassword({ email: document.getElementById('email').value.trim(), password: document.getElementById('password').value });
    if (error) throw error;
    window.location.replace('app.html');
  } catch (error) { messageEl.textContent = error.message || 'Login failed. Please try again.'; }
  finally { signingIn = false; submitButton.disabled = false; submitButton.textContent = 'Log in'; }
});
