/* Guest accounts ("Try it" without an email) and keeping a guest's planner when they sign up.
   A guest is a real (anonymous) account, so everything they make is saved under the same user id. Adding an email turns it into
   a normal account: Supabase sends a confirmation link, and after it the person chooses a password here (app.html?upgraded=1).
   Also: a "Change password" button in Settings, and a warning before a guest logs out (their planner can't be recovered). */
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
        const { error } = await client.auth.updateUser({ email }, { emailRedirectTo: UPGRADED_URL });
        if (error) {
          if (/already.*(registered|exists)|in use/i.test(error.message)) {
            throw new Error('That email already has an account. Log in to it instead (this guest planner stays separate).');
          }
          throw error;
        }
        say(`Check your inbox at ${email} and open the link. Your planner stays as it is in the meantime.`);
        return true;
      },
    });
  }

  // Step 2 (and Settings): choose a password.
  function openPassword(afterUpgrade) {
    fieldDialog({
      title: afterUpgrade ? 'Choose a password' : 'Change password',
      copy: afterUpgrade ? `Your email is confirmed and your planner is saved to ${user?.email || 'your account'}. Choose a password to log in next time.`
        : 'Choose a new password (at least 8 characters).',
      label: 'New password', type: 'password', autocomplete: 'new-password', submitLabel: 'Save Password',
      onSubmit: async (password, say) => {
        if (password.length < 8) throw new Error('Use at least 8 characters.');
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        say('Password saved.');
        return true;
      },
    });
  }

  function showBanner() {
    if (byId('guest-banner')) return;
    const banner = make('div', 'guest-banner');
    banner.id = 'guest-banner';
    banner.setAttribute('role', 'note');
    const text = make('p', '', "You're using a guest account. Add an email to keep your plans.");
    const button = make('button', 'plain', 'Save Progress');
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
    const button = make('button', 'plain', user.is_anonymous ? 'Save Progress' : 'Change Password');
    button.type = 'button';
    button.addEventListener('click', () => (user.is_anonymous ? openSaveProgress() : openPassword(false)));
    (logout.closest('.settings-row') || logout).before(extra);
    extra.classList.add('settings-row');
    extra.append(button);
    // A guest who logs out can't get back in: warn first.
    if (user.is_anonymous) {
      const original = logout.onclick;
      logout.onclick = async (event) => {
        const ok = await confirmChoice('Leave guest mode?',
          "You're using a guest account. If you log out now, this planner can't be recovered. Save your progress first to keep it.",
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
    }
    if (user.is_anonymous) showBanner();
    settingsControls();
  });

  // Lets the assistant and Orion offer sign-up when a guest runs out of free messages.
  window.GuestUpgrade = { open: openSaveProgress, get isGuest() { return Boolean(user?.is_anonymous); } };
})();
