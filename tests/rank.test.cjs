// Points and ranks: worked out from the planner's own records.
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../planner-rank.js');

const data = (extra = {}) => ({
  goals: [{ id: 'g1', goal_type: 'pursuit', status: 'active' }, { id: 'g2', goal_type: 'avoidance', status: 'active' }],
  milestones: [], tasks: [{ id: 't1', goal_id: 'g1' }], task_occurrences: [], avoidance_checkins: [], ...extra,
});

test('nothing done is zero points and the first rank', () => {
  assert.deepEqual(R.total(data()), { points: 0, tasks: 0, checkins: 0, milestones: 0, goals: 0 });
  assert.deepEqual(R.total({}), { points: 0, tasks: 0, checkins: 0, milestones: 0, goals: 0 });
  const r = R.rank(0);
  assert.equal(r.name, 'Starter'); assert.equal(r.index, 0); assert.deepEqual(r.next, { name: 'Mover', at: 100 }); assert.equal(r.toNext, 100); assert.equal(r.progress, 0);
});

test('each kind of achievement is worth its fixed amount', () => {
  const d = data({
    task_occurrences: [{ task_id: 't1', status: 'completed' }, { task_id: 't1', status: 'completed' }, { task_id: 't1', status: 'pending' }, { task_id: 't1', status: 'skipped' }, { task_id: 't1', status: 'missed' }],
    avoidance_checkins: [{ goal_id: 'g2', status: 'clean' }, { goal_id: 'g2', status: 'difficult_day' }, { goal_id: 'g2', status: 'relapse' }, { goal_id: 'g2', status: 'missed' }],
    milestones: [{ goal_id: 'g1', status: 'completed' }, { goal_id: 'g1', status: 'pending' }],
  });
  d.goals.push({ id: 'g3', goal_type: 'pursuit', status: 'completed' });
  assert.deepEqual(R.total(d), { points: 2 * 10 + 10 + 6 + 40 + 150, tasks: 2, checkins: 2, milestones: 1, goals: 1 });
});

test('only real records count: rows of deleted tasks or goals, and check-ins on non-habit goals, are ignored', () => {
  const d = data({
    task_occurrences: [{ task_id: 'gone', status: 'completed' }],
    avoidance_checkins: [{ goal_id: 'g1', status: 'clean' }, { goal_id: 'gone', status: 'clean' }],
    milestones: [{ goal_id: 'gone', status: 'completed' }],
  });
  assert.equal(R.total(d).points, 0);
});

test('undoing a completion takes its points back', () => {
  const d = data({ task_occurrences: [{ task_id: 't1', status: 'completed' }] });
  assert.equal(R.total(d).points, 10);
  d.task_occurrences[0].status = 'pending';
  assert.equal(R.total(d).points, 0);
});

test('ranks: thresholds, progress toward the next one, and the top', () => {
  assert.equal(R.rank(99).name, 'Starter'); assert.equal(R.rank(100).name, 'Mover'); assert.equal(R.rank(299).name, 'Mover');
  const mid = R.rank(200);
  assert.equal(mid.name, 'Mover'); assert.equal(mid.floor, 100); assert.equal(mid.toNext, 100); assert.equal(mid.progress, 0.5); assert.deepEqual(mid.next, { name: 'Builder', at: 300 });
  assert.equal(R.KEYS.length, R.RANKS.length); assert.equal(R.rank(0).key, 'starter'); assert.equal(R.rank(3000).key, 'master');
  const top = R.rank(999999);
  assert.equal(top.name, 'Legend'); assert.equal(top.next, null); assert.equal(top.toNext, 0); assert.equal(top.progress, 1);
  // The ladder only goes up, and odd input never breaks it.
  for (let i = 1; i < R.RANKS.length; i++) assert.ok(R.RANKS[i][1] > R.RANKS[i - 1][1]);
  assert.equal(R.rank(-5).name, 'Starter'); assert.equal(R.rank('abc').name, 'Starter'); assert.equal(R.rank(150.9).toNext, 150);
});
