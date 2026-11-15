/* Assistant changes. Settings shows the latest few with "Show All"; the full list is its own page
   (#history-view, address #assistant-changes). Lists what the assistant changed and offers Undo for changes still inside
   their 24-hour window. Uses the signed-in user's own session. */
(function () {
  'use strict';
  const PREVIEW = 5, LIMIT = 100;
  let previewList, previewStatus, moreBtn, page, fullList, fullStatus, capEl, loading = false, applier = null, entries = [];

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

  function render() {
    const empty = 'No assistant changes yet. Changes Orion makes will be listed here.';
    if (previewList) {
      previewList.replaceChildren(...entries.slice(0, PREVIEW).map(row));
      moreBtn.hidden = entries.length <= PREVIEW;
      moreBtn.textContent = `Show All (${entries.length >= LIMIT ? LIMIT + '+' : entries.length})`;
      previewStatus.textContent = entries.length ? '' : empty;
    }
    if (fullList) {
      fullList.replaceChildren(...entries.map(row));
      fullStatus.textContent = entries.length ? '' : empty;
      capEl.hidden = entries.length < LIMIT;
    }
  }

  async function load() {
    if (loading || typeof db === 'undefined' || !db.user) return;
    loading = true;
    if (previewStatus && !entries.length) previewStatus.textContent = 'Loading…';
    if (fullStatus && !entries.length) fullStatus.textContent = 'Loading…';
    // Saved copies of deleted items are only needed for Undo. Once the window ends, keep just the one-line summary.
    // Best effort: a failure here never blocks the list.
    try { await db.client.from('ai_change_log').update({ before_state: { cleared: true } }).eq('user_id', db.user.id).in('action', AiApply.DELETE_ACTIONS).lt('undo_expires_at', new Date().toISOString()); } catch { /* ignore */ }
    try {
      const { data, error } = await db.client.from('ai_change_log').select('*').eq('user_id', db.user.id).order('created_at', { ascending: false }).limit(LIMIT);
      if (error) throw new Error(AiApply.SETUP_MESSAGE);
      entries = data || [];
      render();
    } catch (e) {
      entries = []; render();
      if (previewStatus) previewStatus.textContent = e.message;
      if (fullStatus) fullStatus.textContent = e.message;
    } finally { loading = false; }
  }

  function build() {
    const settings = document.getElementById('settings-view');
    if (!settings) return;
    // Settings section: the latest few, then Show All (opens the Assistant Changes page).
    const card = el('div', 'settings-card ai-history-card');
    const head = el('div', 'section-header');
    head.append(el('h2', 'group-title', 'Recent Assistant Changes'));
    const refresh = el('button', 'text-button', 'Refresh'); refresh.type = 'button'; refresh.addEventListener('click', load);
    head.append(refresh);
    const body = el('div', 'group-body');
    card.append(head, body);
    previewStatus = el('p', 'muted small'); previewStatus.setAttribute('role', 'status');
    previewList = el('ul', 'ai-history-list');
    moreBtn = el('button', 'plain show-all-button', 'Show All'); moreBtn.type = 'button'; moreBtn.hidden = true;
    moreBtn.addEventListener('click', () => { if (typeof setPage === 'function') setPage('history'); });
    body.append(el('p', 'muted', 'Changes made by the assistant, including ones applied by voice. Eligible changes can be undone for 24 hours, as long as the item hasn’t been edited since.'), previewStatus, previewList, moreBtn);
    (settings.querySelector('.settings-detail') || settings).append(card);

    // The full list: its own page.
    page = document.getElementById('history-view');
    const holder = document.getElementById('history-full');
    if (page && holder) {
      const box = el('div', 'list-group history-full-list');
      fullStatus = el('p', 'muted small history-status'); fullStatus.setAttribute('role', 'status');
      fullList = el('ul', 'ai-history-list');
      capEl = el('p', 'muted small history-cap', `Showing the latest ${LIMIT} changes.`); capEl.hidden = true;
      box.append(fullStatus, fullList);
      holder.append(el('p', 'muted history-intro', 'Everything the assistant changed for you, newest first. Eligible changes can be undone for 24 hours.'), box, capEl);
      new MutationObserver(() => { if (!page.hidden) load(); }).observe(page, { attributes: true, attributeFilter: ['hidden'] });
    }

    // Load whenever Settings becomes visible, and when the assistant applies or undoes a change.
    new MutationObserver(() => { if (!settings.hidden) load(); }).observe(settings, { attributes: true, attributeFilter: ['hidden'] });
    window.addEventListener('ai-change-log-updated', () => { if (!settings.hidden || (page && !page.hidden)) load(); });
    if (!settings.hidden) load();
  }

  build();
})();
