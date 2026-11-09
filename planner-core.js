/* Pure calendar and scoring rules; shared by the app and Node tests. */
(function (root) {
  'use strict';
  const DAY = 86400000;
  function parseDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw new Error('A valid date is required.');
    const ms = Date.parse(value + 'T00:00:00Z');
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new Error('Invalid date.');
    return ms;
  }
  function dateAt(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function addDays(date, count) { return dateAt(parseDate(date) + count * DAY); }
  function daysBetween(a, b) { return Math.round((parseDate(b) - parseDate(a)) / DAY); }
  function localDate(instant, timezone) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
    const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }
  function today(timezone, now = Date.now()) { return localDate(now, timezone); }
  function dateLabel(date, options = {}) {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...options }).format(new Date(parseDate(date)));
  }
  function weekStart(date) { return addDays(date, -((new Date(parseDate(date)).getUTCDay() + 6) % 7)); }
  function monthGrid(date) {
    const start = weekStart(date.slice(0, 7) + '-01');
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }
  function shiftMonth(date, count) {
    const d = new Date(parseDate(date));
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + count);
    return dateAt(d.getTime());
  }
  // Pause columns store plain local dates (YYYY-MM-DD); keep those as they are and only convert full timestamps.
  function periodDate(value, timezone) { return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : localDate(value, timezone); }
  // Entire local calendar days are excluded: pause date inclusive, resume date exclusive.
  // A pause and resume on the same local date excludes no whole day.
  function pausedOn(date, periods, timezone) {
    return periods.some(p => date >= periodDate(p.paused_at, timezone) && (!p.resumed_at || date < periodDate(p.resumed_at, timezone)));
  }
  function recurrence(task, through) {
    parseDate(task.start_date); parseDate(through);
    const end = task.end_date && task.end_date < through ? task.end_date : through;
    const span = daysBetween(task.start_date, end);
    if (span < 0) return [];
    if (span > 36600) throw new Error('This schedule spans more than 100 years. Please use a more recent start date.');
    const type = task.recurrence_type;
    if (!['once', 'daily', 'every_n_days', 'weekly'].includes(type)) throw new Error('Unknown recurrence type.');
    if (type === 'every_n_days' && (!Number.isInteger(task.interval_days) || task.interval_days < 1)) throw new Error('Repeat interval must be a positive whole number.');
    const weekdays = new Set(task.days_of_week || []);
    if (type === 'weekly' && (!weekdays.size || [...weekdays].some(d => !Number.isInteger(d) || d < 0 || d > 6))) throw new Error('Choose valid weekdays.');
    const out = [];
    let sequence = 0;
    for (let offset = 0; offset <= span; offset++) {
      const date = addDays(task.start_date, offset);
      const matches = type === 'once' ? offset === 0 : type === 'daily' ? true : type === 'every_n_days' ? offset % task.interval_days === 0 : weekdays.has(new Date(parseDate(date)).getUTCDay());
      if (matches) out.push({ sequence_number: sequence++, scheduled_date: date });
      if (type === 'once') break;
    }
    return out;
  }
  function avoidanceDays(goal, checkins, periods, timezone, endDate) {
    if (!goal.start_date) throw new Error(`Set a tracking start date for “${goal.title}”.`);
    const span = daysBetween(goal.start_date, endDate);
    if (span > 36600) throw new Error('Tracking history cannot exceed 100 years.');
    const byDate = new Map(checkins.map(c => [c.checkin_date, c]));
    const result = [];
    for (let i = 0; i <= span; i++) {
      const date = addDays(goal.start_date, i);
      const existing = byDate.get(date);
      const paused = pausedOn(date, periods, timezone);
      // Existing real check-ins remain visible on paused days but are excluded from score.
      result.push({ checkin_date: date, status: paused ? 'paused' : existing?.status || (date < endDate ? 'missed' : 'unlogged'), note: existing?.note || '', record: existing || null });
    }
    return result;
  }
  function scoreDays(days) {
    const deltas = { clean: 2, difficult_day: 1, relapse: -10, missed: -5 };
    let score = 50, current = 0, longest = 0, successful = 0;
    for (const day of days) {
      if (!(day.status in deltas)) continue;
      score = Math.max(0, Math.min(100, score + deltas[day.status]));
      if (day.status === 'clean' || day.status === 'difficult_day') {
        current++; successful++; longest = Math.max(longest, current);
      } else current = 0;
    }
    return { score, current, longest, successful };
  }
  function occurrenceDue(occ, todayDate) { return occ.scheduled_date < todayDate; }
  function progress(milestones) {
    const total = milestones.length, completed = milestones.filter(m => m.status === 'completed').length;
    return { total, completed, percent: total ? Math.round(completed / total * 100) : null };
  }
  // Works out what changing a task's schedule from a given date means, without writing anything.
  // Recurrence days are numbered from the start date, so a new pattern cannot be applied in place
  // without breaking those numbers: a pattern change splits the task (old part ends, new task starts).
  // Time-only and end-date-only changes are made in place. Days the user moved, noted or finished are never removed.
  function timeKey(value) { return value ? String(value).slice(0, 5) : null; }
  function weekdayKey(days) { return JSON.stringify([...new Set(days || [])].sort((a, b) => a - b)); }
  function scheduleChange(task, next, from, occurrences, todayDate) {
    parseDate(from);
    if (from < todayDate) throw new Error('Choose today or a later date for the change.');
    const type = next.recurrence_type;
    const interval = type === 'every_n_days' ? next.interval_days : null;
    const days = type === 'weekly' ? JSON.parse(weekdayKey(next.days_of_week)) : null;
    const end = type === 'once' ? null : (next.end_date || null);
    const time = timeKey(next.scheduled_time);
    recurrence({ recurrence_type: type, interval_days: interval, days_of_week: days, start_date: from, end_date: null }, from); // validates the new pattern
    if (end) { parseDate(end); if (end < todayDate) throw new Error('The end date can’t be in the past.'); }
    const patternChanged = type !== task.recurrence_type || (type === 'every_n_days' && interval !== task.interval_days) || (type === 'weekly' && weekdayKey(days) !== weekdayKey(task.days_of_week));
    const timeChanged = time !== timeKey(task.scheduled_time);
    const endChanged = end !== (task.end_date || null);
    if (!patternChanged && !timeChanged && !endChanged) return { kind: 'none' };

    const own = occurrences.filter(o => o.task_id === task.id);
    const through = own.reduce((max, o) => (o.scheduled_date > max ? o.scheduled_date : max), task.start_date);
    const expected = new Map(recurrence(task, through).map(x => [x.sequence_number, x.scheduled_date]));
    // Untouched: still pending, on its original day and time, with no note.
    const untouched = o => o.status === 'pending' && expected.get(o.sequence_number) === o.scheduled_date && timeKey(o.scheduled_time) === timeKey(task.scheduled_time) && !o.note;
    const ids = list => list.map(o => o.id);
    const keptMoved = own.filter(o => o.status === 'pending' && o.scheduled_date >= from && !untouched(o)).length;
    const fields = { recurrence_type: type, interval_days: interval, days_of_week: days, end_date: end, scheduled_time: time };

    if (patternChanged) {
      if (end && end < from) throw new Error('The end date must be on or after the date the change starts.');
      // Not started yet and nothing touched: the schedule can simply be replaced.
      if (task.start_date >= from && own.every(untouched)) {
        if (end && end < task.start_date) throw new Error('The end date can’t be before the task starts.');
        return { kind: 'replace', taskUpdate: fields, removeIds: ids(own), retimeIds: [], keptMoved: 0, from };
      }
      // The old part must end on or after its own start date (a database rule), so a split needs a later date.
      if (from <= task.start_date) throw new Error(`This task starts on ${dateLabel(task.start_date, { year: 'numeric' })} and some of its days were already changed by hand. Choose a date after that for the change.`);
      return {
        kind: 'split', from, keptMoved,
        oldUpdate: { end_date: addDays(from, -1) },
        newTask: { title: task.title, description: task.description ?? null, milestone_id: task.milestone_id ?? null, goal_id: task.goal_id, status: 'active', start_date: from, ...fields },
        removeIds: ids(own.filter(o => o.scheduled_date >= from && untouched(o))), retimeIds: [],
      };
    }
    if (end && end < task.start_date) throw new Error('The end date can’t be before the task starts.');
    const removed = endChanged && end ? own.filter(o => o.scheduled_date > end && untouched(o)) : [];
    const gone = new Set(ids(removed));
    const taskUpdate = {};
    if (timeChanged) taskUpdate.scheduled_time = time;
    if (endChanged) taskUpdate.end_date = end;
    const retime = timeChanged ? own.filter(o => o.scheduled_date >= from && untouched(o) && !gone.has(o.id)) : [];
    return { kind: 'inplace', from, keptMoved, taskUpdate, timeChanged, endChanged, removeIds: ids(removed), retimeIds: ids(retime) };
  }
  const api = { DAY, parseDate, dateAt, addDays, daysBetween, localDate, today, dateLabel, weekStart, monthGrid, shiftMonth, pausedOn, recurrence, avoidanceDays, scoreDays, occurrenceDue, progress, scheduleChange };
  root.PlannerCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
