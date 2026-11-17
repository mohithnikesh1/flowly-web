// The engagement tier rules: who sees the steady, building and fresh-start looks.
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../planner-core.js'), T = require('../planner-tier.js');

const TODAY = '2026-11-16', TZ = 'UTC';
const day = (ago) => C.addDays(TODAY, -ago);
const goal = (extra = {}) => ({ id: 'g1', status: 'active', goal_type: 'pursuit', start_date: day(40), created_at: day(40) + 'T10:00:00Z', ...extra });
const task = { id: 't1', goal_id: 'g1', status: 'active' };
// A daily task over the last 14 days: completed on the listed "days ago", missed on the others (today is still pending).
function daily(doneAgo, extra = {}) {
  const occ = [];
  for (let n = 13; n >= 0; n--) {
    const completed = doneAgo.includes(n);
    occ.push({ id: 'o' + n, task_id: 't1', scheduled_date: day(n), status: completed ? 'completed' : n === 0 ? 'pending' : 'missed', completed_at: completed ? day(n) + 'T12:00:00Z' : null });
  }
  return { goals: [goal()], tasks: [task], task_occurrences: occ, avoidance_checkins: [], goal_pause_periods: [], ...extra };
}
const tier = (d) => T.classify(d, TODAY, TZ).tier;

test('no goals, nothing asked yet, or a young account with little history is "new"', () => {
  assert.equal(tier({ goals: [], tasks: [], task_occurrences: [], avoidance_checkins: [] }), 'new');
  assert.equal(tier({ goals: [goal()], tasks: [], task_occurrences: [], avoidance_checkins: [] }), 'new'); // a goal with no tasks
  const young = { goals: [goal({ created_at: day(1) + 'T10:00:00Z' })], tasks: [task], avoidance_checkins: [], task_occurrences: [{ id: 'a', task_id: 't1', scheduled_date: day(1), status: 'missed' }, { id: 'b', task_id: 't1', scheduled_date: TODAY, status: 'pending' }] };
  assert.equal(tier(young), 'new');
  assert.equal(tier({ ...daily([0, 1, 2]), goals: [goal({ status: 'abandoned' })] }), 'new'); // only archived goals
});

test('keeping up on most days, and recently, is "steady"', () => {
  const r = T.classify(daily([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), TODAY, TZ);
  assert.equal(r.tier, 'steady'); assert.equal(r.met, 10); assert.equal(r.eligible, 14); assert.equal(r.missedSince, 0); assert.equal(r.streak, 10);
  // Today not done yet is "open", not a miss: 10 of the 13 days so far.
  const open = T.classify(daily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), TODAY, TZ);
  assert.equal(open.tier, 'steady'); assert.equal(open.eligible, 13); assert.equal(open.days.at(-1).state, 'open');
  // One slip yesterday is still steady; under 70% is not.
  assert.equal(tier(daily([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])), 'steady');
  assert.equal(tier(daily([0, 1, 2, 3, 4, 5, 6, 7, 8])), 'building');
});

test('three missed days in a row, or very little done, is "restart"', () => {
  assert.equal(tier(daily([])), 'restart');
  assert.equal(tier(daily([4, 5, 6, 7, 8, 9, 10, 11, 12, 13])), 'restart'); // was steady, then stopped (days 3, 2, 1 missed)
  assert.equal(tier(daily([0, 9, 13])), 'restart');                          // back today, but 3 of 14
  assert.equal(tier(daily([3, 5, 6, 8, 9, 11])), 'building');                 // two missed days is not yet a restart
});

test('in between is "building"', () => {
  assert.equal(tier(daily([0, 2, 4, 6, 8, 10])), 'building');
  assert.equal(tier(daily([2, 3, 5, 7, 9])), 'building');
});

test('a reliable once-a-week plan is steady, not lapsed', () => {
  const weekly = (statuses) => ({ goals: [goal()], tasks: [task], avoidance_checkins: [], goal_pause_periods: [],
    task_occurrences: statuses.map((status, i) => ({ id: 'w' + i, task_id: 't1', scheduled_date: day(3 + 7 * i), status, completed_at: status === 'completed' ? day(3 + 7 * i) + 'T09:00:00Z' : null })) });
  const r = T.classify(weekly(['completed', 'completed', 'completed', 'completed']), TODAY, TZ);
  assert.equal(r.window, 28); assert.equal(r.eligible, 4); assert.equal(r.tier, 'steady');
  assert.equal(tier(weekly(['missed', 'missed', 'missed', 'completed'])), 'restart');
  assert.equal(tier(weekly(['completed', 'missed', 'completed', 'missed'])), 'building');
});

test('paused days, skipped tasks, paused goals and ended tasks are not held against anyone', () => {
  // Done for 5 days, then the goal was paused 8 days ago and resumed yesterday; today is still open.
  const d = daily([9, 10, 11, 12, 13], { goal_pause_periods: [{ goal_id: 'g1', paused_at: day(8), resumed_at: day(1) }] });
  const r = T.classify(d, TODAY, TZ);
  assert.equal(r.missedSince <= 1, true); assert.equal(r.tier, 'steady');
  assert.deepEqual(r.days.slice(6, 12).map(x => x.state), ['free', 'free', 'free', 'free', 'free', 'free']);
  // Skipped on purpose is not a miss.
  const skipped = daily([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  skipped.task_occurrences.filter(o => o.status === 'missed').forEach(o => { o.status = 'skipped'; });
  assert.equal(T.classify(skipped, TODAY, TZ).eligible, 10);
  // A paused goal asks for nothing.
  assert.equal(tier({ ...daily([]), goals: [goal({ status: 'paused' })] }), 'new');
});

test('check-ins: kept days are met, a logged lapse is showing up, an automatic "missed" row is a miss', () => {
  const avoid = (status) => ({ goals: [goal({ goal_type: 'avoidance', start_date: day(20) })], tasks: [], task_occurrences: [], goal_pause_periods: [],
    avoidance_checkins: Array.from({ length: 13 }, (_, i) => ({ goal_id: 'g1', checkin_date: day(i + 1), status })) });
  assert.equal(tier(avoid('clean')), 'steady');
  assert.equal(tier(avoid('difficult_day')), 'steady');
  const lapses = T.classify(avoid('relapse'), TODAY, TZ);
  assert.equal(lapses.tier, 'building'); // showing up every day, but not "doing well": never told so, never treated as gone
  assert.equal(lapses.showed, 13); assert.equal(lapses.met, 0); assert.equal(lapses.streak, 13);
  assert.equal(tier(avoid('missed')), 'restart');
  assert.equal(T.classify(avoid('clean'), TODAY, TZ).days.at(-2).kept, 1);
  // A check-in before the goal's start date is ignored.
  const early = avoid('clean'); early.goals[0].start_date = day(2);
  assert.equal(T.classify(early, TODAY, TZ).eligible, 2);
});

test('mixed days: one ticked task does not hide a lapse or a pile of missed work', () => {
  // Every day: the daily task is done, but a lapse is logged on the avoidance goal. Showing up, not "doing well".
  const mixed = daily([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  mixed.goals.push({ id: 'g2', status: 'active', goal_type: 'avoidance', start_date: day(30), created_at: day(30) + 'T10:00:00Z' });
  mixed.avoidance_checkins = Array.from({ length: 14 }, (_, i) => ({ goal_id: 'g2', checkin_date: day(i), status: 'relapse' }));
  const r = T.classify(mixed, TODAY, TZ);
  assert.equal(r.met, 0); assert.equal(r.showed, 14); assert.equal(r.tier, 'building');
  // Task done and check-in kept: steady.
  mixed.avoidance_checkins.forEach(c => { c.status = 'clean'; });
  assert.equal(tier(mixed), 'steady');
  // One of four daily tasks done each day (a quarter of what was asked): showed up, not kept.
  const pile = daily([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  for (const extra of ['t2', 't3', 't4']) { pile.tasks.push({ id: extra, goal_id: 'g1', status: 'active' }); for (let n = 13; n >= 1; n--) pile.task_occurrences.push({ id: extra + n, task_id: extra, scheduled_date: day(n), status: 'missed' }); }
  const p = T.classify(pile, TODAY, TZ);
  assert.equal(p.met, 0); assert.equal(p.showed, 13); assert.equal(p.tier, 'building');
  // Half done counts as kept.
  pile.task_occurrences.filter(o => o.task_id === 't2').forEach(o => { o.status = 'completed'; });
  assert.equal(tier(pile), 'steady');
});

test('the chart counts work on the day it was done, in the saved timezone, once', () => {
  // Planned 30 days ago, finished today: one bar today, and it does not make today "met" for keeping up.
  const late = { goals: [goal()], tasks: [task], avoidance_checkins: [], task_occurrences: [{ id: 'o1', task_id: 't1', status: 'completed', scheduled_date: day(30), completed_at: TODAY + 'T09:00:00Z' }] };
  const r = T.classify(late, TODAY, TZ);
  assert.equal(r.days.at(-1).done, 1); assert.equal(r.days.reduce((n, d) => n + d.done, 0), 1); assert.equal(r.days.at(-1).state, 'free');
  // 02:00 UTC on the 16th is still the 15th in Chicago.
  const chicago = T.classify({ goals: [goal()], tasks: [task], avoidance_checkins: [], task_occurrences: [{ id: 'o1', task_id: 't1', status: 'completed', scheduled_date: '2026-11-15', completed_at: '2026-11-16T02:00:00Z' }] }, '2026-11-15', 'America/Chicago');
  assert.equal(chicago.days.at(-1).done, 1);
  // A row whose task is gone is ignored.
  assert.equal(T.classify({ goals: [goal()], tasks: [task], avoidance_checkins: [], task_occurrences: [{ id: 'o1', task_id: 'gone', status: 'completed', scheduled_date: TODAY }] }, TODAY, TZ).days.at(-1).done, 0);
});

test('the tier is kept for the day and worked out again the next day', () => {
  assert.deepEqual(T.settle(null, 'building', TODAY), { tier: 'building', store: { date: TODAY, tier: 'building' } });
  assert.deepEqual(T.settle({ date: TODAY, tier: 'restart' }, 'building', TODAY), { tier: 'restart', store: null });
  assert.deepEqual(T.settle({ date: '2026-11-15', tier: 'restart' }, 'building', TODAY), { tier: 'building', store: { date: TODAY, tier: 'building' } });
  assert.deepEqual(T.settle({ date: TODAY, tier: 'nonsense' }, 'steady', TODAY), { tier: 'steady', store: { date: TODAY, tier: 'steady' } });
  assert.equal(T.look('new'), 'restart'); assert.equal(T.look('steady'), 'steady');
});
