/* Points and ranks. Pure rules, shared by the app and Node tests.
   Points are always worked out from what is saved in the planner (nothing extra is stored, so they cannot drift or be
   edited): every completed task, kept check-in, reached milestone and finished goal is worth a fixed amount. Undoing a
   completion takes its points back. The rank is simply how many points there are. */
(function (root) {
  'use strict';
  const POINTS = { task: 10, checkin_clean: 10, checkin_hard: 6, milestone: 40, goal: 150 };
  // [name, points needed]. Early ranks come quickly; later ones take sustained effort.
  const RANKS = [['Starter', 0], ['Mover', 100], ['Builder', 300], ['Achiever', 700], ['Pro', 1500], ['Master', 3000], ['Legend', 6000]];
  // Each rank's look (colour and icon in style.css and app.js), a small journey: a seed sprouts, starts moving, builds,
  // reaches the summit, catches fire, is crowned, and becomes a legend.
  const KEYS = ['starter', 'mover', 'builder', 'achiever', 'pro', 'master', 'legend'];

  // data: { goals, milestones, tasks, task_occurrences, avoidance_checkins }.
  // Returns { points, tasks, checkins, milestones, goals } (the counts behind the total).
  function total(data) {
    const taskIds = new Set((data.tasks || []).map((t) => t.id));
    const goals = data.goals || [], goalIds = new Set(goals.map((g) => g.id));
    const avoidance = new Set(goals.filter((g) => g.goal_type === 'avoidance').map((g) => g.id));
    const tasks = (data.task_occurrences || []).filter((o) => o.status === 'completed' && taskIds.has(o.task_id)).length;
    let clean = 0, hard = 0;
    for (const c of data.avoidance_checkins || []) {
      if (!avoidance.has(c.goal_id)) continue;
      if (c.status === 'clean') clean++; else if (c.status === 'difficult_day') hard++;
    }
    const milestones = (data.milestones || []).filter((m) => m.status === 'completed' && goalIds.has(m.goal_id)).length;
    const finished = goals.filter((g) => g.status === 'completed').length;
    const points = tasks * POINTS.task + clean * POINTS.checkin_clean + hard * POINTS.checkin_hard + milestones * POINTS.milestone + finished * POINTS.goal;
    return { points, tasks, checkins: clean + hard, milestones, goals: finished };
  }

  // Returns { index, name, floor, next: { name, at } | null, toNext, progress (0..1 toward the next rank) }.
  function rank(points) {
    const p = Math.max(0, Math.floor(Number(points) || 0));
    let index = 0;
    for (let i = 0; i < RANKS.length; i++) if (p >= RANKS[i][1]) index = i;
    const floor = RANKS[index][1], up = RANKS[index + 1] || null;
    return { index, key: KEYS[index], name: RANKS[index][0], floor, next: up ? { name: up[0], at: up[1] } : null, toNext: up ? up[1] - p : 0, progress: up ? (p - floor) / (up[1] - floor) : 1 };
  }

  const api = { POINTS, RANKS, KEYS, total, rank };
  root.PlannerRank = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
