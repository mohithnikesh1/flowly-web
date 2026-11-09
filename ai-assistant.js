(function () {
  'use strict';
  const { createClient } = supabase;
  const aiClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

  let panelOpen = false;
  let sending = false;
  let chatHistory = []; // kept in memory only; the last few messages are sent with each request

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function inlineFormat(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>');
  }

  // Escapes first, THEN applies formatting to the escaped text — so any
  // HTML-like content in the message can never be rendered as real markup.
  function formatAssistantText(raw) {
    const escaped = escapeHtml(raw);
    const lines = escaped.split('\n');
    let html = '';
    let inList = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('- ') || line.startsWith('* ')) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += `<li>${inlineFormat(line.slice(2))}</li>`;
      } else {
        if (inList) { html += '</ul>'; inList = false; }
        if (line !== '') html += `<p>${inlineFormat(line)}</p>`;
      }
    }
    if (inList) html += '</ul>';
    return html;
  }

  function autoResizeTextarea(el) {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px'; // CSS max-height caps the visible result at 3 lines
  }

  // ---------- calendar preview (drawing only; the layout comes from AiCore.buildPreview) ----------
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const KIND_TEXT = {
    changing: 'Will move', moved: 'New spot', ghost: 'Previous spot', paused: 'Hidden while paused',
    returning: 'Comes back', new: 'New task', skipped: 'Skipped', target: 'Target date', 'target-new': 'New target date', done: 'Marked done', plain: '',
  };
  const IMPORTANT_KINDS = new Set(['moved', 'changing', 'target-new', 'target', 'ghost', 'skipped', 'done']);
  const CHECKIN_NAMES = { clean: 'Clean day', difficult_day: 'Difficult day', relapse: 'Lapse', missed: 'Missed' };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function shortTime(time) {
    if (!time) return '';
    const [h, m] = time.split(':').map(Number);
    return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h >= 12 ? 'p' : 'a'}`;
  }

  // If a day has too many items, keep the ones involved in the change.
  function pickEvents(list, cap) {
    if (list.length <= cap) return list;
    const chosen = new Set();
    for (const e of list) if (IMPORTANT_KINDS.has(e.kind) && chosen.size < cap) chosen.add(e);
    for (const e of list) if (chosen.size < cap) chosen.add(e);
    return list.filter(e => chosen.has(e));
  }

  let monthLayout = false; // month cells are narrow, so plain items drop their time
  function showTime(e) { return !monthLayout || IMPORTANT_KINDS.has(e.kind); }

  function eventChip(e) {
    const chip = el('span', `ai-cal-event kind-${e.kind}${e.status === 'completed' ? ' state-completed' : ''}`);
    chip.textContent = `${e.time && showTime(e) ? shortTime(e.time) + ' ' : ''}${e.label}`;
    const description = [KIND_TEXT[e.kind], `${e.label}${e.time ? ' at ' + e.time : ''}`].filter(Boolean).join(': ');
    chip.title = description;
    chip.setAttribute('aria-label', description);
    return chip;
  }

  function renderCalendar(container, preview, view) {
    container.replaceChildren();
    monthLayout = preview.mode === 'month';
    const grid = el('div', `ai-cal ai-cal-${preview.mode}`);
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', `Calendar preview, ${view === 'after' ? 'after the change' : 'before the change'}`);
    WEEKDAYS.forEach(d => grid.append(el('div', 'ai-cal-weekday', d)));
    const events = view === 'after' ? preview.after : preview.before;
    const cap = preview.mode === 'month' ? 2 : 4;
    for (const row of preview.rows) {
      for (const date of row) {
        let cls = 'ai-cal-day';
        if (date === preview.today) cls += ' is-today';
        if (preview.touched.includes(date)) cls += ' touched';
        if (preview.focusMonth && date.slice(0, 7) !== preview.focusMonth) cls += ' outside';
        const cell = el('div', cls);
        cell.append(el('span', 'ai-cal-num', String(Number(date.slice(-2)))));
        const list = events[date] || [];
        const shown = pickEvents(list, cap);
        shown.forEach(e => cell.append(eventChip(e)));
        if (list.length > shown.length) cell.append(el('span', 'ai-cal-more', `+${list.length - shown.length} more`));
        grid.append(cell);
      }
    }
    container.append(grid);
  }

  function renderLegend(list, items) {
    list.replaceChildren();
    for (const item of items) {
      const li = el('li');
      li.append(el('span', `ai-legend-swatch kind-${item.kind}`), document.createTextNode(item.text));
      list.append(li);
    }
    list.hidden = items.length === 0;
  }

  // What the page already knows about the user's planner (loaded by app.js).
  function plannerSnapshot() {
    try {
      if (typeof db === 'undefined' || typeof PlannerCore === 'undefined' || !db.data || !db.timezone) return null;
      return {
        core: PlannerCore, today: PlannerCore.today(db.timezone), timezone: db.timezone,
        goals: db.data.goals || [], tasks: db.data.tasks || [], milestones: db.data.milestones || [],
        occurrences: db.data.task_occurrences || [], periods: db.data.goal_pause_periods || [],
        checkins: db.data.avoidance_checkins || [],
      };
    } catch { return null; }
  }

  // ---------- review popup ----------
  let reviewDialog = null;

  function buildReviewDialog() {
    const dialog = document.createElement('dialog');
    dialog.id = 'ai-review-dialog';
    dialog.setAttribute('aria-labelledby', 'ai-review-title');
    dialog.innerHTML = `
      <header>
        <p class="eyebrow" id="ai-review-eyebrow"></p>
        <h2 id="ai-review-title"></h2>
      </header>
      <div class="ai-review-body">
        <p id="ai-review-reason" class="muted"></p>
        <section id="ai-review-draft" class="ai-draft" hidden>
          <p id="ai-draft-goal" class="ai-draft-goal"></p>
          <p id="ai-draft-count" class="ai-draft-count muted small" aria-live="polite"></p>
          <div id="ai-draft-list"></div>
        </section>
        <div class="ai-review-toolbar">
          <div class="view-tabs" role="group" aria-label="Calendar view">
            <button type="button" data-view="before" aria-pressed="false">Before</button>
            <button type="button" data-view="after" aria-pressed="true">After</button>
          </div>
          <span id="ai-review-caption" class="muted small"></span>
        </div>
        <div id="ai-review-calendar"></div>
        <ul id="ai-legend" class="ai-legend"></ul>
        <p id="ai-review-note" class="muted small"></p>
      </div>
      <div class="ai-review-footer">
        <p class="ai-review-notice">Nothing changes until you press Apply.</p>
        <p class="muted small">If you apply it, you can undo it from the chat for 24 hours.</p>
        <div class="dialog-actions">
          <button type="button" id="ai-review-cancel" autofocus>Cancel</button>
          <button type="button" id="ai-review-archive" hidden>Archive instead</button>
          <button type="button" id="ai-review-apply" class="primary">Apply change</button>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('#ai-review-cancel').addEventListener('click', () => dialog.close('cancel'));
    dialog.querySelector('#ai-review-archive').addEventListener('click', () => dialog.close('archive'));
    dialog.querySelector('#ai-review-apply').addEventListener('click', () => dialog.close('apply'));
    return dialog;
  }

  function goalTypeText(type) { return type === 'avoidance' ? 'Avoidance goal (quitting or reducing something)' : 'Pursuit goal'; }

  // Builds the tick-box list for a draft and returns the live selection.
  function buildChecklist(box, proposal, snap, onChange) {
    const C = PlannerCore;
    const a = proposal.after;
    const selection = { milestones: new Set(a.milestones.map(m => m.ref)), tasks: new Set(a.tasks.map(t => t.ref)) };
    const goalLine = box.querySelector('#ai-draft-goal');
    if (proposal.action === 'create_goal_plan') {
      const g = a.goal;
      const bits = [goalTypeText(g.goal_type)];
      if (g.goal_type === 'avoidance' && g.start_date) bits.push(`tracking starts ${C.dateLabel(g.start_date, { year: 'numeric' })}`);
      if (g.target_date) bits.push(`target ${C.dateLabel(g.target_date, { year: 'numeric' })}`);
      goalLine.replaceChildren(el('strong', '', g.title), el('span', 'muted small', ' · ' + bits.join(' · ')));
    } else {
      goalLine.replaceChildren(el('span', 'muted small', 'Adding to: '), el('strong', '', proposal.target.goal_title));
    }

    const list = box.querySelector('#ai-draft-list');
    list.replaceChildren();
    const taskRow = (t, parentBox) => {
      const label = el('label', 'ai-draft-item');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.dataset.task = t.ref;
      cb.addEventListener('change', () => { if (cb.checked) selection.tasks.add(t.ref); else selection.tasks.delete(t.ref); onChange(); });
      const text = el('span', 'ai-draft-text');
      text.append(el('span', 'ai-draft-title', t.title), el('span', 'muted small', C ? AiCore.recurrenceText(C, t) : ''));
      label.append(cb, text);
      return label;
    };
    const group = (title, subtitle, milestone) => {
      const g = el('div', 'ai-draft-group');
      const head = el('div', 'ai-draft-head');
      if (milestone) {
        const label = el('label', 'ai-draft-item ai-draft-milestone');
        const cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
        cb.setAttribute('aria-label', `Include milestone ${title}`);
        cb.addEventListener('change', () => {
          if (cb.checked) selection.milestones.add(milestone.ref); else selection.milestones.delete(milestone.ref);
          g.querySelectorAll('input[data-task]').forEach(t => {
            t.disabled = !cb.checked; t.checked = cb.checked;
            if (cb.checked) selection.tasks.add(t.dataset.task); else selection.tasks.delete(t.dataset.task);
          });
          onChange();
        });
        const text = el('span', 'ai-draft-text');
        text.append(el('span', 'ai-draft-title', title), el('span', 'muted small', subtitle));
        label.append(cb, text);
        head.append(label);
      } else {
        head.append(el('span', 'ai-draft-title', title));
        if (subtitle) head.append(el('span', 'muted small', subtitle));
      }
      g.append(head);
      return g;
    };

    for (const m of a.milestones) {
      const g = group(m.title, m.target_date ? `Milestone · by ${C.dateLabel(m.target_date, { year: 'numeric' })}` : 'Milestone', m);
      a.tasks.filter(t => t.milestone_ref === m.ref).forEach(t => g.append(taskRow(t)));
      list.append(g);
    }
    const existing = new Map((snap?.milestones || []).map(m => [m.id, m.title]));
    for (const id of new Set(a.tasks.filter(t => t.milestone_id).map(t => t.milestone_id))) {
      const g = group(existing.get(id) || 'Existing milestone', 'Existing milestone', null);
      a.tasks.filter(t => t.milestone_id === id).forEach(t => g.append(taskRow(t)));
      list.append(g);
    }
    const loose = a.tasks.filter(t => !t.milestone_ref && !t.milestone_id);
    if (loose.length) {
      const g = group(a.milestones.length || existing.size ? 'Tasks without a milestone' : 'Tasks', '', null);
      loose.forEach(t => g.append(taskRow(t)));
      list.append(g);
    }
    if (!a.milestones.length && !a.tasks.length) list.append(el('p', 'muted small', 'This goal has no milestones or tasks yet. You can add them later.'));
    return selection;
  }

  // Tick-box list for a bulk change, grouped by goal. Returns the live selection (a Set of occurrence ids).
  function buildBulkChecklist(box, proposal, onChange) {
    const C = PlannerCore;
    const items = proposal.after.items;
    const selection = new Set(items.map(i => i.occurrence_id));
    box.querySelector('#ai-draft-goal').replaceChildren(el('span', 'muted small', 'Applies to: '), el('strong', '', proposal.target.label || 'Your tasks'));
    const list = box.querySelector('#ai-draft-list');
    list.replaceChildren();
    const goals = [...new Set(items.map(i => i.goal_id))];
    for (const goalId of goals) {
      const mine = items.filter(i => i.goal_id === goalId);
      const group = el('div', 'ai-draft-group');
      const head = el('label', 'ai-draft-item ai-draft-milestone');
      const all = el('input'); all.type = 'checkbox'; all.checked = true; all.setAttribute('aria-label', `Include all tasks from ${mine[0].goal_title}`);
      const headText = el('span', 'ai-draft-text');
      headText.append(el('span', 'ai-draft-title', mine[0].goal_title), el('span', 'muted small', `${mine.length} task${mine.length === 1 ? '' : 's'}`));
      head.append(all, headText);
      group.append(head);
      const boxes = [];
      for (const i of mine) {
        const label = el('label', 'ai-draft-item');
        const cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.dataset.task = i.occurrence_id; boxes.push(cb);
        cb.addEventListener('change', () => {
          if (cb.checked) selection.add(i.occurrence_id); else selection.delete(i.occurrence_id);
          all.checked = boxes.every(b => b.checked); all.indeterminate = !all.checked && boxes.some(b => b.checked);
          onChange();
        });
        const text = el('span', 'ai-draft-text');
        const where = i.after.status === 'skipped'
          ? `${C.dateLabel(i.before.scheduled_date)} · will be skipped`
          : `${C.dateLabel(i.before.scheduled_date)} → ${C.dateLabel(i.after.scheduled_date)}`;
        text.append(el('span', 'ai-draft-title', i.task_title), el('span', 'muted small', where));
        label.append(cb, text);
        group.append(label);
      }
      all.addEventListener('change', () => {
        boxes.forEach((b, n) => { b.checked = all.checked; if (all.checked) selection.add(mine[n].occurrence_id); else selection.delete(mine[n].occurrence_id); });
        onChange();
      });
      list.append(group);
    }
    return selection;
  }

  // Check-in suggestion: old and new result, score and streak change, and an optional note.
  function renderCheckinPanel(container, proposal, snap, selection) {
    const C = PlannerCore, b = proposal.before, a = proposal.after;
    const box = el('div', 'ai-checkin');
    box.append(el('p', 'ai-checkin-goal', `${proposal.target.goal_title} · ${C.dateLabel(proposal.target.checkin_date, { weekday: 'long', year: 'numeric' })}`));
    const change = el('p', 'ai-checkin-change');
    change.append(el('span', 'ai-checkin-old', b.status ? CHECKIN_NAMES[b.status] : 'Not logged'), document.createTextNode(' → '), el('strong', `ai-checkin-new result-${a.status}`, CHECKIN_NAMES[a.status]));
    box.append(change);
    const impact = AiCore.checkinImpact(proposal, snap);
    if (impact) box.append(el('p', 'muted small', `Consistency ${impact.before.score} → ${impact.after.score} · Streak ${impact.before.current} → ${impact.after.current} ${impact.after.current === 1 ? 'day' : 'days'}`));
    if (a.status === 'relapse') box.append(el('p', 'muted small', 'A lapse doesn’t erase your progress. Your history stays, and every day after this counts.'));
    if (a.note) {
      const label = el('label', 'ai-draft-item ai-checkin-note');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
      cb.addEventListener('change', () => { selection.includeNote = cb.checked; });
      const copy = el('span', 'ai-draft-text');
      copy.append(el('span', 'ai-draft-title', `Save this note: “${a.note}”`));
      if (b.note && b.note !== a.note) copy.append(el('span', 'muted small', `If unticked, your current note stays: “${b.note}”`));
      label.append(cb, copy);
      box.append(label);
    } else if (b.note) box.append(el('p', 'muted small', `Your current note stays: “${b.note}”`));
    container.replaceChildren(box);
  }

  // Deletion: exactly what will be removed, counted from the full planner data, and a tick box that enables Delete.
  function renderDeletePanel(container, proposal, snap, applyButton) {
    const kind = proposal.target.kind;
    const data = snap ? { goals: snap.goals, milestones: snap.milestones, tasks: snap.tasks, task_occurrences: snap.occurrences, avoidance_checkins: snap.checkins, goal_pause_periods: snap.periods } : null;
    const scope = data ? AiApply.deletionScope(kind, proposal.target.id, data) : null;
    const box = el('div', 'ai-delete');
    const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
    box.append(el('p', 'ai-delete-title', kind === 'goal' ? `Goal: ${proposal.target.title}` : `${kind === 'task' ? 'Task' : 'Milestone'}: ${proposal.target.title} · in “${proposal.target.goal_title}”`));
    if (scope?.item) {
      const c = scope.counts, parts = [];
      if (kind === 'goal') parts.push(n(c.milestones, 'milestone'), n(c.tasks, 'task'));
      if (kind !== 'milestone') parts.push(`${n(c.days, 'scheduled day')} (${c.doneDays} completed)`);
      if (kind === 'goal' && c.checkins) parts.push(n(c.checkins, 'check-in'));
      box.append(el('p', '', kind === 'milestone'
        ? `Removes this milestone. ${c.linkedTasks ? `Its ${n(c.linkedTasks, 'task')} ${c.linkedTasks === 1 ? 'stays' : 'stay'} on the goal without a milestone.` : 'No tasks are linked to it.'}`
        : `Removes ${parts.join(', ')}.`));
    } else box.append(el('p', 'muted small', 'The details of this item aren’t loaded here. Please check it in the planner before deleting.'));
    if (kind === 'goal') box.append(el('p', 'muted small', 'Archiving keeps all of its history and hides it from your plans. You can reactivate it later.'));
    const label = el('label', 'ai-draft-item ai-delete-ack');
    const cb = el('input'); cb.type = 'checkbox';
    cb.addEventListener('change', () => { applyButton.disabled = !cb.checked; });
    const copy = el('span', 'ai-draft-text'); copy.append(el('span', 'ai-draft-title', 'I understand this removes its history.'));
    label.append(cb, copy); box.append(label);
    container.replaceChildren(box);
  }

  // Shows one proposal and resolves to { decision: 'apply' | 'cancel', selection } (Escape counts as cancel).
  function showReview(proposal, index, total) {
    if (!reviewDialog) reviewDialog = buildReviewDialog();
    const dialog = reviewDialog;
    const $ = (selector) => dialog.querySelector(selector);

    $('#ai-review-eyebrow').textContent = total > 1 ? `SUGGESTED CHANGE · ${index + 1} OF ${total}` : 'SUGGESTED CHANGE';
    $('#ai-review-title').textContent = proposal.summary;
    $('#ai-review-reason').textContent = proposal.reason ? `Why: ${proposal.reason}` : '';
    $('#ai-review-reason').hidden = !proposal.reason;
    const bulk = AiCore.isBulk(proposal);
    const checkin = proposal.action === 'log_checkin';
    const deleting = AiCore.isDelete(proposal);
    $('#ai-review-apply').textContent = AiCore.isDraft(proposal) ? 'Create selected items' : bulk ? `Apply to ${proposal.after.items.length} tasks` : checkin ? 'Save check-in' : deleting ? 'Delete' : 'Apply change';
    $('#ai-review-apply').disabled = deleting;
    $('#ai-review-apply').className = deleting ? 'primary destructive' : 'primary';
    $('#ai-review-archive').hidden = !(deleting && proposal.target.kind === 'goal');
    dialog.querySelector('.ai-review-notice').textContent = AiCore.isDraft(proposal) ? 'Nothing is created until you press “Create selected items”.' : bulk ? 'Nothing changes until you press the Apply button.' : checkin ? 'Nothing is saved until you press “Save check-in”.' : deleting ? 'Nothing is deleted until you tick the box and press Delete.' : 'Nothing changes until you press Apply.';

    const snap = plannerSnapshot();
    const calendar = $('#ai-review-calendar');
    const toolbar = dialog.querySelector('.ai-review-toolbar');
    const legend = $('#ai-legend');
    const note = $('#ai-review-note');
    const draftBox = $('#ai-review-draft');
    const isDraft = AiCore.isDraft(proposal);
    let selection = null;
    let view = 'after';

    const draw = () => {
      const preview = AiCore.buildPreview(proposal, snap, selection || undefined);
      if (preview) {
        toolbar.hidden = false;
        $('#ai-review-caption').textContent = preview.caption;
        note.textContent = preview.note;
        note.hidden = !preview.note;
        dialog.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
        renderCalendar(calendar, preview, view);
        renderLegend(legend, preview.legend[view]);
      } else {
        toolbar.hidden = true;
        calendar.replaceChildren(el('p', 'muted', 'A calendar preview isn’t available for this change. Please read the description above before applying.'));
        legend.hidden = true;
        note.hidden = true;
      }
    };
    dialog.querySelectorAll('[data-view]').forEach(b => { b.onclick = () => { view = b.dataset.view; draw(); }; });

    draftBox.classList.remove('ai-draft-scroll');
    if (deleting) {
      draftBox.hidden = true; toolbar.hidden = true; legend.hidden = true; note.hidden = true;
      renderDeletePanel(calendar, proposal, snap, $('#ai-review-apply'));
    } else if (checkin) {
      draftBox.hidden = true; toolbar.hidden = true; legend.hidden = true; note.hidden = true;
      selection = { includeNote: true };
      renderCheckinPanel(calendar, proposal, snap, selection);
    } else if (isDraft) {
      draftBox.hidden = false;
      const refresh = () => {
        const chosen = AiCore.chosenItems(proposal, selection);
        const count = chosen.milestones.length + chosen.tasks.length;
        const all = proposal.after.milestones.length + proposal.after.tasks.length;
        $('#ai-draft-count').textContent = all ? `${count} of ${all} items selected` : '';
        $('#ai-review-apply').disabled = proposal.action === 'add_to_goal' && count === 0;
        draw();
      };
      selection = buildChecklist(draftBox, proposal, snap, refresh);
      refresh();
    } else if (bulk) {
      draftBox.hidden = false;
      draftBox.classList.add('ai-draft-scroll');
      const refresh = () => {
        const n = selection.size, all = proposal.after.items.length;
        $('#ai-draft-count').textContent = `${n} of ${all} tasks selected`;
        $('#ai-review-apply').disabled = n === 0;
        $('#ai-review-apply').textContent = n === all ? `Apply to ${all} tasks` : `Apply to ${n} task${n === 1 ? '' : 's'}`;
        draw();
      };
      selection = buildBulkChecklist(draftBox, proposal, refresh);
      refresh();
    } else {
      draftBox.hidden = true;
      draw();
    }

    return new Promise(resolve => {
      const onClose = () => {
        dialog.removeEventListener('close', onClose);
        resolve({ decision: ['apply', 'archive'].includes(dialog.returnValue) ? dialog.returnValue : 'cancel', selection });
      };
      dialog.returnValue = '';
      dialog.addEventListener('close', onClose);
      dialog.showModal();
      $('#ai-review-cancel').focus(); // the safe choice is focused first
    });
  }

  // Moves the calendar to a date so the person can see the result straight away.
  function jumpToDate(date) {
    ui.date = date; ui.selected = date;
    if (!['today', 'calendar'].includes(ui.page)) { ui.page = 'calendar'; ui.view = 'week'; }
  }

  let applier = null;
  const getApplier = () => applier || (applier = AiApply.create({ db, core: PlannerCore }));

  async function applyProposal(proposal, selection) {
    const draft = AiCore.isDraft(proposal);
    let result = null, failure = null;
    const ok = await change(
      async () => { try { result = await getApplier().apply(proposal, selection); } catch (e) { failure = e; throw e; } },
      draft ? 'Items created.' : 'Change applied.',
      async () => {
        if (proposal.action === 'move_occurrence') jumpToDate(proposal.after.scheduled_date);
        else if (result?.firstDate) jumpToDate(result.firstDate);
      }
    );
    if (!ok) {
      addPlainMessage('assistant', `I couldn’t ${draft ? 'create' : 'apply'} “${proposal.summary}”. ${failure ? failure.message : 'The planner was busy. Nothing was changed.'}`);
      return;
    }
    addAppliedMessage(proposal, result.entry, result.warning, result.summary || proposal.summary);
    window.dispatchEvent(new Event('ai-change-log-updated'));
  }

  // "Archive instead" on a goal deletion: the planner's own archive, which keeps the history. Not an AI change, so not logged.
  async function archiveInstead(proposal) {
    let failure = null;
    const ok = await change(async () => { try { await db.transition(proposal.target.id, 'abandoned'); } catch (e) { failure = e; throw e; } }, 'Goal archived.');
    addPlainMessage('assistant', ok ? `Archived “${proposal.target.title}” instead. Its history is kept, and you can reactivate it from Goals.` : `I couldn’t archive “${proposal.target.title}”. ${failure ? failure.message : 'Nothing was changed.'}`);
  }

  function addAppliedMessage(proposal, entry, warning, summary) {
    const draft = AiCore.isDraft(proposal);
    const deleted = AiCore.isDelete(proposal);
    const bubble = addPlainMessage('assistant', `${draft ? 'Created' : deleted ? 'Deleted' : 'Applied'}: ${summary}`);
    bubble.classList.add('ai-bubble-applied');
    if (warning) bubble.append(el('p', 'muted small', warning));
    if (!entry) return;
    const note = el('p', 'muted small', 'You can undo this for 24 hours.');
    const undoButton = el('button', 'ai-undo-button', 'Undo');
    undoButton.type = 'button';
    undoButton.addEventListener('click', async () => {
      undoButton.disabled = true;
      let failure = null;
      const ok = await change(
        async () => { try { await getApplier().undo(entry); } catch (e) { failure = e; throw e; } },
        'Change undone.',
        async () => { if (proposal.action === 'move_occurrence') jumpToDate(proposal.before.scheduled_date); }
      );
      if (ok) { note.textContent = draft ? 'Undone. The items the AI created have been removed.' : deleted ? 'Undone. Everything that was deleted is back.' : 'Undone. Your calendar is back to how it was.'; undoButton.remove(); window.dispatchEvent(new Event('ai-change-log-updated')); }
      else { note.textContent = failure ? failure.message : 'Undo could not run right now. Please try again.'; if (failure) undoButton.remove(); else undoButton.disabled = false; }
    });
    bubble.append(note, undoButton);
    document.getElementById('ai-messages').scrollTop = document.getElementById('ai-messages').scrollHeight;
  }

  async function reviewProposals(proposals) {
    for (let i = 0; i < proposals.length; i++) {
      const { decision, selection } = await showReview(proposals[i], i, proposals.length);
      if (decision === 'apply') await applyProposal(proposals[i], selection);
      else if (decision === 'archive') await archiveInstead(proposals[i]);
      else addPlainMessage('assistant', `Cancelled: ${proposals[i].summary}. Nothing was ${AiCore.isDraft(proposals[i]) ? 'created' : 'changed'}.`);
    }
    document.getElementById('ai-input')?.focus();
  }

  // ---------- chat panel ----------
  function buildUI() {
    const button = document.createElement('button');
    button.id = 'ai-toggle-button';
    button.type = 'button';
    button.setAttribute('aria-label', 'Open assistant');
    button.setAttribute('aria-expanded', 'false');
    button.textContent = '✦';
    document.body.appendChild(button);

    const panel = document.createElement('div');
    panel.id = 'ai-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Planning assistant');
    panel.hidden = true;
    panel.innerHTML = `
      <div class="ai-panel-header">
        <h2>Assistant</h2>
        <button type="button" id="ai-close-button" class="icon-button" aria-label="Close assistant">✕</button>
      </div>
      <div id="ai-messages" role="log" aria-live="polite"></div>
      <form id="ai-form">
        <textarea id="ai-input" rows="1" placeholder="Ask about your goals…"></textarea>
        <button type="submit" id="ai-send-button">Send</button>
      </form>
      <p id="ai-status" class="muted small"></p>
    `;
    document.body.appendChild(panel);

    const form = panel.querySelector('#ai-form');
    const input = panel.querySelector('#ai-input');

    button.addEventListener('click', togglePanel);
    panel.querySelector('#ai-close-button').addEventListener('click', togglePanel);
    form.addEventListener('submit', handleSubmit);

    input.addEventListener('input', () => autoResizeTextarea(input));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        form.requestSubmit();
      }
      // Shift+Enter falls through to the textarea's normal newline behavior.
    });
  }

  function togglePanel() {
    panelOpen = !panelOpen;
    document.getElementById('ai-panel').hidden = !panelOpen;
    document.getElementById('ai-toggle-button').setAttribute('aria-expanded', String(panelOpen));
    if (panelOpen) document.getElementById('ai-input').focus();
  }

  function addPlainMessage(role, text) {
    const messagesEl = document.getElementById('ai-messages');
    const bubble = document.createElement('div');
    bubble.className = `ai-bubble ai-bubble-${role}`;
    bubble.textContent = text;
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  function createAssistantBubble() {
    const messagesEl = document.getElementById('ai-messages');
    const bubble = document.createElement('div');
    bubble.className = 'ai-bubble ai-bubble-assistant';
    messagesEl.appendChild(bubble);
    return bubble;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (sending) return;

    const input = document.getElementById('ai-input');
    const message = input.value.trim();
    if (!message) return;

    const statusEl = document.getElementById('ai-status');
    const sendButton = document.getElementById('ai-send-button');
    const messagesEl = document.getElementById('ai-messages');

    addPlainMessage('user', message);
    input.value = '';
    autoResizeTextarea(input);
    sending = true;
    sendButton.disabled = true;
    statusEl.textContent = 'Thinking…';

    const { data: { session } } = await aiClient.auth.getSession();
    if (!session) {
      addPlainMessage('assistant', 'Please log in again.');
      sending = false;
      sendButton.disabled = false;
      statusEl.textContent = '';
      return;
    }

    let proposals = [];
    try {
      const response = await fetch(`${SUPABASE_URL}/functions/v1/ai-chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
          apikey: SUPABASE_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({ message, history: AiCore.trimHistory(chatHistory), supports_proposals: true }),
      });

      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        const data = await response.json();
        addPlainMessage('assistant', data?.error || data?.reply || "I'm not sure how to respond to that.");
      } else if (response.ok && response.body) {
        statusEl.textContent = '';
        const bubble = createAssistantBubble();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let fullText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fullText += decoder.decode(value, { stream: true });
          // Only the text part is shown while streaming; the proposals arrive at the very end.
          bubble.innerHTML = formatAssistantText(AiCore.visibleText(fullText));
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }

        const reply = AiCore.parseReply(fullText);
        proposals = reply.proposals;
        if (!reply.text) {
          bubble.textContent = proposals.length
            ? 'I’ve suggested a change. Please review it.'
            : "I'm not sure how to respond to that.";
        }
        chatHistory.push({ role: 'user', content: message });
        chatHistory.push({ role: 'assistant', content: AiCore.historyEntry(reply.text, proposals) || '(no reply)' });
        chatHistory = AiCore.trimHistory(chatHistory);
      } else {
        addPlainMessage('assistant', "I couldn't reach the assistant just now. Please try again in a moment.");
      }
    } catch (err) {
      console.error('ai-chat fetch error:', err);
      addPlainMessage('assistant', "I couldn't reach the assistant just now. Please try again in a moment.");
    } finally {
      sending = false;
      sendButton.disabled = false;
      statusEl.textContent = '';
    }

    // The popup opens by itself, so a change is never made without the user seeing it first.
    if (proposals.length) await reviewProposals(proposals);
  }

  buildUI();
})();
