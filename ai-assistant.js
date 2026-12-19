(function () {
  'use strict';
  // app.js owns the session, including guest upgrades and token refresh.
  const aiClient = client;

  let panelOpen = false;
  let sending = false;
  let chatHistory = []; // kept in memory only; the last few messages are sent with each request
  let nextVoice = null; // set by AiAssistant.send for spoken questions (Orion): { isActive }
  let aborter = null; // lets Orion stop a reply when the user starts talking
  // Spoken requests whose small changes may still be applying. AiAssistant.cancel() (End, Stop talking, talking over Orion)
  // cancels all of them, so nothing more applies without a popup, even after the reply has finished streaming.
  const voiceTurns = new Set();
  // The changes Orion made in the latest spoken request ({ proposal, entry, at, changes: [{ proposal, entry }] }); a spoken
  // request makes up to three. Spoken "undo" and "that's wrong, do X instead" reverse all of them, never an older or typed change.
  let lastVoiceChange = null;
  const MAX_VOICE_CHANGES = 3;
  // Bulk changes bigger than this are shown for review even by voice.
  const VOICE_BULK_LIMIT = 10;
  const VOICE_UNDO_WINDOW_MS = 15 * 60 * 1000;

  // By voice, every change except deleting applies straight away (logged, with Undo), unless the server had to guess the day.
  // Deletions and guessed days open the review popup. "undo_last" isn't a change: it is handled on its own.
  // p.review: the server asked for a look first (a schedule change it couldn't check against the user's words).
  const autoApplies = (p) => !AiCore.isDelete(p) && !p?.inferred_day && !p?.review && p?.action !== 'undo_last' && !(AiCore.isBulk(p) && (p.after?.items?.length || 0) > VOICE_BULK_LIMIT);
  // The spoken changes that apply straight away: the same rule reviewProposals uses, so what Orion says matches what happens.
  const voiceAutoSet = (ps) => ps.filter(autoApplies).slice(0, MAX_VOICE_CHANGES);
  // Changes and undos run one at a time, in order, so an undo always waits for a change that is still being saved.
  let opChain = Promise.resolve();
  const exclusive = (fn) => { const run = opChain.then(fn, fn); opChain = run.catch(() => {}); return run; };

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
  const CHECKIN_NAMES = { clean: 'Clean day', difficult_day: 'Hard day', relapse: 'Slipped', missed: 'Missed' };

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
        <ul id="ai-review-changes" class="ai-review-changes" hidden></ul>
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
          <button type="button" id="ai-review-archive" hidden>Archive Instead</button>
          <button type="button" id="ai-review-apply-all" hidden>Apply All</button>
          <button type="button" id="ai-review-apply" class="primary">Apply Change</button>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('#ai-review-cancel').addEventListener('click', () => dialog.close('cancel'));
    dialog.querySelector('#ai-review-archive').addEventListener('click', () => dialog.close('archive'));
    dialog.querySelector('#ai-review-apply-all').addEventListener('click', () => dialog.close('apply_all'));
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
        const where = bulkWhere(i, (d) => C.dateLabel(d));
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

  // What happens to one day of a bulk change, e.g. "Tue 17 → Thu 19" or "Tue 17 · will be skipped".
  function bulkWhere(i, label) {
    const same = i.after.scheduled_date === i.before.scheduled_date;
    const timeMoved = (i.after.scheduled_time || null) !== (i.before.scheduled_time || null);
    if (same && i.after.status === 'skipped') return `${label(i.before.scheduled_date)} · will be skipped`;
    if (same && i.after.status === 'completed') return `${label(i.before.scheduled_date)} · will be marked done`;
    if (same && !timeMoved && ['completed', 'skipped'].includes(i.before.status)) return `${label(i.before.scheduled_date)} · back to not done`;
    const at = timeMoved && i.after.scheduled_time ? ` at ${shortTime(i.after.scheduled_time)}` : '';
    return `${label(i.before.scheduled_date)} → ${label(i.after.scheduled_date)}${at}${i.after.status === 'completed' ? ', done' : i.after.status === 'skipped' ? ', skipped' : ''}`;
  }

  // One line per moved or skipped day, e.g. "Read chapter 4: Tue 17 → Thu 19".
  function changeLines(p) {
    const day = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
    if (p.action === 'move_occurrence') {
      const time = (t) => (t ? shortTime(t) : 'any time');
      const { before, after } = p, timeMoved = (before.scheduled_time || '').slice(0, 5) !== (after.scheduled_time || '').slice(0, 5);
      // A new time on the same day: show the times, not the same date twice.
      if (before.scheduled_date === after.scheduled_date) return [`${p.target.task_title}: ${day(before.scheduled_date)}, ${time(before.scheduled_time)} → ${time(after.scheduled_time)}`];
      return [`${p.target.task_title}: ${day(before.scheduled_date)} → ${day(after.scheduled_date)}${timeMoved && after.scheduled_time ? ` at ${shortTime(after.scheduled_time)}` : ''}`];
    }
    if (AiCore.isBulk(p)) return (p.after.items || []).map((i) => `${i.task_title}: ${bulkWhere(i, day)}`);
    return [];
  }
  // Shows one proposal and resolves to { decision: 'apply' | 'cancel', selection } (Escape counts as cancel).
  function showReview(proposal, index, total) {
    if (!reviewDialog) reviewDialog = buildReviewDialog();
    const dialog = reviewDialog;
    const $ = (selector) => dialog.querySelector(selector);

    $('#ai-review-eyebrow').textContent = total > 1 ? `Suggested change ${index + 1} of ${total}` : 'Suggested change';
    $('#ai-review-title').textContent = proposal.summary;
    $('#ai-review-reason').textContent = proposal.reason ? `Why: ${proposal.reason}` : '';
    $('#ai-review-reason').hidden = !proposal.reason;
    const lines = changeLines(proposal), list = $('#ai-review-changes');
    list.replaceChildren(...lines.slice(0, 8).map((text) => el('li', '', text)));
    if (lines.length > 8) list.append(el('li', 'muted', `and ${lines.length - 8} more`));
    list.hidden = !lines.length;
    const bulk = AiCore.isBulk(proposal);
    const checkin = proposal.action === 'log_checkin';
    const deleting = AiCore.isDelete(proposal);
    $('#ai-review-apply').textContent = AiCore.isDraft(proposal) ? 'Create Selected' : bulk ? `Apply to ${proposal.after.items.length} Tasks` : checkin ? 'Save Check-In' : deleting ? 'Delete' : 'Apply Change';
    $('#ai-review-apply').disabled = deleting;
    $('#ai-review-apply').className = deleting ? 'primary destructive' : 'primary';
    $('#ai-review-archive').hidden = !(deleting && proposal.target.kind === 'goal');
    // Several suggestions: approve this one and every later one at once (deletions still ask on their own).
    $('#ai-review-apply-all').hidden = deleting || total < 2 || index >= total - 1;
    $('#ai-review-apply-all').textContent = `Apply All ${total - index}`;
    dialog.querySelector('.ai-review-notice').textContent = AiCore.isDraft(proposal) ? 'Nothing is created until you press Create Selected.' : bulk ? 'Nothing changes until you press the Apply button.' : checkin ? 'Nothing is saved until you press “Save check-in”.' : deleting ? 'Nothing is deleted until you tick the box and press Delete.' : 'Nothing changes until you press Apply.';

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
        $('#ai-review-apply').textContent = n === all ? `Apply to ${all} Tasks` : `Apply to ${n} Task${n === 1 ? '' : 's'}`;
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
        resolve({ decision: ['apply', 'archive', 'apply_all'].includes(dialog.returnValue) ? dialog.returnValue : 'cancel', selection });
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

  // opts.guard (voice mode only): checked by the applier right before writing. Returns { ok, committed, entry, reason, cancelled }.
  // committed means the change was saved, even if refreshing the page afterwards failed.
  async function applyProposal(proposal, selection, opts) {
    const draft = AiCore.isDraft(proposal);
    let result = null, failure = null;
    // Tasks Orion adds or moves are shown arriving (a dot travels from Orion to the day), instead of a "Saving…" toast.
    let fx = null;
    try { fx = window.PlannerFx ? window.PlannerFx.prepare(proposal) : null; } catch { fx = null; }
    const ok = await change(
      async () => { try { result = await getApplier().apply(proposal, selection, opts || {}); } catch (e) { failure = e; throw e; } },
      draft ? 'Items created.' : 'Change applied.',
      async () => {
        const date = proposal.action === 'move_occurrence' ? proposal.after.scheduled_date : result?.firstDate;
        // A day that is already on screen is not jumped to: the dot flies to it.
        let onScreen = false;
        try { onScreen = Boolean(fx && date && fx.visible(date)); } catch { onScreen = false; }
        if (date && !onScreen) jumpToDate(date);
      },
      fx ? { quiet: true, afterRender: () => fx.play(result) } : null
    );
    if (failure?.cancelled) return { ok: false, committed: false, cancelled: true, reason: failure.message };
    if (!ok && !result) {
      const reason = failure ? failure.message : 'The planner was busy. Nothing was changed.';
      addPlainMessage('assistant', `I couldn’t ${draft ? 'create' : 'apply'} “${proposal.summary}”. ${reason}`);
      return { ok: false, committed: false, reason };
    }
    // Saved (if only the refresh afterwards failed, the status line already says to click Refresh).
    addAppliedMessage(proposal, result.entry, result.warning, result.summary || proposal.summary);
    window.dispatchEvent(new Event('ai-change-log-updated'));
    return { ok: true, committed: true, entry: result.entry || null, reason: result.entry ? '' : (result.warning || '') };
  }

  // Reverses one applied change. Returns { ok, reason }.
  async function undoEntry(proposal, entry, opts) {
    let failure = null;
    const ok = await change(
      async () => { try { await getApplier().undo(entry, opts); } catch (e) { failure = e; throw e; } },
      'Change undone.',
      async () => { if (proposal.action === 'move_occurrence') jumpToDate(proposal.before.scheduled_date); }
    );
    if (ok) window.dispatchEvent(new Event('ai-change-log-updated'));
    // cancelled: voice mode was stopped before anything was undone (the change stays and can still be undone later).
    return { ok, reason: failure ? failure.message : ok ? '' : 'Undo could not run right now. Please try again.', final: Boolean(failure) && !failure.cancelled, cancelled: Boolean(failure?.cancelled) };
  }

  // Undoes the change Orion made in the latest spoken request. Checks the change log first, so a change already undone (from
  // Settings or the chat's Undo button) or past its window is never undone twice. guard: stop if voice mode was stopped.
  // Returns { ok, summary, reason, cancelled }; reason 'nothing' when there is no spoken change to undo.
  // The spoken request's changes, newest last; proposal/entry point at the newest one.
  function voiceChangeOf(changes) { const last = changes[changes.length - 1]; return { proposal: last.proposal, entry: last.entry, at: Date.now(), changes }; }
  function forgetVoiceChange(entry) {
    if (!lastVoiceChange) return;
    const rest = (lastVoiceChange.changes || []).filter(c => c.entry !== entry);
    lastVoiceChange = rest.length ? { ...voiceChangeOf(rest), at: lastVoiceChange.at } : null;
  }

  function undoVoiceChange(guard) {
    return exclusive(async () => {
      const target = lastVoiceChange;
      if (!target) return { ok: false, reason: 'nothing' };
      if (Date.now() - target.at > VOICE_UNDO_WINDOW_MS) { lastVoiceChange = null; return { ok: false, reason: 'nothing' }; }
      const all = (target.changes || [{ proposal: target.proposal, entry: target.entry }]).slice().reverse(); // newest first
      const summary = all.map(c => c.proposal.summary).reverse().join('; ');
      const { data: rows, error } = await aiClient.from('ai_change_log').select('id, undone_at, undo_expires_at').in('id', all.map(c => c.entry.id));
      if (error) return { ok: false, summary, reason: "I couldn't check the change history just now. Please try again." };
      const live = all.filter(c => { const row = (rows || []).find(r => r.id === c.entry.id); return row && !row.undone_at && !(row.undo_expires_at && Date.parse(row.undo_expires_at) < Date.now()); });
      if (!live.length) { lastVoiceChange = null; return { ok: false, summary, reason: 'That change was already undone, or is too old to undo.' }; }
      if (guard && !guard()) return { ok: false, cancelled: true, reason: 'Voice mode was stopped, so nothing was undone.' };
      let ok = true, reason = '';
      for (const c of live) {
        const r = await undoEntry(c.proposal, c.entry, { guard });
        if (r.cancelled) return { ok: false, cancelled: true, reason: r.reason };
        if (r.ok) { c.entry.markUndone?.(); addPlainMessage('assistant', `Undone by voice: ${c.proposal.summary}`); forgetVoiceChange(c.entry); }
        else {
          ok = false; reason = r.reason;
          if (r.final) { addPlainMessage('assistant', `I couldn't fully undo "${c.proposal.summary}". ${r.reason} Please check Settings, Change history.`); forgetVoiceChange(c.entry); }
          break;
        }
      }
      return { ok, summary, reason };
    });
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
    const bubble = addPlainMessage('assistant', '');
    bubble.classList.add('ai-bubble-applied');
    const label = draft ? 'Created' : deleted ? 'Deleted' : 'Applied';
    bubble.append(el('strong', 'ai-result-label', label), el('span', 'ai-result-text', summary));
    if (warning) bubble.append(el('p', 'muted small', warning));
    if (!entry) return;
    const note = el('p', 'muted small', 'Undo within 24 hours');
    const undoButton = el('button', 'ai-undo-button', 'Undo');
    undoButton.type = 'button';
    const undone = () => { note.textContent = draft ? 'Undone. The items the AI created have been removed.' : deleted ? 'Undone. Everything that was deleted is back.' : 'Undone. Your calendar is back to how it was.'; undoButton.remove(); };
    undoButton.addEventListener('click', async () => {
      undoButton.disabled = true;
      const r = await undoEntry(proposal, entry);
      if (lastVoiceChange && (r.ok || r.final)) forgetVoiceChange(entry);
      if (r.ok) undone();
      else { note.textContent = r.reason; if (r.final) undoButton.remove(); else undoButton.disabled = false; }
    });
    entry.markUndone = undone;
    const actions = el('div', 'ai-result-actions');
    actions.append(note, undoButton);
    bubble.append(actions);
    followConversation();
  }

  // Returns the set of proposals that were applied straight away by voice (saved, without the popup).
  // Returns { applied: proposals applied straight away by voice, results: what happened to each one shown in the popup }.
  async function reviewProposals(proposals, turn, message) {
    const applied = new Set();
    const results = [];
    // "Where is my ... task?": nothing to review or change. The task is looked up on this page and shown.
    // "Take me to ...": the same, for pages, settings and goals.
    const SHOWS = ['find_task', 'show_page', 'press_button'];
    const finds = proposals.filter(p => SHOWS.includes(p.action));
    proposals = proposals.filter(p => !SHOWS.includes(p.action));
    for (const p of finds.slice(0, 1)) {
      let found = null;
      try { found = !window.OrionPoint ? null : p.action === 'press_button' ? (turn && !(!turn.cancelled && turn.isActive()) ? { text: 'Not pressed: the voice session ended.' } : await window.OrionPoint.press(p.after)) : p.action === 'show_page' ? await window.OrionPoint.go(p.after) : await window.OrionPoint.find(p.after?.query); } catch { found = null; }
      const said = found ? found.text.replace(/^(Shown on screen|Found|Not found|Not shown|Not pressed|Not pressed, but shown): /, '') : 'I couldn’t do that just now.';
      const line = said.charAt(0).toUpperCase() + said.slice(1);
      addPlainMessage('assistant', line);
      if (turn) emit('orion-found', { spoken: line });
    }
    // Spoken requests: changes apply now (except deletions and guessed days), and Orion says so (or what went wrong). If the
    // voice turn was cancelled (End, Stop talking, talking over Orion), the rest open the review popup like typed requests.
    if (turn) {
      const guard = () => !turn.cancelled && turn.isActive();
      // "That's wrong / do it differently": undo the latest spoken change first. The corrected version is then asked for again
      // by Orion (as a new request), so it is planned against the planner as it is after the undo.
      if (proposals[0]?.action === 'undo_last') {
        const r = await undoVoiceChange(guard);
        const redoText = r.ok && proposals[0].after.redo && guard() ? message : '';
        emit('ai-undo-done', { ok: r.ok, reason: r.reason || '', summary: r.summary || '', cancelled: Boolean(r.cancelled), redoText });
        return { applied, results };
      }
      const later = [];
      let autoUsed = 0; // up to three changes per spoken turn (the server sends at most three; this is a second line of defence)
      let turnChanges = [], turnBroken = false;
      for (const p of proposals) {
        if (!autoApplies(p) || !guard() || autoUsed >= MAX_VOICE_CHANGES) { later.push(p); continue; }
        autoUsed++;
        const r = await exclusive(() => applyProposal(p, p.action === 'log_checkin' ? { includeNote: true } : null, { guard }));
        if (r.cancelled) { later.push(p); continue; }
        // A saved change always replaces the undo target: with no log entry there is nothing safe to undo by voice,
        // so "undo" must not reach back to an older change (or undo only part of this request).
        if (r.committed) {
          applied.add(p);
          if (r.entry && !turnBroken) turnChanges.push({ proposal: p, entry: r.entry });
          else { turnBroken = true; turnChanges = []; }
          lastVoiceChange = turnChanges.length ? voiceChangeOf(turnChanges) : null;
        }
        emit('ai-change-applied', { ok: r.ok, summary: p.summary, reason: r.reason || '', noUndo: Boolean(r.committed && !r.entry) });
      }
      proposals = later;
    }
    proposals = proposals.filter(p => p.action !== 'undo_last'); // only meaningful by voice
    let applyRest = false; // "Apply All": the rest are applied without their own popup (deletions still ask)
    for (let i = 0; i < proposals.length; i++) {
      const p = proposals[i];
      const auto = applyRest && !AiCore.isDelete(p);
      const { decision, selection } = auto ? { decision: 'apply', selection: p.action === 'log_checkin' ? { includeNote: true } : null } : await showReview(p, i, proposals.length);
      if (decision === 'apply_all') applyRest = true;
      if (decision === 'apply' || decision === 'apply_all') {
        const r = await exclusive(() => applyProposal(p, selection));
        if (turn && r.committed) lastVoiceChange = r.entry ? voiceChangeOf([{ proposal: p, entry: r.entry }]) : null;
        results.push({ summary: p.summary, outcome: r.ok ? 'applied' : 'failed', reason: r.reason || '' });
      } else if (decision === 'archive') {
        await archiveInstead(p);
        results.push({ summary: p.summary, outcome: 'archived' });
      } else {
        addPlainMessage('assistant', `Cancelled: ${p.summary}. Nothing was ${AiCore.isDraft(p) ? 'created' : 'changed'}.`);
        results.push({ summary: p.summary, outcome: 'cancelled' });
      }
    }
    document.getElementById('ai-input')?.focus();
    return { applied, results };
  }

  // ---------- chat panel ----------
  // A reader can pause mid-stream by scrolling up. Follow new content only
  // at the bottom, on their own next send, or when they ask to catch up.
  let following = true, pendingScroll = 0, releaseSky;
  let seen = { top: 0, width: 0, height: 0, content: 0 };
  const measureLog = (log) => ({ top: log.scrollTop, width: log.clientWidth, height: log.clientHeight, content: log.scrollHeight });
  function followConversation(force = false) {
    if (force) following = true;
    if (!panelOpen || pendingScroll) return;
    pendingScroll = requestAnimationFrame(() => {
      pendingScroll = 0;
      if (!panelOpen) return;
      const log = document.getElementById('ai-messages');
      if (following && !log.querySelector('.ai-empty')) log.scrollTop = log.scrollHeight;
      seen = measureLog(log);
      document.getElementById('ai-latest').hidden = following || log.scrollHeight <= log.clientHeight;
    });
  }

  function buildUI() {
    // A labelled toolbar button (it used to be a floating sparkle). Ctrl/⌘ K opens it from anywhere.
    const button = document.createElement('button');
    button.id = 'ai-toggle-button';
    button.type = 'button';
    button.className = 'ask-button';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', 'ai-panel');
    button.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
    button.title = 'Ask Orion (Ctrl/⌘ K)';
    button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18.5V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-4 2.5Z"/></svg><span class="button-text">Ask Orion</span>';
    const actionsBar = document.querySelector('.topbar .actions');
    if (actionsBar) actionsBar.prepend(button); else document.body.appendChild(button);

    const panel = document.createElement('div');
    panel.id = 'ai-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'ai-panel-title');
    panel.hidden = true;
    panel.innerHTML = `
      <div class="ai-panel-header">
        <h2 id="ai-panel-title">Orion</h2>
        <button type="button" id="ai-latest" aria-label="Jump to latest message" title="Jump to latest message" hidden>
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16m-6-6 6 6 6-6"/></svg><span>Latest</span>
        </button>
        <button type="button" id="ai-close-button" class="icon-button" aria-label="Close Orion"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
      </div>
      <div class="ai-thread">
        <div id="ai-messages" role="log" aria-label="Conversation" aria-live="polite" tabindex="0">
          <div class="ai-empty">
            <div class="ai-sky" aria-hidden="true">
              <canvas></canvas>
              <img class="ai-planet" src="landing/art/planet.png" width="158" height="158" alt="" draggable="false">

            </div>
            <h3>What’s the plan?</h3>
            <p>Ask what’s next, move something, or hand me a goal to split up.</p>
            <div class="ai-prompts">
              <button type="button">What’s next on my list?</button>
              <button type="button">Help me plan my week</button>
              <button type="button">Break down a new goal</button>
            </div>
          </div>
        </div>
      </div>
      <p id="ai-status" class="muted small" role="status"></p>
      <form id="ai-form">
        <textarea id="ai-input" rows="1" aria-label="Message Orion" placeholder="Message Orion…"></textarea>
        <button type="submit" id="ai-send-button" aria-label="Send" title="Send">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V4M5 11l7-7 7 7"/></svg>
        </button>
      </form>
    `;
    document.body.appendChild(panel);

    const form = panel.querySelector('#ai-form');
    const input = panel.querySelector('#ai-input');
    const log = panel.querySelector('#ai-messages');
    const latest = panel.querySelector('#ai-latest');
    log.addEventListener('scroll', () => {
      if (!panelOpen || !log.clientHeight || log.querySelector('.ai-empty')) return;
      const now = measureLog(log);
      // Rotating, resizing or shorter content can move the log without the reader.
      // New text only grows it. Neither means they chose to look back.
      const reflowed = now.width !== seen.width || now.height !== seen.height || now.content < seen.content;
      if (now.content - now.top - now.height <= 32) following = true;
      else if (now.top < seen.top && !reflowed) following = false;
      seen = now;
      latest.hidden = following;
    }, { passive: true });
    latest.addEventListener('click', () => {
      followConversation(true);
      input.focus({ preventScroll: true });
    });
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        if (!panelOpen || log.querySelector('.ai-empty')) return;
        if (log.scrollHeight <= log.clientHeight) following = true;
        followConversation();
      }).observe(log);
    }
    releaseSky = window.PlannerMotion?.orionSky?.(panel.querySelector('.ai-sky'));
    // A suggestion is an editable draft. Only Send (or Enter) uses a message.
    panel.querySelectorAll('.ai-prompts button').forEach((prompt) => {
      prompt.addEventListener('click', () => {
        if (!input.value.trim()) {
          input.value = prompt.textContent;
          autoResizeTextarea(input);
        }
        input.focus();
      });
    });

    button.addEventListener('click', togglePanel);
    panel.querySelector('#ai-close-button').addEventListener('click', togglePanel);
    // Escape closes the panel; Ctrl/⌘ K opens it (or focuses its input).
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && panelOpen && !document.querySelector('dialog[open]')) { event.preventDefault(); togglePanel(); }
    });
    const overlayQuery = typeof matchMedia === 'function' ? matchMedia('(max-width: 1279px)') : null;
    syncOverlay = () => {
      const modal = panelOpen && Boolean(overlayQuery && overlayQuery.matches);
      document.querySelectorAll('.workspace, .sidebar').forEach((el) => { el.inert = modal; });
      if (modal) panel.setAttribute('aria-modal', 'true');
      else panel.removeAttribute('aria-modal');
    };
    overlayQuery?.addEventListener?.('change', syncOverlay);
    // Keep the composer above the iPhone keyboard: the visual viewport shrinks while the keyboard is open.
    if (window.visualViewport) {
      const kb = () => {
        const gap = Math.max(0, window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop);
        document.documentElement.style.setProperty('--keyboard', gap + 'px');
        document.body.classList.toggle('keyboard-open', gap > 80);
      };
      window.visualViewport.addEventListener('resize', kb); window.visualViewport.addEventListener('scroll', kb);
    }
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'k' || event.key === 'K')) {
        if (document.querySelector('dialog[open]')) return;
        event.preventDefault();
        if (!panelOpen) togglePanel(); else document.getElementById('ai-input').focus();
      }
    });
    form.addEventListener('submit', handleSubmit);

    input.addEventListener('input', () => autoResizeTextarea(input));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
      // Shift+Enter falls through to the textarea's normal newline behavior.
    });
  }

  let syncOverlay = () => {};
  async function togglePanel() {
    // Orion needs a signed-up, confirmed account; otherwise explain instead of opening.
    if (!panelOpen && window.AiAccess && !(await window.AiAccess.allow())) return;
    panelOpen = !panelOpen;
    document.getElementById('ai-panel').hidden = !panelOpen;
    document.body.classList.toggle('ai-open', panelOpen);
    syncOverlay();
    window.PlannerMotion?.highlights();
    document.getElementById('ai-toggle-button').setAttribute('aria-expanded', String(panelOpen));
    if (panelOpen) {
      document.getElementById('ai-input').focus({ preventScroll: true });
      followConversation();
    } else document.getElementById('ai-toggle-button').focus({ preventScroll: true });
  }

  function addPlainMessage(role, text) {
    const messagesEl = document.getElementById('ai-messages');
    releaseSky?.();
    releaseSky = null;
    messagesEl.querySelector('.ai-empty')?.remove();
    const bubble = document.createElement('div');
    bubble.className = `ai-bubble ai-bubble-${role}`;
    bubble.textContent = text;
    messagesEl.appendChild(bubble);
    // Play once on insertion, not on every reopen of an old conversation.
    if (panelOpen) window.PlannerMotion?.spring(bubble, { y: 9, scale: .985 }, 310);
    followConversation(role === 'user');
    return bubble;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    // Taken at once, so an early return below can never leave a typed message marked as spoken.
    const voiceRequest = nextVoice; nextVoice = null;
    if (sending) return;

    const input = document.getElementById('ai-input');
    const message = input.value.trim();
    if (!message) return;

    const statusEl = document.getElementById('ai-status');
    const sendButton = document.getElementById('ai-send-button');
    addPlainMessage('user', message);
    input.value = '';
    autoResizeTextarea(input);
    sending = true;
    sendButton.disabled = true;
    statusEl.textContent = 'Thinking…';

    let proposals = [];
    let finalText = '';
    let interrupted = false;
    let historyItem = null, replyText = '';
    const turn = voiceRequest ? { cancelled: false, isActive: voiceRequest.isActive || (() => true), afterUndo: voiceRequest.afterUndo === true } : null;
    const voice = Boolean(turn);
    if (turn) { voiceTurns.forEach(t => { t.cancelled = true; }); voiceTurns.add(turn); } // a new spoken request supersedes older ones
    aborter = new AbortController();
    try {
      const { data: { session } } = await aiClient.auth.getSession();
      if (!session) {
        if (turn) voiceTurns.delete(turn);
        addPlainMessage('assistant', 'Please log in again.');
        emit('ai-reply-done', { text: 'Please log in again.', proposals: 0 });
        return;
      }
      const response = await fetch(`${SUPABASE_URL}/functions/v1/ai-chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
          apikey: SUPABASE_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({ message, history: AiCore.trimHistory(chatHistory), supports_proposals: true, supports_find: Boolean(window.OrionPoint), supports_press: Boolean(window.OrionPoint?.press), supports_full: true, ...(voice ? { voice: true } : {}), ...(turn?.afterUndo ? { after_undo: true } : {}) }),
        signal: aborter.signal,
      });

      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        const data = await response.json();
        finalText = data?.error || data?.reply || "I'm not sure how to respond to that.";
        addPlainMessage('assistant', finalText);
        // A guest who has used their free messages: offer to save their planner as an account right away.
        if (/^guest/.test(String(data?.limit || ''))) window.GuestUpgrade?.open();
        else if (data?.limit === 'signup_required' || data?.limit === 'confirm_email') window.AiAccess?.explain(data.limit);
      } else if (response.ok && response.body) {
        const bubble = addPlainMessage('assistant', '');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let fullText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fullText += decoder.decode(value, { stream: true });
          // Only the text part is shown while streaming; the proposals arrive at the very end.
          const visible = AiCore.visibleText(fullText);
          if (visible) statusEl.textContent = '';
          bubble.innerHTML = formatAssistantText(visible);
          followConversation();
          emit('ai-reply-delta', { text: visible });
        }

        const reply = AiCore.parseReply(fullText);
        proposals = reply.proposals;
        if (!reply.text) {
          // Spoken small changes apply straight away, so say what is being done rather than asking for a review.
          bubble.textContent = proposals[0]?.action === 'undo_last' ? 'Undoing my last change.'
            : proposals.length && proposals.every(p => p.action === 'press_button' && !p.after?.only_point) ? 'On it.'
            : proposals.every(p => ['find_task', 'show_page', 'press_button'].includes(p.action)) ? 'Let me show you.'
            : voice && proposals.length && voiceAutoSet(proposals).length === proposals.length
            ? `Done. ${proposals.map(p => p.summary.replace(/"/g, '')).join('. ')}.`
            : voice && voiceAutoSet(proposals).length
            ? (() => { const auto = voiceAutoSet(proposals); const rest = proposals.filter(p => !auto.includes(p));
              return `Done. ${auto.map(p => p.summary.replace(/"/g, '')).join('. ')}. Please review ${rest.length === 1 ? 'this one' : 'these'}: ${rest.map(p => p.summary).join('; ')}.`; })()
            : proposals.length
            ? (proposals.length === 1 ? `I’ve suggested a change: ${proposals[0].summary}. Please review it.` : `I’ve suggested ${proposals.length} changes: ${proposals.map(p => p.summary).join('; ')}. Please review them.`)
            : "I'm not sure how to respond to that.";
        }
        finalText = reply.text || bubble.textContent;
        followConversation();
        chatHistory.push({ role: 'user', content: message });
        // Recorded as suggestions for now; changes that really get applied by voice are marked "Done" once saved (below).
        replyText = reply.text;
        historyItem = { role: 'assistant', content: AiCore.historyEntry(reply.text, proposals) || '(no reply)' };
        chatHistory.push(historyItem);
        chatHistory = AiCore.trimHistory(chatHistory);
      } else {
        finalText = "I couldn't reach the assistant just now. Please try again in a moment.";
        addPlainMessage('assistant', finalText);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        // Stopped because the user started talking: nothing is applied, and the cut-off reply isn't kept in the chat memory.
        interrupted = true; proposals = [];
        addPlainMessage('assistant', '(Stopped.)');
      } else {
        console.error('ai-chat fetch error:', err);
        finalText = "I couldn't reach the assistant just now. Please try again in a moment.";
        addPlainMessage('assistant', finalText);
      }
    } finally {
      sending = false;
      aborter = null;
      sendButton.disabled = false;
      statusEl.textContent = '';
    }
    const autoNow = voice ? voiceAutoSet(proposals) : [];
    const reviews = voice ? proposals.filter((p) => !autoNow.includes(p) && p.action !== 'undo_last').length : proposals.length;
    emit('ai-reply-done', { text: finalText, proposals: proposals.length, reviews, interrupted });

    // The popup opens by itself for anything that needs a look first. Small spoken changes apply straight away (with Undo).
    try {
      if (proposals.length) {
        const { applied, results } = await reviewProposals(proposals, turn, message);
        if (historyItem && applied.size) historyItem.content = AiCore.historyEntry(replyText, proposals, (p) => applied.has(p)) || '(no reply)';
        emit('ai-review-done', { results });
      }
    } finally {
      if (turn) voiceTurns.delete(turn);
    }
  }

  // Lets other features (the Orion voice mode) listen to replies as they stream and finish.
  function emit(name, detail) { window.dispatchEvent(new CustomEvent(name, { detail })); }

  buildUI();

  // Sends a message as if typed (options.voice asks for a short spoken-style reply). Returns false if a reply is still in progress.
  window.AiAssistant = {
    get busy() { return sending; },
    // Opens the chat panel (used by the Today page's "Ask Orion" button).
    open() { if (!panelOpen) togglePanel(); else document.getElementById('ai-input').focus(); },
    send(text, options = {}) {
      if (sending || !String(text || '').trim()) return false;
      const input = document.getElementById('ai-input');
      input.value = String(text).trim();
      nextVoice = options.voice ? { isActive: typeof options.isActive === 'function' ? options.isActive : null, afterUndo: options.afterUndo === true } : null;
      document.getElementById('ai-form').requestSubmit();
      return true;
    },
    // Stops the reply that is streaming in, and any small spoken changes not yet applied (they go to the review popup instead).
    cancel() { if (aborter) aborter.abort(); voiceTurns.forEach(t => { t.cancelled = true; }); },
    // Undoes the change Orion made in the latest spoken request. guard: optional "is this still wanted?" check.
    // Resolves to { ok, summary, reason, cancelled }.
    undoLastVoiceChange(guard) { return undoVoiceChange(guard); },
    // Orion's live voice: applies what the realtime model asked for (already checked by the server). One small change applies
    // straight away (with Undo, like spoken requests); anything that needs a look first (deletions, a guessed day) opens the
    // review popup without holding up the conversation. Resolves to [{ outcome: 'applied'|'failed'|'review', summary, reason }].
    async applyLive(proposals, guard) {
      const list = (proposals || []).filter(p => p && p.action !== 'undo_last');
      const firstAuto = list.findIndex(autoApplies);
      const now = firstAuto >= 0 ? [list[firstAuto]] : [];
      const later = list.filter((p, i) => i !== firstAuto);
      const outcomes = [];
      if (now.length) {
        const onApplied = (e) => outcomes.push({ outcome: e.detail.ok ? 'applied' : 'failed', summary: e.detail.summary, reason: e.detail.reason || '' });
        window.addEventListener('ai-change-applied', onApplied);
        try { await reviewProposals(now, { cancelled: false, isActive: guard || (() => true) }, ''); }
        finally { window.removeEventListener('ai-change-applied', onApplied); }
      }
      if (later.length) {
        later.forEach(p => outcomes.push({ outcome: 'review', summary: p.summary }));
        reviewProposals(later, null, '').catch(() => {});
      }
      return outcomes;
    },
  };
})();
