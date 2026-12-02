/* Applies (and undoes) AI-suggested changes. Uses the signed-in user's own session, so the
   same row-level security as the rest of the app applies. No secrets here. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AiApply = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const LOG_TABLE = 'ai_change_log';
  const UNDO_HOURS = 24;
  const SETUP_MESSAGE = 'The AI change log is not set up yet. Run sql/03-ai-change-log.sql in the Supabase SQL Editor, then try again. Nothing was changed.';
  const STALE = 'This item has changed since the suggestion was made, so nothing was applied. Ask the assistant again if you still want the change.';
  const time5 = (v) => (v ? String(v).slice(0, 5) : null);
  const sameTime = (a, b) => time5(a) === time5(b);

  function fail(message) { throw new Error(message); }

  // Same rule as AiCore.chosenItems: a task under an unticked new milestone is dropped too.
  function chosenItems(p, selection) {
    const ms = p.after.milestones.filter(m => !selection || selection.milestones.has(m.ref));
    const refs = new Set(ms.map(m => m.ref));
    const ts = p.after.tasks.filter(t => (!selection || selection.tasks.has(t.ref)) && (!t.milestone_ref || refs.has(t.milestone_ref)));
    return { milestones: ms, tasks: ts };
  }

  // Checks the freshly loaded data against what the user was shown. Returns the rows involved.
  function checkApply(p, data, ctx) {
    const { core, timezone } = ctx;
    const today = core.today(timezone);
    const periodsOf = (goalId) => (data.goal_pause_periods || []).filter(x => x.goal_id === goalId);
    if (p.action === 'move_occurrence') {
      const occ = data.task_occurrences.find(o => o.id === p.target.occurrence_id);
      if (!occ) fail('That task occurrence no longer exists. Nothing was changed.');
      const task = data.tasks.find(t => t.id === occ.task_id);
      const goal = task && data.goals.find(g => g.id === task.goal_id);
      if (!task || !goal || task.status !== 'active' || goal.status !== 'active') fail('That task or its goal is no longer active. Nothing was changed.');
      if (occ.status !== p.before.status || occ.scheduled_date !== p.before.scheduled_date || !sameTime(occ.scheduled_time, p.before.scheduled_time)) fail(STALE);
      const date = p.after.scheduled_date;
      core.parseDate(date);
      if (core.pausedOn(date, periodsOf(goal.id), timezone)) fail('The new date falls in a paused period. Nothing was changed.');
      return { occ, task, goal };
    }
    if (p.action === 'log_checkin') {
      const goal = data.goals.find(g => g.id === p.target.goal_id);
      if (!goal || goal.goal_type !== 'avoidance' || goal.status !== 'active') fail('That goal is no longer an active avoidance goal. Nothing was saved.');
      const date = p.target.checkin_date;
      core.parseDate(date);
      if (date > today || (goal.start_date && date < goal.start_date)) fail('That date can no longer be checked in. Nothing was saved.');
      if (core.pausedOn(date, periodsOf(goal.id), timezone)) fail('That day is now inside a paused period. Nothing was saved.');
      const record = (data.avoidance_checkins || []).find(c => c.goal_id === goal.id && c.checkin_date === date);
      if ((record?.status ?? null) !== (p.before.status ?? null) || (record?.note ?? null) !== (p.before.note ?? null)) fail('This check-in has changed since the suggestion was made, so nothing was saved. Ask the assistant again if you still want it.');
      return { goal, record };
    }
    if (p.action === 'set_task_status') {
      const occ = data.task_occurrences.find(o => o.id === p.target.occurrence_id);
      if (!occ) fail('That task occurrence no longer exists. Nothing was changed.');
      const task = data.tasks.find(t => t.id === occ.task_id);
      const goal = task && data.goals.find(g => g.id === task.goal_id);
      if (!task || !goal || task.status !== 'active' || goal.status !== 'active') fail('That task or its goal is no longer active. Nothing was changed.');
      if (occ.status !== p.before.status || occ.scheduled_date !== p.before.scheduled_date) fail(STALE);
      return { occ };
    }
    const goal = data.goals.find(g => g.id === p.target.goal_id);
    if (!goal) fail('That goal no longer exists. Nothing was changed.');
    if (p.action === 'change_goal_target_date') {
      if (!['active', 'paused'].includes(goal.status)) fail('That goal is no longer active or paused. Nothing was changed.');
      if ((goal.target_date || null) !== (p.before.target_date || null)) fail(STALE);
      const date = p.after.target_date;
      core.parseDate(date);
      if (date < today || (goal.start_date && date < goal.start_date)) fail('The new target date is no longer valid. Nothing was changed.');
      return { goal };
    }
    if (p.action === 'pause_goal' || p.action === 'resume_goal' || p.action === 'set_goal_status') {
      if (goal.status !== p.before.status) fail(STALE);
      return { goal };
    }
    return fail('Unknown change type. Nothing was changed.');
  }

  // Checks that an item is still exactly as the AI left it, before reverting.
  function checkUndo(entry, data) {
    if (entry.undone_at) fail('This change was already undone.');
    if (entry.undo_expires_at && Date.parse(entry.undo_expires_at) < Date.now()) fail(`The ${UNDO_HOURS}-hour Undo window has passed.`);
    if (isDraft(entry.action)) return checkUndoDraft(entry, data);
    if (entry.action === 'edit_item') return checkUndoEdit(entry, data);
    if (isDeleteAction(entry.action)) return checkUndoDelete(entry, data);
    if (entry.action === 'bulk_change') return checkUndoBulk(entry, data);
    const a = entry.after_state;
    if (entry.action === 'move_occurrence') {
      const occ = data.task_occurrences.find(o => o.id === entry.target_id);
      if (!occ) fail('That task occurrence no longer exists. Nothing was changed.');
      if (occ.scheduled_date !== a.scheduled_date || !sameTime(occ.scheduled_time, a.scheduled_time) || !['pending', 'missed'].includes(occ.status)) fail('This task has changed since the AI moved it, so Undo was not applied.');
      return { occ };
    }
    if (entry.action === 'log_checkin') {
      const record = (data.avoidance_checkins || []).find(c => c.goal_id === entry.target_id && c.checkin_date === a.checkin_date);
      if (!record) fail('That check-in no longer exists, so there is nothing to undo.');
      if (record.status !== a.status || (record.note ?? null) !== (a.note ?? null)) fail('This check-in has been edited since the AI saved it, so Undo was not applied.');
      return { record };
    }
    if (entry.action === 'set_task_status') {
      const occ = data.task_occurrences.find(o => o.id === entry.target_id);
      if (!occ) fail('That task occurrence no longer exists. Nothing was changed.');
      if (occ.status !== a.status || occ.scheduled_date !== a.scheduled_date) fail('This task has changed since the AI updated it, so Undo was not applied.');
      return { occ };
    }
    const goal = data.goals.find(g => g.id === entry.target_id);
    if (!goal) fail('That goal no longer exists. Nothing was changed.');
    if (entry.action === 'change_goal_target_date') {
      if ((goal.target_date || null) !== (a.target_date || null)) fail('This goal has changed since the AI edited it, so Undo was not applied.');
    } else if (goal.status !== a.status) fail('This goal has changed since the AI edited it, so Undo was not applied.');
    return { goal };
  }


  // ---------- goal drafts: new goal / additions ----------
  const DRAFT = ['create_goal_plan', 'add_to_goal'];
  const isDraft = (action) => DRAFT.includes(action);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const sameNull = (a, b) => (a ?? null) === (b ?? null);
  const sameDays = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

  function draftSummary(p, chosen) {
    const parts = [];
    if (chosen.milestones.length) parts.push(plural(chosen.milestones.length, 'milestone'));
    if (chosen.tasks.length) parts.push(plural(chosen.tasks.length, 'task'));
    return p.action === 'create_goal_plan'
      ? `Create the goal "${p.after.goal.title}"${parts.length ? ` with ${parts.join(' and ')}` : ''}`
      : `Add ${parts.join(' and ')} to "${p.target.goal_title}"`;
  }

  // Re-checks a draft against freshly loaded data. chosen = the items the person left ticked.
  function checkDraft(p, chosen, data, ctx) {
    const { core, timezone } = ctx;
    const today = core.today(timezone);
    const early = (d) => core.parseDate(d) && d < today;
    if (p.action === 'create_goal_plan') {
      const g = p.after.goal;
      if (g.target_date && early(g.target_date)) fail('The goal’s target date is now in the past. Ask the assistant for a fresh plan. Nothing was created.');
    } else {
      const goal = data.goals.find(x => x.id === p.target.goal_id);
      if (!goal) fail('That goal no longer exists. Nothing was created.');
      if (!['active', 'paused'].includes(goal.status)) fail('That goal is no longer active. Nothing was created.');
      if (!chosen.milestones.length && !chosen.tasks.length) fail('Nothing is selected. Nothing was created.');
      for (const t of chosen.tasks) {
        if (t.milestone_id && !(data.milestones || []).some(m => m.id === t.milestone_id && m.goal_id === goal.id)) fail(`The milestone for “${t.title}” no longer exists. Nothing was created.`);
      }
    }
    for (const m of chosen.milestones) if (m.target_date && early(m.target_date)) fail(`The date for milestone “${m.title}” is now in the past. Ask the assistant for a fresh plan. Nothing was created.`);
    for (const t of chosen.tasks) {
      core.parseDate(t.start_date);
      core.recurrence({ ...t, id: 'check' }, t.start_date); // throws if the schedule is invalid
    }
  }

  // Undo is only allowed while everything the AI created is still exactly as it left it.
  function checkUndoDraft(entry, data) {
    const a = entry.after_state, created = a.created_goal;
    const goalId = entry.target_id;
    const goal = data.goals.find(g => g.id === goalId);
    if (!goal) fail('That goal no longer exists, so there is nothing to undo.');
    const changed = 'This plan has been edited since the AI created it, so Undo was not applied. You can remove items yourself.';
    const milestones = (data.milestones || []).filter(m => m.goal_id === goalId);
    const tasks = data.tasks.filter(t => t.goal_id === goalId);
    if (created) {
      if (goal.title !== a.goal.title || !sameNull(goal.description, a.goal.description) || !sameNull(goal.target_date, a.goal.target_date) || goal.status !== 'active') fail(changed);
      if ((data.goal_pause_periods || []).some(x => x.goal_id === goalId)) fail(changed);
      if ((data.avoidance_checkins || []).some(x => x.goal_id === goalId)) fail(changed);
      const ids = new Set([...a.milestones.map(m => m.id), ...a.tasks.map(t => t.id)]);
      if (milestones.some(m => !ids.has(m.id)) || tasks.some(t => !ids.has(t.id))) fail(changed);
    }
    const foundM = [], foundT = [];
    for (const m of a.milestones) {
      const row = milestones.find(x => x.id === m.id);
      if (!row) continue;
      if (row.title !== m.title || !sameNull(row.target_date, m.target_date) || !sameNull(row.description, m.description) || row.status === 'completed') fail(changed);
      foundM.push(row);
    }
    for (const t of a.tasks) {
      const row = tasks.find(x => x.id === t.id);
      if (!row) continue;
      if (row.title !== t.title || row.status !== 'active' || row.recurrence_type !== t.recurrence_type || row.start_date !== t.start_date ||
          !sameNull(row.end_date, t.end_date) || !sameNull(row.interval_days, t.interval_days) || !sameDays(row.days_of_week, t.days_of_week) ||
          !sameNull(row.milestone_id, t.milestone_id) || !sameNull(time5(row.scheduled_time), time5(t.scheduled_time))) fail(changed);
      const used = data.task_occurrences.some(o => o.task_id === row.id && !['pending', 'missed'].includes(o.status));
      if (used) fail('Some of these tasks already have completed or skipped days, so Undo was not applied. It would erase your history.');
      foundT.push(row);
    }
    return { goal, milestones: foundM, tasks: foundT, created };
  }

  // ---------- bulk changes to existing tasks ----------
  const STALE_BULK = 'Some of these tasks have changed since the suggestion was made, so nothing was applied. Ask the assistant again if you still want the change.';

  function checkBulk(items, data, ctx) {
    const { core, timezone } = ctx;
    const today = core.today(timezone);
    if (!items.length) fail('Nothing is selected. Nothing was changed.');
    const rows = [];
    for (const i of items) {
      const occ = data.task_occurrences.find(o => o.id === i.occurrence_id);
      if (!occ) fail(STALE_BULK);
      const task = data.tasks.find(t => t.id === occ.task_id);
      const goal = task && data.goals.find(g => g.id === task.goal_id);
      if (!task || !goal) fail('One of these tasks or its goal no longer exists. Nothing was changed.');
      if (occ.status !== i.before.status || occ.scheduled_date !== i.before.scheduled_date || !sameTime(occ.scheduled_time, i.before.scheduled_time)) fail(STALE_BULK);
      if (i.after.status === 'pending') {
        core.parseDate(i.after.scheduled_date);
        if (i.after.scheduled_date < today) fail('A new date is now in the past. Nothing was changed.');
        if (core.pausedOn(i.after.scheduled_date, (data.goal_pause_periods || []).filter(x => x.goal_id === goal.id), timezone)) fail('A new date falls in a paused period. Nothing was changed.');
      }
      rows.push(occ);
    }
    return rows;
  }

  // Undo: tasks still where the AI put them are restored; tasks already back at their old spot are fine; anything else was edited.
  function checkUndoBulk(entry, data) {
    const list = entry.after_state.items;
    const before = new Map(entry.before_state.items.map(i => [i.id, i]));
    const todo = [];
    for (const a of list) {
      const occ = data.task_occurrences.find(o => o.id === a.id);
      if (!occ) continue; // deleted by the user since
      const b = before.get(a.id);
      if (occ.scheduled_date === b.scheduled_date && occ.status === b.status && sameTime(occ.scheduled_time, b.scheduled_time)) continue; // already restored
      if (occ.scheduled_date !== a.scheduled_date || occ.status !== a.status || !sameTime(occ.scheduled_time, a.scheduled_time)) fail('Some of these tasks were changed after the AI moved them, so Undo was not applied. Nothing was changed.');
      todo.push({ occ, a, b });
    }
    return { todo };
  }

  // ---------- editing a goal, milestone or task ----------
  const EDIT_TABLE = { goal: 'goals', milestone: 'milestones', task: 'tasks' };
  const norm = (key, v) => (key === 'scheduled_time' ? time5(v) : v ?? null);
  const SCHEDULE_KEYS = ['recurrence_type', 'interval_days', 'days_of_week', 'scheduled_time', 'end_date'];
  const scheduleOf = (t) => ({ recurrence_type: t.recurrence_type, interval_days: t.interval_days ?? null, days_of_week: t.days_of_week ?? null, scheduled_time: time5(t.scheduled_time), end_date: t.end_date ?? null });
  const sameSchedule = (a, b) => a.recurrence_type === b.recurrence_type && sameNull(a.interval_days, b.interval_days) && sameDays(a.days_of_week, b.days_of_week) && sameNull(time5(a.scheduled_time), time5(b.scheduled_time)) && sameNull(a.end_date, b.end_date);

  // Undo is allowed while the item is still as the AI left it (and, for a new schedule, no new day has been finished).
  function checkUndoEdit(entry, data) {
    const b = entry.before_state, a = entry.after_state;
    const row = (data[EDIT_TABLE[b.kind]] || []).find(r => r.id === entry.target_id);
    if (!row) fail('That item no longer exists, so there is nothing to undo.');
    const changed = 'This item has been edited since the AI changed it, so Undo was not applied.';
    for (const [k, v] of Object.entries(a.fields || {})) if (k !== 'completed_at' && !sameNull(norm(k, row[k]), norm(k, v))) fail(changed);
    if (a.schedule) {
      if (!sameSchedule(row, a.schedule.task)) fail(changed);
      const known = new Set(b.schedule.ownIds);
      const fresh = data.task_occurrences.filter(o => o.task_id === row.id && !known.has(o.id));
      if (fresh.some(o => !['pending', 'missed'].includes(o.status))) fail('Some days of the new schedule were already completed or skipped, so Undo was not applied. It would erase your history.');
      let created = null;
      if (a.schedule.createdTaskId) {
        created = data.tasks.find(t => t.id === a.schedule.createdTaskId) || null;
        if (created && data.task_occurrences.some(o => o.task_id === created.id && !['pending', 'missed'].includes(o.status))) fail('Some days of the new schedule were already completed or skipped, so Undo was not applied. It would erase your history.');
      }
      return { row, fresh, created };
    }
    return { row, fresh: [], created: null };
  }

  // ---------- deletion with a saved copy for Undo ----------
  const DELETE_KIND = { delete_goal: 'goal', delete_milestone: 'milestone', delete_task: 'task' };
  const KIND_TABLE = { goal: 'goals', milestone: 'milestones', task: 'tasks' };
  const RESTORE_ORDER = ['goals', 'milestones', 'tasks', 'task_occurrences', 'avoidance_checkins', 'goal_pause_periods'];
  const isDeleteAction = (action) => action in DELETE_KIND;

  // Everything the database removes with the item (its cascades), plus tasks a deleted milestone was linked to.
  function deletionScope(kind, id, data) {
    const rows = { goals: [], milestones: [], tasks: [], task_occurrences: [], avoidance_checkins: [], goal_pause_periods: [] };
    let item = null, relink = [];
    if (kind === 'goal') {
      item = data.goals.find(g => g.id === id) || null;
      if (item) {
        rows.goals = [item];
        rows.milestones = (data.milestones || []).filter(m => m.goal_id === id);
        rows.tasks = data.tasks.filter(t => t.goal_id === id);
        const taskIds = new Set(rows.tasks.map(t => t.id));
        rows.task_occurrences = data.task_occurrences.filter(o => taskIds.has(o.task_id));
        rows.avoidance_checkins = (data.avoidance_checkins || []).filter(c => c.goal_id === id);
        rows.goal_pause_periods = (data.goal_pause_periods || []).filter(p => p.goal_id === id);
      }
    } else if (kind === 'milestone') {
      item = (data.milestones || []).find(m => m.id === id) || null;
      if (item) { rows.milestones = [item]; relink = data.tasks.filter(t => t.milestone_id === id).map(t => t.id); }
    } else if (kind === 'task') {
      item = data.tasks.find(t => t.id === id) || null;
      if (item) { rows.tasks = [item]; rows.task_occurrences = data.task_occurrences.filter(o => o.task_id === id); }
    }
    const days = rows.task_occurrences;
    const counts = {
      milestones: kind === 'goal' ? rows.milestones.length : 0, tasks: kind === 'goal' ? rows.tasks.length : 0, linkedTasks: relink.length,
      days: days.length, doneDays: days.filter(o => o.status === 'completed').length, checkins: rows.avoidance_checkins.length,
    };
    return { item, rows, relink, counts };
  }

  function checkUndoDelete(entry, data) {
    const b = entry.before_state;
    if (!b || !b.rows) fail('The saved copy for this deletion is no longer available, so it can’t be undone.');
    if ((data[KIND_TABLE[b.kind]] || []).some(r => r.id === entry.target_id)) fail('This item exists again, so there is nothing to restore.');
    if (b.kind !== 'goal') {
      const parent = b.kind === 'milestone' ? b.rows.milestones[0]?.goal_id : b.rows.tasks[0]?.goal_id;
      if (!data.goals.some(g => g.id === parent)) fail('Its goal has been deleted since, so it can’t be restored.');
    }
    return b;
  }

  function match(query, column, value) { return value === null || value === undefined ? query.is(column, null) : query.eq(column, value); }
  function one(rows, message) { if (!rows || rows.length !== 1) fail(message); }

  function create({ db, core }) {
    const client = db.client;
    const logRows = () => client.from(LOG_TABLE);

    async function preflight() {
      const { error } = await logRows().select('id').limit(1);
      if (error) fail(SETUP_MESSAGE);
    }

    async function revert(entry, data) {
      const b = entry.before_state, a = entry.after_state;
      const uid = db.user.id;
      if (entry.action === 'move_occurrence') {
        let q = client.from('task_occurrences').update({ scheduled_date: b.scheduled_date, scheduled_time: b.scheduled_time || null, status: b.status, completed_at: null }).eq('id', entry.target_id).eq('user_id', uid);
        q = match(q, 'scheduled_date', a.scheduled_date).in('status', ['pending', 'missed']);
        const { data: rows, error } = await q.select('id');
        if (error) fail(error.message);
        one(rows, 'This task changed while undoing, so nothing was reverted.');
      } else if (entry.action === 'change_goal_target_date') {
        let q = client.from('goals').update({ target_date: b.target_date || null }).eq('id', entry.target_id).eq('user_id', uid);
        const { data: rows, error } = await match(q, 'target_date', a.target_date || null).select('id');
        if (error) fail(error.message);
        one(rows, 'This goal changed while undoing, so nothing was reverted.');
      } else if (entry.action === 'log_checkin') {
        const scope = q => match(q.eq('goal_id', entry.target_id).eq('checkin_date', a.checkin_date).eq('user_id', uid).eq('status', a.status), 'note', a.note ?? null);
        // No check-in existed before, so Undo removes the one the AI saved.
        const request = b.status === null
          ? scope(client.from('avoidance_checkins').delete())
          : scope(client.from('avoidance_checkins').update({ status: b.status, note: b.note ?? null }));
        const { data: rows, error } = await request.select('id');
        if (error) fail(error.message);
        one(rows, 'This check-in changed while undoing, so nothing was reverted.');
      } else if (entry.action === 'set_task_status') {
        const q = client.from('task_occurrences').update({ status: b.status, completed_at: null }).eq('id', entry.target_id).eq('user_id', uid).eq('status', a.status);
        const { data: rows, error } = await match(q, 'scheduled_date', a.scheduled_date).select('id');
        if (error) fail(error.message);
        one(rows, 'This task changed while undoing, so nothing was reverted.');
      } else {
        await db.transition(entry.target_id, b.status);
        await removeEmptyPauses(entry.target_id, uid);
      }
    }

    // A pause undone on the same day leaves a period that starts and ends on one date. It excludes no day,
    // so it is removed to keep the history tidy. Best effort: a failure here never blocks the undo.
    async function removeEmptyPauses(goalId, uid) {
      try {
        const { data: rows } = await client.from('goal_pause_periods').select('id, paused_at, resumed_at').eq('goal_id', goalId).eq('user_id', uid);
        const ids = (rows || []).filter(r => r.resumed_at && r.paused_at === r.resumed_at).map(r => r.id);
        if (ids.length) await client.from('goal_pause_periods').delete().in('id', ids).eq('user_id', uid);
      } catch { /* cosmetic cleanup only */ }
    }

    // Creates the ticked items. If anything fails part-way, the items already created are removed again.
    async function createDraft(p, chosen, opts) {
      const uid = db.user.id;
            const made = { goal: null, milestones: [], tasks: [] };
      // Additions read the goal's milestones before writing anything; the last voice-mode stop check comes after that read,
      // right before the first write (a new plan's first write is the goal itself).
      let existing = null;
      if (p.action !== 'create_goal_plan') existing = (await db.read()).milestones.filter(m => m.goal_id === p.target.goal_id);
      stopIfCancelled(opts);
      try {
        let goalId = p.target.goal_id;
        if (p.action === 'create_goal_plan') {
          const g = p.after.goal;
          made.goal = await db.insert('goals', { title: g.title, description: g.description || null, target_date: g.target_date || null, goal_type: g.goal_type, start_date: g.goal_type === 'avoidance' ? g.start_date : null });
          goalId = made.goal.id;
        }
        if (!existing) existing = (await db.read()).milestones.filter(m => m.goal_id === goalId);
        let order = Math.max(-1, ...existing.map(m => m.order_index ?? 0)) + 1;
        const idByRef = new Map();
        for (const m of chosen.milestones) {
          const row = await db.insert('milestones', { title: m.title, description: m.description || null, target_date: m.target_date || null, goal_id: goalId, order_index: order++ });
          made.milestones.push(row); idByRef.set(m.ref, row.id);
        }
        for (const t of chosen.tasks) {
          const milestoneId = t.milestone_ref ? idByRef.get(t.milestone_ref) || null : t.milestone_id || null;
          const row = await db.insert('tasks', {
            title: t.title, description: t.description || null, milestone_id: milestoneId, goal_id: goalId,
            recurrence_type: t.recurrence_type, start_date: t.start_date, end_date: t.end_date || null,
            scheduled_time: t.scheduled_time || null, interval_days: t.interval_days || null, days_of_week: t.days_of_week || null,
          });
          made.tasks.push(row);
        }
        return { goalId, made };
      } catch (error) {
        let leftover = false;
        for (const [table, rows] of [['tasks', made.tasks], ['milestones', made.milestones], ['goals', made.goal ? [made.goal] : []]]) {
          for (const row of rows.slice().reverse()) { try { await db.remove(table, row.id); } catch { leftover = true; } }
        }
        fail(`${error.message} ${leftover ? 'Some items may have been created before the problem; please check your goals.' : 'Nothing was kept.'}`);
      }
    }

    // Voice mode: stop before the first write if the session was ended or the user interrupted (opts.guard returns false).
    // Once a plan or bulk change has started saving it finishes (or rolls back as far as it can on an error).
    function stopIfCancelled(opts) {
      if (opts && opts.guard && !opts.guard()) {
        const stopped = new Error('Voice mode was stopped before this change was made, so nothing was changed.');
        stopped.cancelled = true;
        throw stopped;
      }
    }

    async function applyDraft(p, selection, opts) {
      const chosen = chosenItems(p, selection);
      const data = await db.read();
      checkDraft(p, chosen, data, { core, timezone: db.timezone });
      stopIfCancelled(opts);
      const { goalId, made } = await createDraft(p, chosen, opts);
      const after = {
        created_goal: p.action === 'create_goal_plan',
        goal: made.goal ? { title: made.goal.title, description: made.goal.description ?? null, target_date: made.goal.target_date ?? null } : null,
        milestones: made.milestones.map(m => ({ id: m.id, title: m.title, description: m.description ?? null, target_date: m.target_date ?? null })),
        tasks: made.tasks.map(t => ({ id: t.id, title: t.title, recurrence_type: t.recurrence_type, start_date: t.start_date, end_date: t.end_date ?? null, interval_days: t.interval_days ?? null, days_of_week: t.days_of_week ?? null, scheduled_time: t.scheduled_time ?? null, milestone_id: t.milestone_id ?? null })),
      };
      const summary = draftSummary(p, chosen);
      const { data: entry, error } = await logRows().insert({ user_id: db.user.id, action: p.action, target_id: goalId, summary: summary.slice(0, 300), before_state: {}, after_state: after }).select().single();
      const result = { chosen, summary, goalId, firstDate: chosen.tasks.map(t => t.start_date).sort()[0] || null };
      return error ? { ...result, entry: null, warning: 'The items were created, but it could not be logged, so Undo is not available.' } : { ...result, entry };
    }

    async function undoDraft(entry, data) {
      const found = checkUndoDraft(entry, data);
      for (const t of found.tasks) await db.remove('tasks', t.id);
      for (const m of found.milestones) await db.remove('milestones', m.id);
      if (found.created) await db.remove('goals', entry.target_id);
    }


    async function setOccurrence(id, from, to) {
      const changes = { scheduled_date: to.scheduled_date, status: to.status, completed_at: to.status === 'completed' ? new Date().toISOString() : null };
      if (to.scheduled_time !== undefined) changes.scheduled_time = to.scheduled_time || null;
      let q = client.from('task_occurrences').update(changes).eq('id', id).eq('user_id', db.user.id).eq('status', from.status);
      q = match(q, 'scheduled_date', from.scheduled_date);
      const { data: rows, error } = await q.select('id');
      if (error) fail(error.message);
      one(rows, STALE_BULK);
    }

    async function applyBulk(p, selection, opts) {
      const items = p.after.items.filter(i => !selection || selection.has(i.occurrence_id));
      const data = await db.read();
      checkBulk(items, data, { core, timezone: db.timezone });
      stopIfCancelled(opts);
      const done = [];
      try {
        // Ten at a time: hundreds of days stay quick, and a problem stops the rest straight away.
        for (let n = 0; n < items.length; n += 10) {
          const batch = items.slice(n, n + 10);
          const results = await Promise.allSettled(batch.map(i => setOccurrence(i.occurrence_id, i.before, i.after)));
          results.forEach((r, k) => { if (r.status === 'fulfilled') done.push(batch[k]); });
          const failed = results.find(r => r.status === 'rejected');
          if (failed) throw failed.reason;
        }
      } catch (error) {
        let leftover = false;
        for (const i of done.reverse()) { try { await setOccurrence(i.occurrence_id, i.after, i.before); } catch { leftover = true; } }
        fail(`${error.message} ${leftover ? 'Some tasks may have been changed before the problem; please check your calendar.' : 'Nothing was kept.'}`);
      }
      const summary = p.summary.replace(/\(\d+ tasks?\)$/, `(${plural(items.length, 'task')})`);
      const stamp = (i) => ({ id: i.occurrence_id, scheduled_date: i.after.scheduled_date, scheduled_time: i.after.scheduled_time || null, status: i.after.status });
      const { data: entry, error } = await logRows().insert({
        user_id: db.user.id, action: 'bulk_change', target_id: items[0].occurrence_id, summary: summary.slice(0, 300),
        before_state: { items: items.map(i => ({ id: i.occurrence_id, scheduled_date: i.before.scheduled_date, scheduled_time: i.before.scheduled_time || null, status: i.before.status })) },
        after_state: { items: items.map(stamp) },
      }).select().single();
      const firstDate = items.map(i => i.after.scheduled_date).filter(d => d >= core.today(db.timezone)).sort()[0] || null;
      const result = { summary, firstDate };
      return error ? { ...result, entry: null, warning: 'The changes were applied, but they could not be logged, so Undo is not available.' } : { ...result, entry };
    }

    async function undoBulk(entry, data) {
      const { todo } = checkUndoBulk(entry, data);
      for (let n = 0; n < todo.length; n += 10) {
        await Promise.all(todo.slice(n, n + 10).map(t => setOccurrence(t.occ.id, { scheduled_date: t.a.scheduled_date, status: t.a.status }, { scheduled_date: t.b.scheduled_date, scheduled_time: t.b.scheduled_time ?? null, status: t.b.status })));
      }
    }

    // Edits one goal, milestone or task. A task's new schedule uses the planner's own schedule change (the same as by hand).
    async function applyEdit(p, opts) {
      const data = await db.read();
      const kind = p.target.kind, table = EDIT_TABLE[kind], uid = db.user.id, today = core.today(db.timezone);
      const row = (data[table] || []).find(r => r.id === p.target.id);
      if (!row) fail('That item no longer exists. Nothing was changed.');
      const keys = Object.keys(p.after).filter(k => k !== 'schedule');
      for (const k of keys) if (!sameNull(norm(k, row[k]), norm(k, p.before[k]))) fail(STALE);
      if (p.after.milestone_id && !(data.milestones || []).some(m => m.id === p.after.milestone_id && m.goal_id === row.goal_id)) fail('That milestone no longer exists. Nothing was changed.');
      let plan = null, own = [];
      const taskBefore = kind === 'task' ? scheduleOf(row) : null; // taken before anything is written (the row may be updated in place)
      if (p.after.schedule) {
        if (!sameSchedule(row, p.before.schedule)) fail(STALE);
        const from = p.after.schedule.from < today ? today : p.after.schedule.from;
        // A task with days already finished is split; the split can only start after the task's first day, so start there.
        const start = from <= row.start_date ? core.addDays(row.start_date, 1) : from;
        try { plan = core.scheduleChange(row, p.after.schedule, from, data.task_occurrences, today); }
        catch (error) { if (start === from) throw error; plan = core.scheduleChange(row, p.after.schedule, start, data.task_occurrences, today); }
        own = data.task_occurrences.filter(o => o.task_id === row.id).map(o => ({ ...o })); // copies, taken before anything changes
      }
      stopIfCancelled(opts);
      const update = {};
      for (const k of keys) update[k] = p.after[k];
      if (kind === 'milestone' && 'status' in update) update.completed_at = update.status === 'completed' ? new Date().toISOString() : null;
      const fieldsBefore = Object.fromEntries(Object.keys(update).map(k => [k, row[k] ?? null]));
      if (Object.keys(update).length) {
        let q = client.from(table).update(update).eq('id', row.id).eq('user_id', uid);
        for (const k of keys) if (k !== 'scheduled_time') q = match(q, k, row[k] ?? null);
        const { data: rows, error } = await q.select('id');
        if (error) fail(error.message);
        one(rows, STALE);
      }
      let created = null;
      if (plan && plan.kind !== 'none') {
        if (plan.newTask) Object.assign(plan.newTask, { title: update.title ?? row.title, description: ('description' in update ? update.description : row.description) ?? null, milestone_id: ('milestone_id' in update ? update.milestone_id : row.milestone_id) ?? null });
        try { created = await db.changeSchedule({ ...row, ...update }, plan); }
        catch (error) {
          if (Object.keys(update).length) await client.from(table).update(fieldsBefore).eq('id', row.id).eq('user_id', uid).then(() => {}, () => {});
          fail(`${error.message} Nothing was changed.`);
        }
      }
      const removed = plan ? own.filter(o => plan.removeIds.includes(o.id)) : [];
      const retimed = plan ? own.filter(o => (plan.retimeIds || []).includes(o.id)).map(o => ({ id: o.id, scheduled_time: o.scheduled_time ?? null })) : [];
      const taskAfter = plan ? { ...taskBefore, ...(plan.taskUpdate || {}), ...(plan.oldUpdate || {}) } : null;
      const before = { kind, fields: fieldsBefore, schedule: plan ? { task: taskBefore, ownIds: own.map(o => o.id), removed, retimed } : null };
      const after = { fields: update, schedule: plan ? { task: taskAfter, createdTaskId: created?.id || null } : null };
      const result = await logChange('edit_item', row.id, p.summary, before, after);
      return { ...result, firstDate: plan ? (plan.from || null) : null };
    }

    async function undoEdit(entry, data) {
      const b = entry.before_state, uid = db.user.id;
      const { row, fresh, created } = checkUndoEdit(entry, data);
      if (b.schedule) {
        if (created) await db.remove('tasks', created.id);
        const freshIds = fresh.map(o => o.id);
        for (let n = 0; n < freshIds.length; n += 200) {
          const { error } = await client.from('task_occurrences').delete().in('id', freshIds.slice(n, n + 200)).eq('user_id', uid).in('status', ['pending', 'missed']);
          if (error) fail(error.message);
        }
        const t = b.schedule.task;
        const { error: taskError } = await client.from('tasks').update({ recurrence_type: t.recurrence_type, interval_days: t.interval_days, days_of_week: t.days_of_week, scheduled_time: t.scheduled_time, end_date: t.end_date }).eq('id', row.id).eq('user_id', uid);
        if (taskError) fail(taskError.message);
        const back = b.schedule.removed || [];
        for (let n = 0; n < back.length; n += 200) {
          const { error } = await client.from('task_occurrences').upsert(back.slice(n, n + 200), { onConflict: 'id' });
          if (error) fail(`${error.message} Part of the schedule may not be back; please check this task.`);
        }
        for (const r of b.schedule.retimed || []) await client.from('task_occurrences').update({ scheduled_time: r.scheduled_time }).eq('id', r.id).eq('user_id', uid).eq('status', 'pending');
      }
      if (Object.keys(b.fields || {}).length) {
        const { error } = await client.from(EDIT_TABLE[b.kind]).update(b.fields).eq('id', row.id).eq('user_id', uid);
        if (error) fail(error.message);
      }
    }

    async function logChange(action, targetId, summary, before, after) {
      const { data: entry, error } = await logRows().insert({ user_id: db.user.id, action, target_id: targetId, summary: String(summary).slice(0, 300), before_state: before, after_state: after }).select().single();
      return error ? { entry: null, warning: 'The change was applied, but it could not be logged, so Undo is not available.' } : { entry };
    }

    // selection: { includeNote } from the review popup. Without a new note, the existing note is kept.
    async function applyCheckin(p, selection, { goal, record }) {
      const uid = db.user.id, date = p.target.checkin_date;
      const useNote = Boolean(p.after.note) && selection?.includeNote !== false;
      const note = useNote ? p.after.note : (p.before.note ?? null);
      if (record) {
        const q = client.from('avoidance_checkins').update({ status: p.after.status, note }).eq('goal_id', goal.id).eq('checkin_date', date).eq('user_id', uid).eq('status', p.before.status);
        const { data: rows, error } = await match(q, 'note', p.before.note ?? null).select('id');
        if (error) fail(error.message);
        one(rows, 'This check-in changed while saving, so nothing was saved.');
      } else {
        const { error } = await client.from('avoidance_checkins').insert({ goal_id: goal.id, user_id: uid, checkin_date: date, status: p.after.status, note }).select('id');
        if (error) fail(`${error.message} Nothing was saved.`);
      }
      const stamp = (status, n) => ({ checkin_date: date, status, note: n });
      const result = await logChange('log_checkin', goal.id, p.summary, stamp(p.before.status ?? null, p.before.note ?? null), stamp(p.after.status, note));
      return { ...result, firstDate: date };
    }

    async function applyTaskStatus(p, { occ }) {
      const done = p.after.status === 'completed';
      const q = client.from('task_occurrences').update({ status: p.after.status, completed_at: done ? new Date().toISOString() : null }).eq('id', occ.id).eq('user_id', db.user.id).eq('status', p.before.status);
      const { data: rows, error } = await match(q, 'scheduled_date', p.before.scheduled_date).select('id');
      if (error) fail(error.message);
      one(rows, STALE);
      const result = await logChange('set_task_status', occ.id, p.summary,
        { status: p.before.status, scheduled_date: occ.scheduled_date }, { status: p.after.status, scheduled_date: occ.scheduled_date });
      return { ...result, firstDate: occ.scheduled_date };
    }

    // The copy is logged first; if that fails, nothing is deleted. If the delete then fails, the log entry is marked as not done.
    async function applyDelete(p) {
      const kind = DELETE_KIND[p.action], uid = db.user.id;
      const data = await db.read();
      const scope = deletionScope(kind, p.target.id, data);
      if (!scope.item) fail('That item no longer exists. Nothing was deleted.');
      if (scope.item.title !== p.before.title) fail(STALE);
      const { data: entry, error } = await logRows().insert({
        user_id: uid, action: p.action, target_id: p.target.id, summary: String(p.summary).slice(0, 300),
        before_state: { kind, rows: scope.rows, relink: scope.relink, counts: scope.counts }, after_state: { deleted: true },
      }).select().single();
      if (error || !entry) fail(`A copy for Undo couldn’t be saved, so nothing was deleted. ${error?.message || ''}`.trim());
      const { data: gone, error: delError } = await client.from(KIND_TABLE[kind]).delete().eq('id', p.target.id).eq('user_id', uid).select('id');
      if (delError || !gone || gone.length !== 1) {
        await logRows().update({ undone_at: new Date().toISOString(), summary: `Not deleted: ${p.summary}`.slice(0, 300), before_state: { cleared: true } }).eq('id', entry.id).eq('user_id', uid);
        fail(`${delError?.message || 'The item could not be deleted.'} Nothing was deleted.`);
      }
      return { entry };
    }

    // Restores the saved rows with their original ids, parents first. If any insert fails, what was restored is removed again.
    async function restoreDeleted(entry, data) {
      const b = checkUndoDelete(entry, data), uid = db.user.id;
      const rows = { ...b.rows };
      if (b.kind === 'task') rows.tasks = rows.tasks.map(t => (t.milestone_id && !(data.milestones || []).some(m => m.id === t.milestone_id) ? { ...t, milestone_id: null } : t));
      try {
        for (const table of RESTORE_ORDER) {
          const list = rows[table] || [];
          for (let i = 0; i < list.length; i += 200) {
            const { error } = await client.from(table).insert(list.slice(i, i + 200));
            if (error) throw new Error(error.message);
          }
        }
      } catch (error) {
        try { await client.from(KIND_TABLE[b.kind]).delete().eq('id', entry.target_id).eq('user_id', uid); } catch { /* reported below */ }
        fail(`Undo couldn’t finish (${error.message}), so nothing was restored.`);
      }
      if (b.kind === 'milestone' && b.relink?.length) {
        await client.from('tasks').update({ milestone_id: entry.target_id }).in('id', b.relink).eq('user_id', uid).is('milestone_id', null);
      }
    }

    // opts.guard (voice mode): checked right before the first write, after every wait. If it returns false, nothing is
    // written and the error carries cancelled: true (the voice session ended or the user stopped or talked over Orion).
    async function apply(p, selection, opts = {}) {
      await preflight(); // never change data if the change could not be logged for Undo
      if (isDeleteAction(p.action)) return applyDelete(p);
      if (isDraft(p.action)) return applyDraft(p, selection, opts);
      if (p.action === 'bulk_change') return applyBulk(p, selection, opts);
      if (p.action === 'edit_item') return applyEdit(p, opts);
      const data = await db.read();
      const rows = checkApply(p, data, { core, timezone: db.timezone });
      stopIfCancelled(opts);
      const uid = db.user.id;
      if (p.action === 'log_checkin') return applyCheckin(p, selection, rows);
      if (p.action === 'set_task_status') return applyTaskStatus(p, rows);
      if (p.action === 'move_occurrence') {
        let q = client.from('task_occurrences').update({ scheduled_date: p.after.scheduled_date, scheduled_time: p.after.scheduled_time || null, status: p.after.scheduled_date < core.today(db.timezone) ? 'missed' : 'pending', completed_at: null }).eq('id', rows.occ.id).eq('user_id', uid).eq('status', p.before.status);
        q = match(q, 'scheduled_date', p.before.scheduled_date);
        const { data: updated, error } = await q.select('id');
        if (error) fail(error.message);
        one(updated, STALE);
      } else if (p.action === 'change_goal_target_date') {
        const q = match(client.from('goals').update({ target_date: p.after.target_date }).eq('id', rows.goal.id).eq('user_id', uid), 'target_date', p.before.target_date || null);
        const { data: updated, error } = await q.select('id');
        if (error) fail(error.message);
        one(updated, STALE);
      } else {
        await db.transition(rows.goal.id, p.after.status);
      }
      const targetId = p.action === 'move_occurrence' ? p.target.occurrence_id : p.target.goal_id;
      const { data: entry, error } = await logRows().insert({
        user_id: uid, action: p.action, target_id: targetId, summary: String(p.summary).slice(0, 300),
        before_state: p.before, after_state: p.after,
      }).select().single();
      // The change is already saved; if only the log failed, say so plainly.
      return error ? { entry: null, warning: 'The change was applied, but it could not be logged, so Undo is not available.' } : { entry };
    }

    // opts.guard (voice mode): checked after the reads, right before the first write.
    async function undo(entry, opts) {
      const data = await db.read();
      checkUndo(entry, data);
      stopIfCancelled(opts);
      if (isDraft(entry.action)) await undoDraft(entry, data);
      else if (entry.action === 'bulk_change') await undoBulk(entry, data);
      else if (entry.action === 'edit_item') await undoEdit(entry, data);
      else if (isDeleteAction(entry.action)) await restoreDeleted(entry, data);
      else await revert(entry, data);
      const undoneAt = new Date().toISOString();
      // A restored deletion no longer needs its saved copy.
      const changes = isDeleteAction(entry.action) ? { undone_at: undoneAt, before_state: { cleared: true } } : { undone_at: undoneAt };
      const { error } = await logRows().update(changes).eq('id', entry.id).eq('user_id', db.user.id).is('undone_at', null);
      entry.undone_at = undoneAt;
      return error ? { warning: 'The change was undone, but the log could not be updated.' } : {};
    }

    return { apply, undo };
  }

  return { create, checkApply, checkUndo, chosenItems, deletionScope, isDeleteAction, DELETE_ACTIONS: Object.keys(DELETE_KIND), UNDO_HOURS, SETUP_MESSAGE };
});
