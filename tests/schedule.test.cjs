// Editing a repeating task's schedule: the pure plan (PlannerCore.scheduleChange) and applying it (PlannerData.changeSchedule).
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const { setup } = require('./mock-api.cjs');

const TODAY = '2026-09-21'; // a Monday
const daily = { id: 't1', goal_id: 'g1', title: 'Gym', description: null, milestone_id: null, status: 'active', recurrence_type: 'daily', interval_days: null, days_of_week: null, start_date: '2026-09-14', end_date: null, scheduled_time: '07:00:00' };
// Occurrences generated as the planner would, through Sep 30.
const occurrencesFor = (task, through = '2026-09-30') => C.recurrence(task, through).map(x => ({
  id: `o${x.sequence_number}`, task_id: task.id, user_id: 'user1', sequence_number: x.sequence_number, scheduled_date: x.scheduled_date,
  scheduled_time: task.scheduled_time, status: x.scheduled_date < TODAY ? 'completed' : 'pending', note: null,
}));
const next = (extra) => ({ recurrence_type: 'daily', interval_days: null, days_of_week: null, end_date: null, scheduled_time: '07:00', ...extra });

test('no schedule change is reported as none', () => {
  assert.equal(C.scheduleChange(daily, next(), TODAY, occurrencesFor(daily), TODAY).kind, 'none');
});

test('a pattern change splits: the old schedule ends the day before, untouched future days go, history stays', () => {
  const occ = occurrencesFor(daily);
  occ.find(o => o.scheduled_date === '2026-09-24').scheduled_date = '2026-09-26'; // moved by hand
  occ.find(o => o.scheduled_date === '2026-09-25').note = 'Bring towel';          // has a note
  occ.find(o => o.scheduled_date === '2026-09-23').status = 'completed';           // done early
  const plan = C.scheduleChange(daily, next({ recurrence_type: 'weekly', days_of_week: [5, 1, 3, 3] }), '2026-09-22', occ, TODAY);
  assert.equal(plan.kind, 'split');
  assert.deepEqual(plan.oldUpdate, { end_date: '2026-09-21' });
  assert.deepEqual(plan.newTask.days_of_week, [1, 3, 5]);
  assert.equal(plan.newTask.start_date, '2026-09-22');
  assert.equal(plan.newTask.scheduled_time, '07:00');
  const removed = occ.filter(o => plan.removeIds.includes(o.id)).map(o => o.scheduled_date);
  // Sep 26 appears because its own original day is untouched; the day moved onto Sep 26 is a different occurrence and stays.
  assert.deepEqual(removed, ['2026-09-22', '2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30']);
  assert.ok(!plan.removeIds.includes(occ.find(o => o.sequence_number === 10).id), 'the hand-moved day is kept');
  assert.ok(!plan.removeIds.includes(occ.find(o => o.note).id), 'the noted day is kept');
  assert.equal(plan.keptMoved, 2, 'the moved day and the noted day are kept');
  assert.ok(!plan.removeIds.some(id => occ.find(o => o.id === id).scheduled_date < '2026-09-22'), 'nothing before the change is removed');
});

test('a task that has not started and was never touched has its schedule replaced instead of split', () => {
  const future = { ...daily, start_date: '2026-09-25' };
  const plan = C.scheduleChange(future, next({ recurrence_type: 'every_n_days', interval_days: 2 }), TODAY, occurrencesFor(future), TODAY);
  assert.equal(plan.kind, 'replace');
  assert.equal(plan.taskUpdate.interval_days, 2);
  assert.equal(plan.removeIds.length, 6);
});

test('a task that has not started but has a hand-changed day needs a later date, so the old part never ends before it starts', () => {
  const future = { ...daily, start_date: '2026-09-25' };
  const occ = occurrencesFor(future);
  occ[1].note = 'Moved gym bag';
  assert.throws(() => C.scheduleChange(future, next({ recurrence_type: 'weekly', days_of_week: [1] }), TODAY, occ, TODAY), /Choose a date after that/);
  const later = C.scheduleChange(future, next({ recurrence_type: 'weekly', days_of_week: [1] }), '2026-09-27', occ, TODAY);
  assert.equal(later.kind, 'split');
  assert.ok(later.oldUpdate.end_date >= future.start_date);
  assert.throws(() => C.scheduleChange(future, next({ recurrence_type: 'every_n_days', interval_days: 2, end_date: '2026-09-23' }), TODAY, occurrencesFor(future), TODAY), /before the task starts/);
});

test('a time-only change is made in place and retimes only untouched days from the chosen date', () => {
  const occ = occurrencesFor(daily);
  occ.find(o => o.scheduled_date === '2026-09-28').scheduled_time = '09:30:00'; // moved by hand
  const plan = C.scheduleChange(daily, next({ scheduled_time: '18:00' }), '2026-09-25', occ, TODAY);
  assert.equal(plan.kind, 'inplace');
  assert.deepEqual(plan.taskUpdate, { scheduled_time: '18:00' });
  assert.deepEqual(occ.filter(o => plan.retimeIds.includes(o.id)).map(o => o.scheduled_date), ['2026-09-25', '2026-09-26', '2026-09-27', '2026-09-29', '2026-09-30']);
  assert.equal(plan.removeIds.length, 0);
});

test('shortening the end date removes untouched days after it; removing the end date removes nothing', () => {
  const shorter = C.scheduleChange(daily, next({ end_date: '2026-09-27' }), TODAY, occurrencesFor(daily), TODAY);
  assert.deepEqual(shorter.taskUpdate, { end_date: '2026-09-27' });
  assert.equal(shorter.removeIds.length, 3);
  const open = C.scheduleChange({ ...daily, end_date: '2026-09-27' }, next(), TODAY, occurrencesFor({ ...daily, end_date: '2026-09-27' }), TODAY);
  assert.deepEqual(open.taskUpdate, { end_date: null });
  assert.equal(open.removeIds.length, 0);
});

test('invalid schedule changes are refused with a reason', () => {
  const occ = occurrencesFor(daily);
  assert.throws(() => C.scheduleChange(daily, next({ recurrence_type: 'weekly' }), TODAY, occ, TODAY), /weekdays/);
  assert.throws(() => C.scheduleChange(daily, next({ recurrence_type: 'every_n_days', interval_days: 0 }), TODAY, occ, TODAY), /positive whole number/);
  assert.throws(() => C.scheduleChange(daily, next(), '2026-09-20', occ, TODAY), /today or a later date/);
  assert.throws(() => C.scheduleChange(daily, next({ end_date: '2026-09-20' }), TODAY, occ, TODAY), /past/);
  assert.throws(() => C.scheduleChange(daily, next({ recurrence_type: 'weekly', days_of_week: [1], end_date: '2026-09-23' }), '2026-09-25', occ, TODAY), /on or after/);
});

// ---------- applying against the simulated database ----------
function seeded(task = daily) {
  const s = setup();
  s.client.tables.tasks = [{ ...task, user_id: s.uid }];
  s.client.tables.task_occurrences = occurrencesFor(task).map(o => ({ ...o, user_id: s.uid }));
  return s;
}

test('a split adds the new task, ends the old one and removes only the planned days; regeneration fills the new pattern', async () => {
  const { db, client } = seeded();
  const plan = C.scheduleChange(daily, next({ recurrence_type: 'weekly', days_of_week: [1, 3, 5] }), '2026-09-22', client.tables.task_occurrences, TODAY);
  const created = await db.changeSchedule(daily, plan);
  const old = client.tables.tasks.find(t => t.id === 't1');
  assert.equal(old.end_date, '2026-09-21');
  assert.equal(created.start_date, '2026-09-22');
  assert.ok(client.tables.task_occurrences.every(o => o.task_id !== 't1' || o.scheduled_date <= '2026-09-21'), 'old days after the change are gone');
  assert.equal(client.tables.task_occurrences.filter(o => o.task_id === 't1' && o.status === 'completed').length, 7, 'history kept');
  // The next regeneration creates the new schedule's days with no gaps or duplicates.
  db.data = { goals: client.tables.goals, tasks: client.tables.tasks, task_occurrences: client.tables.task_occurrences, avoidance_checkins: [], goal_pause_periods: [], milestones: [] };
  await db.reconcile('2026-09-30');
  const fresh = client.tables.task_occurrences.filter(o => o.task_id === created.id).map(o => o.scheduled_date).sort();
  assert.deepEqual(fresh, ['2026-09-23', '2026-09-25', '2026-09-28', '2026-09-30']);
});

test('if a split fails part-way, the old end date is restored and the new task is removed', async () => {
  const { db, client } = seeded();
  const plan = C.scheduleChange(daily, next({ recurrence_type: 'every_n_days', interval_days: 3, scheduled_time: '08:00' }), '2026-09-22', client.tables.task_occurrences, TODAY);
  const realUpdate = db.update.bind(db);
  let calls = 0;
  db.update = async (table, id, changes) => { if (table === 'tasks' && ++calls === 1) { await realUpdate(table, id, changes); client.fail = 'task_occurrences'; return; } client.fail = null; return realUpdate(table, id, changes); };
  await assert.rejects(db.changeSchedule(daily, plan), /schedule was not changed/);
  assert.deepEqual(client.tables.tasks.map(t => [t.id, t.end_date]), [['t1', null]]);
  assert.equal(client.tables.task_occurrences.filter(o => o.task_id === 't1').length, 17, 'no old days were removed');
});

test('an in-place time change updates the task and its untouched upcoming days only', async () => {
  const { db, client } = seeded();
  client.tables.task_occurrences.find(o => o.scheduled_date === '2026-09-28').scheduled_time = '09:30:00';
  const plan = C.scheduleChange(daily, next({ scheduled_time: '18:00' }), TODAY, client.tables.task_occurrences, TODAY);
  await db.changeSchedule(daily, plan);
  assert.equal(client.tables.tasks[0].scheduled_time, '18:00');
  const times = Object.fromEntries(client.tables.task_occurrences.map(o => [o.scheduled_date, o.scheduled_time]));
  assert.equal(times['2026-09-21'], '18:00');
  assert.equal(times['2026-09-28'], '09:30:00', 'the day moved by hand keeps its time');
  assert.equal(times['2026-09-20'], '07:00:00', 'past history keeps its time');
});
