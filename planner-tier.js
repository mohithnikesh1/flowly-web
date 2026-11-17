/* How the person has been doing lately, worked out from their own planner data. Pure rules, shared by the app and Node tests.
   The tier only changes how Today is presented (tone, colour, what is asked first). It never changes or hides saved data.

   Only days that asked something of the person count ("eligible" days): a task was scheduled, or a check-in was due, for a
   goal that was active and not paused that day. So a reliable once-a-week plan is not mistaken for someone who stopped.
   Each eligible day is one of:
     met     at least half of what the day asked was done (tasks completed, check-ins kept clean or difficult) and no lapse was logged
     showed  something was done or logged (a lapse logged honestly is still showing up), but the day was not kept
     missed  nothing done and nothing logged
   "Steady" needs met days; "restart" is about not showing up. So one ticked task never hides a lapse or a pile of missed work.
   Today counts once something is done; until then it is "open" and is not held against anyone. */
(function (root) {
  'use strict';
  const C = root.PlannerCore || (typeof require === 'function' ? require('./planner-core.js') : null);
  const WINDOW = 14, WIDE_WINDOW = 28; // days looked at; the wide window is used when a plan asks for little (weekly tasks)
  const MIN_ELIGIBLE = 3;              // fewer eligible days than this: not enough to judge
  const NEW_DAYS = 7;                  // an account this young with too little history is simply "new"
  const STEADY_RATIO = 0.7, RESTART_RATIO = 0.3, RESTART_MISSES = 3;
  const TIERS = ['steady', 'building', 'restart', 'new'];
  const KEPT = ['clean', 'difficult_day'];

  function scan(data, today, timezone, length) {
    const goals = new Map((data.goals || []).map(g => [g.id, g]));
    const tasks = new Map((data.tasks || []).map(t => [t.id, t]));
    const periods = (goalId) => (data.goal_pause_periods || []).filter(p => p.goal_id === goalId);
    const counted = (goal, date) => Boolean(goal && goal.status === 'active' && !C.pausedOn(date, periods(goal.id), timezone));
    const from = C.addDays(today, -(length - 1));
    const byDay = new Map();
    for (let i = 0; i < length; i++) { const date = C.addDays(from, i); byDay.set(date, { date, asked: 0, good: 0, lapsed: false, done: 0, kept: 0 }); }
    for (const o of data.task_occurrences || []) {
      const task = tasks.get(o.task_id); if (!task) continue;
      const goal = goals.get(task.goal_id);
      // The chart counts work on the day it was actually done (one convention: the completion date).
      if (o.status === 'completed') { const doneOn = o.completed_at ? C.localDate(o.completed_at, timezone) : o.scheduled_date; const d = byDay.get(doneOn > today ? today : doneOn); if (d) d.done++; }
      // Keeping up is judged on the day the task was planned for.
      const day = byDay.get(o.scheduled_date);
      if (!day || o.status === 'skipped' || task.status !== 'active' || !counted(goal, o.scheduled_date)) continue;
      day.asked++;
      if (o.status === 'completed') day.good++;
    }
    const checkins = new Map((data.avoidance_checkins || []).map(c => [c.goal_id + '|' + c.checkin_date, c]));
    for (const goal of goals.values()) {
      if (goal.goal_type !== 'avoidance' || !goal.start_date) continue;
      for (const day of byDay.values()) {
        if (day.date < goal.start_date || !counted(goal, day.date)) continue;
        day.asked++;
        const record = checkins.get(goal.id + '|' + day.date);
        if (record && KEPT.includes(record.status)) { day.good++; day.kept++; }
        else if (record && record.status === 'relapse') day.lapsed = true;
      }
    }
    const days = Array.from(byDay.values()).map(d => ({
      date: d.date, done: d.done, kept: d.kept,
      state: !d.asked ? 'free' : (!d.lapsed && d.good * 2 >= d.asked) ? 'met' : (d.good || d.lapsed) ? 'showed' : d.date === today ? 'open' : 'missed',
    }));
    const judged = days.filter(d => d.state === 'met' || d.state === 'showed' || d.state === 'missed');
    let missedSince = 0;
    for (let i = judged.length - 1; i >= 0 && judged[i].state === 'missed'; i--) missedSince++;
    // Days in a row the person showed up, counting only days that asked something.
    let streak = 0;
    for (let i = judged.length - 1; i >= 0 && judged[i].state !== 'missed'; i--) streak++;
    return { days, eligible: judged.length, met: judged.filter(d => d.state === 'met').length, showed: judged.filter(d => d.state === 'showed').length, missedSince, streak, window: length };
  }

  // data: { goals, tasks, task_occurrences, avoidance_checkins, goal_pause_periods }, today: 'YYYY-MM-DD'.
  // Returns { tier, eligible, met, showed, missedSince, streak, window, days: the last 14 days, oldest first }.
  function classify(data, today, timezone) {
    const live = (data.goals || []).filter(g => g.status !== 'abandoned');
    let s = scan(data, today, timezone, WINDOW);
    const recent = s.days;
    if (s.eligible < MIN_ELIGIBLE) s = scan(data, today, timezone, WIDE_WINDOW);
    const firstDay = live.map(g => g.created_at ? C.localDate(g.created_at, timezone) : g.start_date).filter(Boolean).sort()[0] || today;
    const age = C.daysBetween(firstDay, today);
    let tier;
    if (!live.length || s.eligible === 0 || (s.eligible < MIN_ELIGIBLE && age < NEW_DAYS)) tier = 'new';
    else if (s.met / s.eligible >= STEADY_RATIO && s.missedSince <= 1) tier = 'steady';
    else if ((s.met + s.showed) / s.eligible < RESTART_RATIO || s.missedSince >= RESTART_MISSES) tier = 'restart';
    else tier = 'building';
    return { tier, eligible: s.eligible, met: s.met, showed: s.showed, missedSince: s.missedSince, streak: s.streak, window: s.window, days: recent };
  }

  // The tier is kept for the whole local day, so the page does not change its look half-way through a visit.
  // stored: { date, tier } or null. Returns { tier, store } where store is what to save (or null when unchanged).
  function settle(stored, computed, today) {
    if (stored && stored.date === today && TIERS.includes(stored.tier)) return { tier: stored.tier, store: null };
    return { tier: computed, store: { date: today, tier: computed } };
  }

  // 'new' looks like 'restart' (a gentle start); the wording differs.
  function look(tier) { return tier === 'new' ? 'restart' : tier; }

  const api = { classify, settle, look, TIERS, WINDOW, WIDE_WINDOW, MIN_ELIGIBLE, STEADY_RATIO, RESTART_RATIO, RESTART_MISSES };
  root.PlannerTier = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
