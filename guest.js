/* Guest accounts ("Try it" without an email) and keeping a guest's planner when they sign up.
   A guest is a real (anonymous) account, so everything they make is saved under the same user id. Adding an email turns it into
   a normal account: Supabase sends a confirmation link, and after it the person chooses a password here (app.html?upgraded=1).
   Also: a "Change password" button in Settings, and a warning before a guest logs out (their planner can't be recovered).
   Orion (the AI assistant and its voice mode) needs a signed-up account with a confirmed email: guests are asked to sign up,
   and people who haven't confirmed yet are asked to open the link (with a banner and a Resend Link button). */
(function () {
  'use strict';
  const byId = (id) => document.getElementById(id);
  const UPGRADED_URL = new URL('app.html?upgraded=1', location.href).href;
  let user = null;

  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // A small dialog with one field. onSubmit(value, setMessage) resolves to true when done (the dialog then stays open to show
  // the final message, with the main button removed).
  function fieldDialog({ title, copy, label, type, autocomplete, submitLabel, onSubmit }) {
    const dialog = make('dialog', 'small-dialog');
    const form = make('form');
    const header = make('header', 'dialog-header');
    const heading = make('h2', '', title); heading.id = 'guest-dialog-title-' + type;
    header.append(heading);
    dialog.setAttribute('aria-labelledby', heading.id);
    const field = make('div', 'field');
    const input = make('input');
    input.type = type; input.required = true; input.autocomplete = autocomplete; input.id = 'guest-field-' + type;
    if (type === 'password') input.minLength = 8;
    const lab = make('label', '', label); lab.htmlFor = input.id;
    field.append(lab, input);
    const message = make('p', 'muted small');
    message.setAttribute('role', 'status');
    const actions = make('div', 'dialog-actions');
    const cancel = make('button', '', 'Cancel'); cancel.type = 'button';
    const submit = make('button', 'primary', submitLabel); submit.type = 'submit';
    actions.append(cancel, submit);
    form.append(header, make('p', 'muted', copy), field, message, actions);
    dialog.append(form);
    document.body.append(dialog);
    const close = () => { dialog.close(); dialog.remove(); };
    cancel.addEventListener('click', close);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      submit.disabled = true; message.className = 'muted small'; message.textContent = 'Saving…';
      try {
        // Passwords are kept exactly as typed (the login page doesn't trim them either); only emails are trimmed.
        const value = type === 'password' ? input.value : input.value.trim();
        const done = await onSubmit(value, (text) => { message.textContent = text; });
        if (done) { submit.remove(); cancel.textContent = 'Close'; input.disabled = true; }
        else submit.disabled = false;
      } catch (err) {
        message.className = 'error small';
        message.textContent = err?.message || 'Something went wrong. Please try again.';
        submit.disabled = false;
      }
    });
    dialog.showModal();
    input.focus();
    return dialog;
  }

  // Guest -> account, step 1: add an email (Supabase sends a confirmation link that comes back to app.html?upgraded=1).
  function openSaveProgress() {
    if (!user?.is_anonymous || document.querySelector('dialog.small-dialog[open]')) return;
    fieldDialog({
      title: 'Keep your planner',
      copy: "Add your email to keep everything you've made and use it on any device. We'll send a link to confirm it, then you'll choose a password.",
      label: 'Email', type: 'email', autocomplete: 'email', submitLabel: 'Send Link',
      onSubmit: async (email, say) => {
        const { data, error } = await client.auth.updateUser({ email, data: { needs_password: true } }, { emailRedirectTo: UPGRADED_URL });
        if (error) {
          if (/already.*(registered|exists)|in use/i.test(error.message)) {
            throw new Error('That email already has an account. Log in to it instead (this guest planner stays separate).');
          }
          if (/email rate limit/i.test(error.message)) throw new Error('Flowly has sent a lot of emails in the last hour. Please try again later.');
          throw error;
        }
        say(`Check your inbox at ${email} and open the link. Your planner stays as it is in the meantime.`);
        if (data?.user) syncUser(data.user);
        return true;
      },
    });
  }

  // Step 2 (and Settings): choose a password.
  function openPassword(afterUpgrade, reset = false) {
    fieldDialog({
      title: afterUpgrade ? 'Choose a password' : reset ? 'Choose a new password' : 'Change password',
      copy: afterUpgrade ? `Your email is confirmed and your planner is saved to ${user?.email || 'your account'}. Choose a password to log in next time.`
        : 'Choose a new password (at least 8 characters).',
      label: 'New password', type: 'password', autocomplete: 'new-password', submitLabel: 'Save Password',
      onSubmit: async (password, say) => {
        if (password.length < 8) throw new Error('Use at least 8 characters.');
        const { data, error } = await client.auth.updateUser({ password, data: { needs_password: false } });
        if (error) throw error;
        say('Password saved.');
        if (data?.user) syncUser(data.user);
        return true;
      },
    });
  }

// ---------- who can use Orion (the chat assistant and voice mode) ----------
  // Guests: create an account first. Signed-up users: confirm their email first (they can use everything else right away).
  // The server checks the same thing on every request (ai-chat, ai-transcribe); this only explains it nicely beforehand.
  const APP_URL = new URL('app.html', location.href).href;
  // A new account waiting for its email to be confirmed is a guest account with the email attached (new_email).
  const pendingEmail = () => (user?.is_anonymous ? user.new_email || '' : user && !user.email_confirmed_at ? user.email || '' : '');
  const aiState = () => (!user ? 'none' : pendingEmail() ? 'unconfirmed' : user.is_anonymous ? 'guest' : 'ok');

  // A small dialog with a message and buttons. Each button: { label, primary, run(say) } where run resolves to true to close.
  function infoDialog({ title, copy, buttons }) {
    if (document.querySelector('dialog.small-dialog[open]')) return null;
    const dialog = make('dialog', 'small-dialog');
    const header = make('header', 'dialog-header');
    const heading = make('h2', '', title); heading.id = 'access-dialog-title';
    header.append(heading);
    dialog.setAttribute('aria-labelledby', heading.id);
    const message = make('p', 'muted small'); message.setAttribute('role', 'status');
    const actions = make('div', 'dialog-actions');
    const close = () => { dialog.close(); dialog.remove(); };
    const say = (text, error = false) => { message.className = error ? 'error small' : 'muted small'; message.textContent = text; };
    buttons.forEach((b) => {
      const button = make('button', b.primary ? 'primary' : '', b.label); button.type = 'button';
      button.addEventListener('click', async () => {
        if (!b.run) { close(); return; }
        button.disabled = true;
        try { if (await b.run(say)) close(); }
        catch (err) { say(err?.message || 'Something went wrong. Please try again.', true); }
        finally { button.disabled = false; }
      });
      actions.append(button);
    });
    dialog.append(header, make('p', '', copy), message, actions);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dialog);
    dialog.showModal();
    actions.querySelector('.primary')?.focus();
    return dialog;
  }

  function openSignUpNeeded() {
    infoDialog({
      title: 'Sign up to use Orion',
      copy: "Orion, the AI assistant, and its voice mode come with a free account. Sign up with your email to unlock them. Everything you've made here comes with you.",
      buttons: [
        { label: 'Not Now' },
        { label: 'Sign Up', primary: true, run: async () => { setTimeout(openSaveProgress, 0); return true; } },
      ],
    });
  }

  async function resendConfirmation(say) {
    const email = pendingEmail();
    if (!email) throw new Error('No email is waiting to be confirmed.');
    const type = user.is_anonymous ? 'email_change' : 'signup';
    const { error } = await client.auth.resend({ type, email, options: { emailRedirectTo: type === 'email_change' ? UPGRADED_URL : APP_URL } });
    if (error) throw new Error(/email rate limit/i.test(error.message) ? 'Flowly has sent a lot of emails in the last hour. Please try again later.' : /rate limit|too many|security purposes/i.test(error.message) ? 'A link was sent a moment ago. Please wait a minute before asking for another.' : error.message);
    say(`Sent. Check your inbox at ${email} (and the spam folder).`);
    return false;
  }

  // Fetches the account again: the email may have been confirmed in another tab or on another device.
  async function refreshUser() {
    try {
      const refreshed = await client.auth.refreshSession();
      const { data, error } = await client.auth.getUser();
      if (refreshed.error || error || !data?.user) return 'error';
      syncUser(data.user);
    } catch { return 'error'; }
    return aiState();
  }

  function openConfirmNeeded() {
    infoDialog({
      title: 'Confirm your email to use Orion',
      copy: `We sent a confirmation link to ${pendingEmail() || 'your email'}. Open it to unlock Orion, the AI assistant, and its voice mode. The rest of your planner already works.`,
      buttons: [
        { label: 'Not Now' },
        { label: 'Resend Link', run: resendConfirmation },
        { label: "I've Confirmed", primary: true, run: async (say) => {
          const result = await refreshUser();
          if (result === 'ok') { if (user?.user_metadata?.needs_password) setTimeout(() => openPassword(true), 0); return true; } // confirmed elsewhere: choose a password here
          say(result === 'error' ? "Couldn't check just now. Check your connection and try again." : "It isn't confirmed yet. Open the link in the email, then try again.", true);
          return false;
        } },
      ],
    });
  }

  function showConfirmBanner() {
    if (byId('confirm-banner')) return;
    const banner = make('div', 'guest-banner');
    banner.id = 'confirm-banner';
    banner.setAttribute('role', 'note');
    const text = make('p', '', `Confirm your email to save your account and unlock Orion, the AI assistant. We sent a link to ${pendingEmail()}.`);
    const button = make('button', 'plain', 'Resend Link');
    button.type = 'button';
    button.addEventListener('click', openConfirmNeeded);
    banner.append(text, button);
    document.querySelector('.topbar')?.after(banner);
  }

  // The master switch for all AI (sql/15), checked at most every 30 seconds. If it can't be read, Orion stays available.
  let switchChecked = 0, switchStatus = { enabled: true, message: null };
  async function aiSwitch() {
    if (Date.now() - switchChecked < 30000) return switchStatus;
    try {
      const { data, error } = await client.rpc('ai_global_status').maybeSingle();
      if (!error && data) { switchStatus = data; switchChecked = Date.now(); }
    } catch { /* offline: keep the last answer */ }
    return switchStatus;
  }
  function openAiOff(message) {
    infoDialog({ title: 'Orion is turned off', copy: message || 'Orion is turned off right now. The rest of your planner works normally.', buttons: [{ label: 'OK', primary: true }] });
  }

  // Called before opening the chat or starting voice mode. Resolves to true if Orion may be used.
  async function allowAi() {
    const status = await aiSwitch();
    if (status.enabled === false) { openAiOff(status.message); return false; }
    let state = aiState();
    if (state === 'unconfirmed') { const checked = await refreshUser(); if (checked !== 'error') state = checked; }
    if (state === 'ok') return true;
    if (state === 'guest') openSignUpNeeded();
    else if (state === 'unconfirmed') openConfirmNeeded();
    return false;
  }
  // The server said no (for example the page was open from before): explain, matching its reason.
  function explain(reason) {
    if (reason === 'ai_off') { switchChecked = 0; openAiOff(); }
    else if (reason === 'signup_required') openSignUpNeeded();
    else if (reason === 'confirm_email') openConfirmNeeded();
  }
  window.AiAccess = { allow: allowAi, explain, get state() { return aiState(); } };

  // A confirmed account made from a guest (or Create Account) that hasn't chosen a password yet: keep reminding.
  function showPasswordBanner() {
    if (byId('password-banner')) return;
    const banner = make('div', 'guest-banner');
    banner.id = 'password-banner';
    banner.setAttribute('role', 'note');
    const text = make('p', '', 'Choose a password so you can log in on other devices and after logging out.');
    const button = make('button', 'plain', 'Choose Password');
    button.type = 'button';
    button.addEventListener('click', () => openPassword(true));
    banner.append(text, button);
    document.querySelector('.topbar')?.after(banner);
  }
  function syncUser(next) {
    if (next) user = next;
    if (!user) return;
    ['guest-banner', 'confirm-banner', 'password-banner'].forEach((id) => byId(id)?.remove());
    const state = aiState();
    if (state === 'unconfirmed') showConfirmBanner();
    else if (user.is_anonymous) showBanner();
    else if (user.user_metadata?.needs_password) showPasswordBanner();
    const button = byId('account-extra-button');
    if (button) button.textContent = accountButtonLabel();
    // A guest who just added an email: show it as the account instead of Guest.
    const email = user.email || user.new_email || '';
    if (email && byId('account-name')?.textContent === 'Guest') {
      const name = email.split('@')[0];
      byId('account-name').textContent = name; byId('welcome-message').textContent = email; byId('settings-email').textContent = email;
      if (byId('user-initial')) byId('user-initial').textContent = name.slice(0, 1).toUpperCase();
    }
  }
  const accountButtonLabel = () => (aiState() === 'unconfirmed' ? 'Resend Confirmation' : user?.is_anonymous ? 'Save Progress' : user?.user_metadata?.needs_password ? 'Choose Password' : 'Change Password');

  function showBanner() {
    if (byId('guest-banner')) return;
    const banner = make('div', 'guest-banner');
    banner.id = 'guest-banner';
    banner.setAttribute('role', 'note');
    const text = make('p', '', "You're using a guest account. Sign up to keep your plans and to use Orion, the AI assistant and voice mode.");
    const button = make('button', 'plain', 'Sign Up');
    button.type = 'button';
    button.addEventListener('click', openSaveProgress);
    banner.append(text, button);
    const topbar = document.querySelector('.topbar');
    topbar?.after(banner);
  }

  function settingsControls() {
    const logout = byId('logout-button');
    if (!logout || byId('account-extra')) return;
    const extra = make('div', 'actions');
    extra.id = 'account-extra';
    const button = make('button', 'plain', accountButtonLabel());
    button.id = 'account-extra-button';
    button.type = 'button';
    // Decided at click time: the account may have been confirmed since the page loaded.
    button.addEventListener('click', () => (aiState() === 'unconfirmed' ? openConfirmNeeded() : user.is_anonymous ? openSaveProgress()
      : openPassword(Boolean(user.user_metadata?.needs_password))));
    (logout.closest('.settings-row') || logout).before(extra);
    extra.classList.add('settings-row');
    extra.append(button);
    // A guest who logs out can't get back in: warn first (checked at click time).
    {
      const original = logout.onclick;
      logout.onclick = async (event) => {
        if (!user?.is_anonymous) { if (original) original.call(logout, event); return; }
        const waiting = aiState() === 'unconfirmed';
        const ok = await confirmChoice(waiting ? 'Log out before confirming?' : 'Leave guest mode?',
          waiting ? `Your email isn't confirmed yet and there's no password, so you can only get back in by opening the link we sent to ${pendingEmail()}.`
            : "You're using a guest account. If you log out now, this planner can't be recovered. Save your progress first to keep it.",
          'Log Out Anyway', true);
        if (ok && original) original.call(logout, event);
      };
    }
  }

  window.addEventListener('planner-ready', (event) => {
    user = event.detail?.user || null;
    if (!user) return;
    const params = new URLSearchParams(location.search);
    if (params.get('upgraded') === '1') {
      history.replaceState(null, '', location.pathname);
      if (!user.is_anonymous && user.email) openPassword(true);
    } else if (params.get('reset') === '1') {
      history.replaceState(null, '', location.pathname);
      openPassword(false, true); // from a "Forgot password?" email
    }
    syncUser();
    settingsControls();
    // Create Account couldn't send the email (for example the hourly email limit): explain once.
    let note = '';
    try { note = sessionStorage.getItem('gp-signup-note') || ''; sessionStorage.removeItem('gp-signup-note'); } catch { /* storage blocked */ }
    if (note) infoDialog({ title: "We couldn't send the email yet", copy: note, buttons: [{ label: 'OK', primary: true }] });
  });

  // Lets the assistant and Orion offer sign-up when a guest runs out of free messages.
  window.GuestUpgrade = { open: openSaveProgress, get isGuest() { return Boolean(user?.is_anonymous); } };
})();
