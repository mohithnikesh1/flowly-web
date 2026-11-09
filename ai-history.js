/* "Recent AI changes" card on the Settings page. Lists what the assistant changed and offers
   Undo for changes still inside their 24-hour window. Uses the signed-in user's own session. */
(function () {
  'use strict';
  const LIMIT = 20;
  let card, listEl, statusEl, loading = false, applier = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const getApplier = () => applier || (applier = AiApply.create({ db, core: PlannerCore }));

  function when(iso) {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: db.timezone }).format(new Date(iso));
  }

  function stateText(entry, state) {
    if (state === 'undone') return `Undone ${when(entry.undone_at)}`;
    if (state === 'available') return `Can be undone until ${when(entry.undo_expires_at)}`;
    return 'The 24-hour Undo window has ended';
  }

  function row(entry) {
    const state = AiCore.historyState(entry, Date.now());
    const item = el('li', `ai-history-item state-${state}`);
    const copy = el('div', 'ai-history-copy');
    copy.append(el('p', 'ai-history-summary', entry.summary), el('p', 'muted small', `${when(entry.created_at)} · ${stateText(entry, state)}`));
    const message = el('p', 'muted small ai-history-message'); message.setAttribute('role', 'status');
    copy.append(message);
    item.append(copy);
    if (state === 'available') {
      const undo = el('button', 'ai-undo-button', 'Undo'); undo.type = 'button';
      undo.addEventListener('click', async () => {
        undo.disabled = true; message.textContent = '';
        let failure = null;
        const ok = await change(async () => { try { await getApplier().undo(entry); } catch (e) { failure = e; throw e; } }, 'Change undone.');
        if (ok) await load();
        else { message.textContent = failure ? failure.message : 'Undo could not run right now. Please try again.'; undo.disabled = Boolean(failure); }
      });
      item.append(undo);
    }
    return item;
  }

  async function load() {
    if (loading || !card || typeof db === 'undefined' || !db.user) return;
    loading = true; statusEl.textContent = 'Loading…';
    // Saved copies of deleted items are only needed for Undo. Once the window ends, keep just the one-line summary.
    // Best effort: a failure here never blocks the list.
    try { await db.client.from('ai_change_log').update({ before_state: { cleared: true } }).eq('user_id', db.user.id).in('action', AiApply.DELETE_ACTIONS).lt('undo_expires_at', new Date().toISOString()); } catch { /* ignore */ }
    try {
      const { data, error } = await db.client.from('ai_change_log').select('*').eq('user_id', db.user.id).order('created_at', { ascending: false }).limit(LIMIT);
      if (error) throw new Error(AiApply.SETUP_MESSAGE);
      listEl.replaceChildren(...(data || []).map(row));
      statusEl.textContent = data && data.length ? '' : 'No AI changes yet. Changes you approve in the assistant will be listed here.';
    } catch (e) {
      listEl.replaceChildren();
      statusEl.textContent = e.message;
    } finally { loading = false; }
  }

  function build() {
    const settings = document.getElementById('settings-view');
    if (!settings) return;
    card = el('div', 'settings-card ai-history-card');
    const head = el('div', 'section-header');
    head.append(el('h2', '', 'Recent AI changes'));
    const refresh = el('button', 'text-button', 'Refresh'); refresh.type = 'button'; refresh.addEventListener('click', load);
    head.append(refresh);
    card.append(head, el('p', 'muted', 'Changes the assistant made after you approved them. You can undo a change for 24 hours, as long as that item has not been edited since.'));
    statusEl = el('p', 'muted small'); statusEl.setAttribute('role', 'status');
    listEl = el('ul', 'ai-history-list');
    card.append(statusEl, listEl);
    settings.append(card);
    // Load whenever the Settings page becomes visible.
    new MutationObserver(() => { if (!settings.hidden) load(); }).observe(settings, { attributes: true, attributeFilter: ['hidden'] });
    // Also reload when the assistant applies or undoes a change while Settings is open.
    window.addEventListener('ai-change-log-updated', () => { if (!settings.hidden) load(); });
    if (!settings.hidden) load();
  }

  build();
})();
