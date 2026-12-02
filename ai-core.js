/* Pure helpers for the AI assistant: reply parsing, chat history and calendar-preview models.
   No DOM and no network, so it is shared by the page and the Node tests. */
(function (root) {
  'use strict';
  const SEPARATOR = '\u001e'; // the server puts this between the reply text and the proposals JSON
  const DRAFT_ACTIONS = ['create_goal_plan', 'add_to_goal'];
  const DELETE_ACTIONS = ['delete_goal', 'delete_milestone', 'delete_task'];
  // undo_last: "undo the change Orion just made" (voice only; handled by the page, never written as a change itself).
  const ACTIONS = ['undo_last', 'find_task', 'show_page', 'press_button', 'move_occurrence', 'change_goal_target_date', 'pause_goal', 'resume_goal', 'bulk_change', 'log_checkin', 'set_task_status', 'edit_item', 'set_goal_status', ...DRAFT_ACTIONS, ...DELETE_ACTIONS];
  const OCC_STATUSES = ['pending', 'missed', 'completed', 'skipped'];
  const GOAL_STATUSES = ['active', 'paused', 'completed', 'abandoned'];
  const isDelete = (p) => DELETE_ACTIONS.includes(p?.action);
  const CHECKIN_RESULTS = ['clean', 'difficult_day', 'relapse'];
  // Orion may do anything the user can do by hand (full mode); these are safety caps, matching the server's.
  const MAX_BULK_ITEMS = 500;
  const MAX_HISTORY = 10;
  const MAX_PROPOSALS = 10;
  const MAX_DRAFT_MILESTONES = 50;
  const MAX_DRAFT_TASKS = 200;

  // ---------- reply parsing ----------
  function splitReply(fullText) {
    const cut = fullText.indexOf(SEPARATOR);
    return cut === -1 ? { text: fullText, payload: null } : { text: fullText.slice(0, cut), payload: fullText.slice(cut + 1) };
  }

  // Text that is safe to show while the reply is still streaming.
  function visibleText(fullText) { return splitReply(fullText).text; }

  function isDate(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value); }

  function validDraftItem(item, needsRecurrence) {
    if (!item || typeof item !== 'object' || typeof item.title !== 'string' || !item.title.trim() || typeof item.ref !== 'string') return false;
    if (item.target_date && !isDate(item.target_date)) return false;
    if (!needsRecurrence) return true;
    if (!['once', 'daily', 'every_n_days', 'weekly'].includes(item.recurrence_type) || !isDate(item.start_date)) return false;
    if (item.end_date && !isDate(item.end_date)) return false;
    if (item.recurrence_type === 'every_n_days' && !Number.isInteger(item.interval_days)) return false;
    if (item.recurrence_type === 'weekly' && !(Array.isArray(item.days_of_week) && item.days_of_week.length && item.days_of_week.every(d => Number.isInteger(d) && d >= 0 && d <= 6))) return false;
    return true;
  }

  function validDraft(p) {
    const a = p.after;
    if (!Array.isArray(a.milestones) || !Array.isArray(a.tasks) || a.milestones.length > MAX_DRAFT_MILESTONES || a.tasks.length > MAX_DRAFT_TASKS) return false;
    if (!a.milestones.every(m => validDraftItem(m, false)) || !a.tasks.every(t => validDraftItem(t, true))) return false;
    if (new Set(a.milestones.map(m => m.ref)).size !== a.milestones.length || new Set(a.tasks.map(t => t.ref)).size !== a.tasks.length) return false;
    if (p.action === 'create_goal_plan') return Boolean(a.goal && typeof a.goal.title === 'string' && ['pursuit', 'avoidance'].includes(a.goal.goal_type));
    return typeof p.target.goal_id === 'string' && a.milestones.length + a.tasks.length > 0;
  }

  function validBulk(p) {
    const a = p.after;
    if (!Array.isArray(a.items) || !a.items.length || a.items.length > MAX_BULK_ITEMS) return false;
    const ids = new Set();
    for (const i of a.items) {
      if (!i || typeof i.occurrence_id !== 'string' || typeof i.task_title !== 'string' || typeof i.goal_id !== 'string' || typeof i.goal_title !== 'string') return false;
      if (!i.before || !i.after || !isDate(i.before.scheduled_date) || !isDate(i.after.scheduled_date)) return false;
      if (!OCC_STATUSES.includes(i.before.status) || !OCC_STATUSES.includes(i.after.status)) return false;
      if (ids.has(i.occurrence_id)) return false;
      ids.add(i.occurrence_id);
    }
    return true;
  }

  function validSchedule(s) {
    if (!s || typeof s !== 'object' || !['once', 'daily', 'every_n_days', 'weekly'].includes(s.recurrence_type) || !isDate(s.from)) return false;
    if (s.end_date != null && !isDate(s.end_date)) return false;
    if (s.scheduled_time != null && !/^\d{2}:\d{2}$/.test(s.scheduled_time)) return false;
    if (s.recurrence_type === 'every_n_days' && !Number.isInteger(s.interval_days)) return false;
    if (s.recurrence_type === 'weekly' && !(Array.isArray(s.days_of_week) && s.days_of_week.length && s.days_of_week.every(d => Number.isInteger(d) && d >= 0 && d <= 6))) return false;
    return true;
  }

  function validProposal(p) {
    if (!p || typeof p !== 'object' || typeof p.summary !== 'string' || !ACTIONS.includes(p.action)) return false;
    if (!p.target || typeof p.target !== 'object' || !p.before || typeof p.before !== 'object' || !p.after || typeof p.after !== 'object') return false;
    if (p.action === 'undo_last') return typeof p.after.redo === 'boolean';
    if (p.action === 'show_page') return typeof p.after.page === 'string' && ['view', 'date', 'section', 'goal', 'point'].every(k => p.after[k] == null || (typeof p.after[k] === 'string' && p.after[k].length <= 120));
    if (p.action === 'press_button') return typeof p.after.label === 'string' && p.after.label.length > 0 && p.after.label.length <= 80 && (p.after.page == null || typeof p.after.page === 'string') && (p.after.only_point == null || typeof p.after.only_point === 'boolean');
    if (p.action === 'find_task') return typeof p.after.query === 'string' && p.after.query.length > 0 && p.after.query.length <= 120;
    if (DRAFT_ACTIONS.includes(p.action)) return validDraft(p);
    if (p.action === 'bulk_change') return validBulk(p);
    if (isDelete(p)) {
      const kind = p.action.slice('delete_'.length);
      return p.target.kind === kind && typeof p.target.id === 'string' && typeof p.target.title === 'string' && typeof p.before.title === 'string';
    }
    if (p.action === 'log_checkin') {
      return typeof p.target.goal_id === 'string' && isDate(p.target.checkin_date) && CHECKIN_RESULTS.includes(p.after.status) &&
        (p.before.status === null || [...CHECKIN_RESULTS, 'missed'].includes(p.before.status)) &&
        (p.after.note === null || typeof p.after.note === 'string') && (p.before.note === null || typeof p.before.note === 'string');
    }
    if (p.action === 'edit_item') {
      const keys = Object.keys(p.after);
      return ['goal', 'milestone', 'task'].includes(p.target.kind) && typeof p.target.id === 'string' && typeof p.target.title === 'string' && keys.length > 0 &&
        keys.every(k => ['title', 'description', 'target_date', 'status', 'milestone_id', 'schedule'].includes(k)) &&
        (p.after.title === undefined || (typeof p.after.title === 'string' && p.after.title.trim().length > 0)) &&
        (p.after.target_date === undefined || p.after.target_date === null || isDate(p.after.target_date)) &&
        (p.after.status === undefined || (p.target.kind === 'milestone' && ['pending', 'completed'].includes(p.after.status))) &&
        (p.after.schedule === undefined || (p.target.kind === 'task' && validSchedule(p.after.schedule) && Boolean(p.before.schedule) && typeof p.before.schedule === 'object'));
    }
    if (p.action === 'set_goal_status') return typeof p.target.goal_id === 'string' && GOAL_STATUSES.includes(p.after.status) && GOAL_STATUSES.includes(p.before.status);
    if (p.action === 'set_task_status') {
      return typeof p.target.occurrence_id === 'string' && ['completed', 'skipped'].includes(p.after.status) &&
        ['pending', 'missed'].includes(p.before.status) && isDate(p.before.scheduled_date);
    }
    if (p.action === 'move_occurrence') return typeof p.target.occurrence_id === 'string' && isDate(p.before.scheduled_date) && isDate(p.after.scheduled_date);
    if (p.action === 'change_goal_target_date') return typeof p.target.goal_id === 'string' && isDate(p.after.target_date) && (p.before.target_date === null || isDate(p.before.target_date));
    return typeof p.target.goal_id === 'string';
  }

  // The proposals are untrusted input: anything that doesn't have the expected shape is dropped.
  function parseReply(fullText) {
    const { text, payload } = splitReply(fullText);
    let proposals = [];
    if (payload) {
      try {
        const data = JSON.parse(payload);
        if (Array.isArray(data.proposals)) proposals = data.proposals.filter(validProposal).slice(0, MAX_PROPOSALS);
      } catch { /* malformed proposals are ignored; the text is still shown */ }
    }
    return { text: text.trim(), proposals };
  }

  // ---------- chat history sent back to the server ----------
  // applied(p): true for a change that applies without review (small spoken changes), so the assistant later knows it
  // was done rather than only suggested.
  function historyEntry(text, proposals, applied = () => false) {
    // Showing where a task is changes nothing, so it is not recorded as a suggestion.
    proposals = proposals.filter(p => !['find_task', 'show_page', 'press_button'].includes(p.action));
    const done = proposals.filter(p => applied(p)), shown = proposals.filter(p => !applied(p));
    const list = (ps) => ps.map(p => p.summary).join('; ');
    const note = (done.length ? ` (Done: ${list(done)}.)` : '') + (shown.length ? ` (I suggested: ${list(shown)}.)` : '');
    return (text + note).trim();
  }
  function trimHistory(history) { return history.slice(-MAX_HISTORY); }

  // ---------- calendar preview ----------
  // snap: { core: PlannerCore, today, timezone, goals, tasks, occurrences, periods, nowIso? }
  function weekRow(C, date) { const start = C.weekStart(date); return Array.from({ length: 7 }, (_, i) => C.addDays(start, i)); }
  function rowsOf(dates) { const rows = []; for (let i = 0; i < dates.length; i += 7) rows.push(dates.slice(i, i + 7)); return rows; }
  function compare(a, b) { return (a.time || '').localeCompare(b.time || '') || a.label.localeCompare(b.label); }
  function monthLabel(C, date) { return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(C.parseDate(date))); }
  function shortDate(C, date) { return C.dateLabel(date, { weekday: 'short' }); }

  // Same visibility rule as the app's own calendar.
  function visibleOccurrences(snap) {
    const tasks = new Map(snap.tasks.map(t => [t.id, t]));
    const goals = new Map(snap.goals.map(g => [g.id, g]));
    const out = [];
    for (const o of snap.occurrences) {
      const task = tasks.get(o.task_id), goal = task && goals.get(task.goal_id);
      if (!task || !goal || task.status !== 'active' || goal.status !== 'active') continue;
      if (snap.core.pausedOn(o.scheduled_date, snap.periods.filter(p => p.goal_id === goal.id), snap.timezone)) continue;
      out.push({
        key: o.id, label: task.title, time: o.scheduled_time ? o.scheduled_time.slice(0, 5) : null,
        status: o.status, kind: 'plain', date: o.scheduled_date, goalId: goal.id,
      });
    }
    return out;
  }

  function group(events, dates) {
    const byDate = {};
    for (const d of dates) byDate[d] = [];
    for (const e of events) if (byDate[e.date]) byDate[e.date].push(e);
    for (const d of dates) byDate[d].sort(compare);
    return byDate;
  }

  function finish(C, model, dates, beforeEvents, afterEvents) {
    return { ...model, dates, before: group(beforeEvents, dates), after: group(afterEvents, dates) };
  }
  function withToday(model, snap) { return model && { ...model, today: snap.today }; }

  function previewMove(p, snap) {
    const C = snap.core, id = p.target.occurrence_id;
    const oldDate = p.before.scheduled_date, newDate = p.after.scheduled_date;
    const title = p.target.task_title || 'Task';
    let rows, mode, focus = newDate;
    if (weekRow(C, oldDate)[0] === weekRow(C, newDate)[0]) { rows = [weekRow(C, newDate)]; mode = 'week'; }
    else if (C.monthGrid(newDate).includes(oldDate)) { rows = rowsOf(C.monthGrid(newDate)); mode = 'month'; }
    else if (C.monthGrid(oldDate).includes(newDate)) { rows = rowsOf(C.monthGrid(oldDate)); mode = 'month'; focus = oldDate; }
    else { rows = [weekRow(C, oldDate), weekRow(C, newDate)].sort((a, b) => (a[0] < b[0] ? -1 : 1)); mode = 'weeks'; }
    const dates = rows.flat();
    const inRange = e => dates.includes(e.date);
    const base = visibleOccurrences(snap).filter(inRange);

    const before = base.map(e => (e.key === id ? { ...e, kind: 'changing' } : e));
    if (!base.some(e => e.key === id)) before.push({ key: id, label: title, time: p.before.scheduled_time || null, status: p.before.status, kind: 'changing', date: oldDate });
    const after = base.filter(e => e.key !== id);
    after.push({ key: id + ':old', label: title, time: p.before.scheduled_time || null, kind: 'ghost', date: oldDate });
    after.push({ key: id, label: title, time: p.after.scheduled_time || null, kind: 'moved', date: newDate });

    const caption = mode === 'week' ? `Week of ${C.dateLabel(rows[0][0])}`
      : mode === 'month' ? monthLabel(C, focus)
      : `Weeks of ${C.dateLabel(rows[0][0])} and ${C.dateLabel(rows[1][0])}`;
    return finish(C, {
      mode, rows, focusMonth: mode === 'month' ? focus.slice(0, 7) : null, caption, touched: [oldDate, newDate], note: '',
      legend: {
        before: [{ kind: 'changing', text: 'This task will move' }],
        after: [{ kind: 'moved', text: 'New spot' }, { kind: 'ghost', text: 'Where it was' }],
      },
    }, dates, before, after);
  }

  function previewTarget(p, snap) {
    const C = snap.core;
    const oldDate = p.before.target_date, newDate = p.after.target_date;
    const rows = rowsOf(C.monthGrid(newDate)), dates = rows.flat();
    const base = visibleOccurrences(snap).filter(e => dates.includes(e.date));
    const label = 'Target: ' + (p.target.goal_title || 'Goal');
    const oldShown = Boolean(oldDate && dates.includes(oldDate));

    const before = base.slice();
    if (oldShown) before.push({ key: 'target:old', label, time: null, kind: 'target', date: oldDate });
    const after = base.slice();
    after.push({ key: 'target:new', label, time: null, kind: 'target-new', date: newDate });
    if (oldShown) after.push({ key: 'target:old', label, time: null, kind: 'ghost', date: oldDate });

    let caption = monthLabel(C, newDate);
    if (!oldDate) caption += ' · No target date is set yet';
    else if (!oldShown) caption += ` · Currently ${C.dateLabel(oldDate, { year: 'numeric' })}`;
    return finish(C, {
      mode: 'month', rows, focusMonth: newDate.slice(0, 7), caption, touched: oldShown ? [oldDate, newDate] : [newDate], note: '',
      legend: {
        before: oldShown ? [{ kind: 'target', text: 'Current target date' }] : [],
        after: [{ kind: 'target-new', text: 'New target date' }].concat(oldShown ? [{ kind: 'ghost', text: 'Previous target date' }] : []),
      },
    }, dates, before, after);
  }

  function twoWeeks(C, today) { return [weekRow(C, today), weekRow(C, C.addDays(today, 7))]; }

  function previewPause(p, snap) {
    const C = snap.core, goalId = p.target.goal_id;
    const rows = twoWeeks(C, snap.today), dates = rows.flat();
    const base = visibleOccurrences(snap).filter(e => dates.includes(e.date));
    // Pausing only affects today and later; days that have already passed are left as they are.
    const after = base.map(e => (e.goalId === goalId && e.date >= snap.today ? { ...e, kind: 'paused' } : e));
    const hidden = after.filter(e => e.kind === 'paused').length;
    return finish(C, {
      mode: 'fortnight', rows, focusMonth: null, caption: 'The next two weeks', touched: [],
      note: hidden ? `${hidden} scheduled task${hidden === 1 ? '' : 's'} from “${p.target.goal_title}” will be hidden from your calendar while it is paused.`
        : `“${p.target.goal_title}” has no scheduled tasks in these two weeks. It will be hidden from your calendar while paused.`,
      legend: { before: [], after: hidden ? [{ kind: 'paused', text: 'Hidden while paused' }] : [] },
    }, dates, base, after);
  }

  function previewResume(p, snap) {
    const C = snap.core, goalId = p.target.goal_id;
    const rows = twoWeeks(C, snap.today), dates = rows.flat();
    const base = visibleOccurrences(snap).filter(e => dates.includes(e.date));
    // After resuming, the open pause period closes on today's local date, so dates from today on are no longer paused.
    const resumedAt = snap.nowIso || snap.today;
    const periods = snap.periods.map(x => (x.goal_id === goalId && !x.resumed_at ? { ...x, resumed_at: resumedAt } : x));
    const goalPeriods = periods.filter(x => x.goal_id === goalId);
    const tasks = snap.tasks.filter(t => t.goal_id === goalId && t.status === 'active');
    const taskById = new Map(tasks.map(t => [t.id, t]));
    const back = [];
    const existing = new Set();
    for (const o of snap.occurrences) {
      const task = taskById.get(o.task_id);
      if (!task) continue;
      existing.add(`${o.task_id}:${o.sequence_number}`);
      if (o.status === 'pending' && dates.includes(o.scheduled_date) && o.scheduled_date >= snap.today && !C.pausedOn(o.scheduled_date, goalPeriods, snap.timezone)) {
        back.push({ key: o.id, label: task.title, time: o.scheduled_time ? o.scheduled_time.slice(0, 5) : null, status: o.status, kind: 'returning', date: o.scheduled_date, goalId });
      }
    }
    const through = dates[dates.length - 1];
    for (const task of tasks) {
      let targets = [];
      try { targets = C.recurrence(task, through); } catch { targets = []; }
      for (const t of targets) {
        if (t.scheduled_date < snap.today || !dates.includes(t.scheduled_date)) continue;
        if (existing.has(`${task.id}:${t.sequence_number}`) || C.pausedOn(t.scheduled_date, goalPeriods, snap.timezone)) continue;
        back.push({ key: `${task.id}:${t.sequence_number}`, label: task.title, time: task.scheduled_time ? task.scheduled_time.slice(0, 5) : null, status: 'pending', kind: 'returning', date: t.scheduled_date, goalId });
      }
    }
    const n = back.length;
    return finish(C, {
      mode: 'fortnight', rows, focusMonth: null, caption: 'The next two weeks', touched: [],
      note: n ? `${n} task${n === 1 ? '' : 's'} from “${p.target.goal_title}” will appear on your calendar again.`
        : `“${p.target.goal_title}” has no scheduled tasks in these two weeks.`,
      legend: { before: [], after: n ? [{ kind: 'returning', text: 'Comes back on resume' }] : [] },
    }, dates, base, base.concat(back));
  }


  // ---------- goal drafts (new goal / additions) ----------
  const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const isDraft = (p) => DRAFT_ACTIONS.includes(p.action);

  function clock(time) {
    const [h, m] = time.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
  }

  // Plain-language description of a task's schedule, e.g. "Mon, Wed at 7:30 PM, from Sep 23".
  function recurrenceText(C, t) {
    const when = t.scheduled_time ? ` at ${clock(t.scheduled_time)}` : '';
    const from = C.dateLabel(t.start_date);
    const until = t.end_date ? ` until ${C.dateLabel(t.end_date)}` : '';
    if (t.recurrence_type === 'once') return `One time on ${from}${when}`;
    const pattern = t.recurrence_type === 'daily' ? 'Daily'
      : t.recurrence_type === 'every_n_days' ? `Every ${t.interval_days === 1 ? 'day' : t.interval_days + ' days'}`
      : t.days_of_week.map(d => WEEKDAY_NAMES[d]).join(', ');
    return `${pattern}${when}, from ${from}${until}`;
  }

  // selection: { milestones: Set(refs), tasks: Set(refs) }. Missing = everything.
  // A task under an unselected new milestone is dropped too.
  function chosenItems(p, selection) {
    const ms = p.after.milestones.filter(m => !selection || selection.milestones.has(m.ref));
    const refs = new Set(ms.map(m => m.ref));
    const ts = p.after.tasks.filter(t => (!selection || selection.tasks.has(t.ref)) && (!t.milestone_ref || refs.has(t.milestone_ref)));
    return { milestones: ms, tasks: ts };
  }

  function previewDraft(p, snap, selection) {
    const C = snap.core;
    const { milestones, tasks } = chosenItems(p, selection);
    const goalId = p.target.goal_id || null;
    const dated = [...tasks.map(t => t.start_date), ...milestones.filter(m => m.target_date).map(m => m.target_date)].sort();
    const anchor = dated.length && dated[0] > snap.today ? dated[0] : snap.today;
    const rows = twoWeeks(C, anchor), dates = rows.flat();
    const base = visibleOccurrences(snap).filter(e => dates.includes(e.date));
    const fresh = [];
    const through = dates[dates.length - 1];
    for (const t of tasks) {
      let targets = [];
      try { targets = C.recurrence(t, through); } catch { targets = []; }
      for (const x of targets) {
        if (dates.includes(x.scheduled_date)) fresh.push({ key: `new:${t.ref}:${x.sequence_number}`, label: t.title, time: t.scheduled_time || null, status: 'pending', kind: 'new', date: x.scheduled_date, goalId });
      }
    }
    const marks = [];
    for (const m of milestones) if (m.target_date && dates.includes(m.target_date)) marks.push({ key: `new:m:${m.ref}`, label: `Milestone: ${m.title}`, time: null, kind: 'target-new', date: m.target_date });
    const goalDate = p.action === 'create_goal_plan' ? p.after.goal.target_date : null;
    if (goalDate && dates.includes(goalDate)) marks.push({ key: 'new:goal', label: `Target: ${p.after.goal.title}`, time: null, kind: 'target-new', date: goalDate });
    const n = fresh.length;
    const caption = `Weeks of ${C.dateLabel(rows[0][0])} and ${C.dateLabel(rows[1][0])}`;
    return withToday(finish(C, {
      mode: 'fortnight', rows, focusMonth: null, caption, touched: [], draft: true,
      note: tasks.length
        ? `${n} scheduled task${n === 1 ? '' : 's'} would appear in these two weeks. Repeating tasks continue after that.`
        : 'No tasks are selected, so nothing new would appear on the calendar.',
      legend: { before: [], after: [{ kind: 'new', text: 'New task' }].concat(marks.length ? [{ kind: 'target-new', text: 'New milestone or target date' }] : []) },
    }, dates, base, base.concat(fresh, marks)), snap);
  }


  // ---------- bulk changes ----------
  const isBulk = (p) => p.action === 'bulk_change';

  // selection: Set of occurrence ids that stay ticked. Missing = everything.
  function chosenBulk(p, selection) {
    return p.after.items.filter(i => !selection || selection.has(i.occurrence_id));
  }

  function previewBulk(p, snap, selection) {
    const C = snap.core;
    const items = chosenBulk(p, selection);
    const all = p.after.items;
    const stamps = (items.length ? items : all).flatMap(i => [i.before.scheduled_date, i.after.scheduled_date]).sort();
    const first = C.weekStart(stamps[0]);
    const maxRows = 5;
    const last = stamps[stamps.length - 1];
    const rowCount = Math.min(maxRows, Math.max(1, Math.floor(C.daysBetween(first, C.weekStart(last)) / 7) + 1));
    const rows = Array.from({ length: rowCount }, (_, r) => weekRow(C, C.addDays(first, r * 7)));
    const dates = rows.flat();
    const moving = new Set(items.map(i => i.occurrence_id));
    const base = visibleOccurrences(snap).filter(e => dates.includes(e.date));

    const before = base.map(e => (moving.has(e.key) ? { ...e, kind: 'changing' } : e));
    const after = base.filter(e => !moving.has(e.key));
    for (const i of items) {
      const label = i.task_title, time = i.before.scheduled_time || null;
      if (dates.includes(i.before.scheduled_date) && !base.some(e => e.key === i.occurrence_id)) before.push({ key: i.occurrence_id, label, time, status: i.before.status, kind: 'changing', date: i.before.scheduled_date });
      const inPlace = i.after.scheduled_date === i.before.scheduled_date;
      if (i.after.status === 'skipped' || (inPlace && i.after.status === 'completed')) {
        const kind = i.after.status === 'completed' ? 'done' : 'skipped';
        if (dates.includes(i.before.scheduled_date)) after.push({ key: i.occurrence_id + ':' + kind, label, time, kind, date: i.before.scheduled_date });
      } else if (inPlace && (i.after.scheduled_time || null) === (i.before.scheduled_time || null)) {
        if (dates.includes(i.before.scheduled_date)) after.push({ key: i.occurrence_id, label, time, kind: 'moved', date: i.before.scheduled_date });
      } else {
        if (dates.includes(i.before.scheduled_date)) after.push({ key: i.occurrence_id + ':old', label, time, kind: 'ghost', date: i.before.scheduled_date });
        if (dates.includes(i.after.scheduled_date)) after.push({ key: i.occurrence_id, label, time: i.after.scheduled_time || null, kind: 'moved', date: i.after.scheduled_date });
      }
    }
    const skipped = items.filter(i => i.after.status === 'skipped').length;
    const doneCount = items.filter(i => i.after.status === 'completed' && i.after.scheduled_date === i.before.scheduled_date).length;
    const outside = items.filter(i => !dates.includes(i.before.scheduled_date) || !dates.includes(i.after.scheduled_date)).length;
    const notes = [];
    if (outside) notes.push(`${outside} change${outside === 1 ? '' : 's'} fall outside the weeks shown.`);
    if (p.after.excluded) notes.push(`${p.after.excluded} task${p.after.excluded === 1 ? ' was' : 's were'} left out because they could not be moved safely.`);
    return withToday(finish(C, {
      mode: rowCount > 3 ? 'month' : 'weeks', rows, focusMonth: null,
      caption: `Weeks of ${C.dateLabel(rows[0][0])} to ${C.dateLabel(rows[rows.length - 1][6])}`,
      touched: [...new Set(items.flatMap(i => [i.before.scheduled_date, i.after.scheduled_date]))], note: notes.join(' '),
      legend: {
        before: [{ kind: 'changing', text: 'Will change' }],
        after: skipped === items.length && items.length
          ? [{ kind: 'skipped', text: 'Skipped' }]
          : doneCount === items.length && items.length
          ? [{ kind: 'done', text: 'Marked done' }]
          : [{ kind: 'moved', text: 'New spot' }, { kind: 'ghost', text: 'Where it was' }].concat(skipped ? [{ kind: 'skipped', text: 'Skipped' }] : [], doneCount ? [{ kind: 'done', text: 'Marked done' }] : []),
      },
    }, dates, before, after), snap);
  }

  // ---------- recording by chat ----------
  // Score and streak for an avoidance goal before and after a suggested check-in. Same rules as the planner.
  // Returns null when the planner data needed for the calculation isn't available.
  function checkinImpact(p, snap) {
    try {
      const C = snap.core;
      const goal = (snap.goals || []).find(g => g.id === p.target.goal_id);
      if (!goal || !goal.start_date || !Array.isArray(snap.checkins)) return null;
      const periods = (snap.periods || []).filter(x => x.goal_id === goal.id);
      const records = snap.checkins.filter(c => c.goal_id === goal.id);
      const date = p.target.checkin_date;
      const changed = records.filter(c => c.checkin_date !== date).concat([{ goal_id: goal.id, checkin_date: date, status: p.after.status }]);
      const score = list => C.scoreDays(C.avoidanceDays(goal, list, periods, snap.timezone, snap.today));
      return { before: score(records), after: score(changed) };
    } catch { return null; }
  }

  function previewTaskStatus(p, snap) {
    const C = snap.core, id = p.target.occurrence_id, date = p.before.scheduled_date;
    const rows = [weekRow(C, date)], dates = rows.flat();
    const base = visibleOccurrences(snap).filter(e => dates.includes(e.date));
    const title = p.target.task_title || 'Task';
    const before = base.map(e => (e.key === id ? { ...e, kind: 'changing' } : e));
    if (!base.some(e => e.key === id)) before.push({ key: id, label: title, time: p.before.scheduled_time || null, status: p.before.status, kind: 'changing', date });
    const done = p.after.status === 'completed';
    const after = base.filter(e => e.key !== id).concat([{ key: id, label: title, time: p.before.scheduled_time || null, kind: done ? 'done' : 'skipped', date }]);
    return finish(C, {
      mode: 'week', rows, focusMonth: null, caption: `Week of ${C.dateLabel(rows[0][0])}`, touched: [date], note: '',
      legend: { before: [{ kind: 'changing', text: 'This task will change' }], after: [{ kind: done ? 'done' : 'skipped', text: done ? 'Marked done' : 'Skipped' }] },
    }, dates, before, after);
  }

  // ---------- change history ----------
  // Where a logged change stands: 'undone', 'available' (can still be undone) or 'expired'.
  function historyState(entry, nowMs) {
    if (entry.undone_at) return 'undone';
    const expires = Date.parse(entry.undo_expires_at);
    return Number.isFinite(expires) && expires > nowMs ? 'available' : 'expired';
  }

  // Returns null when there is not enough planner data to draw a calendar.
  function buildPreview(proposal, snap, selection) {
    if (!snap || !snap.core || !Array.isArray(snap.occurrences) || !Array.isArray(snap.tasks) || !Array.isArray(snap.goals)) return null;
    snap = { periods: [], ...snap };
    try {
      if (proposal.action === 'move_occurrence') return withToday(previewMove(proposal, snap), snap);
      if (proposal.action === 'change_goal_target_date') return withToday(previewTarget(proposal, snap), snap);
      if (proposal.action === 'pause_goal') return withToday(previewPause(proposal, snap), snap);
      if (proposal.action === 'resume_goal') return withToday(previewResume(proposal, snap), snap);
      if (isDraft(proposal)) return previewDraft(proposal, snap, selection);
      if (isBulk(proposal)) return previewBulk(proposal, snap, selection);
      if (proposal.action === 'set_task_status') return withToday(previewTaskStatus(proposal, snap), snap);
    } catch { return null; }
    return null;
  }

  const api = { SEPARATOR, ACTIONS, MAX_HISTORY, MAX_PROPOSALS, MAX_DRAFT_MILESTONES, MAX_DRAFT_TASKS, splitReply, visibleText, parseReply, historyEntry, trimHistory, buildPreview, shortDate, isDraft, recurrenceText, chosenItems, historyState, isBulk, chosenBulk, MAX_BULK_ITEMS, checkinImpact, isDelete, DELETE_ACTIONS };
  root.AiCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
