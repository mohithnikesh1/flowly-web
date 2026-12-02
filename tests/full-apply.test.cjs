// Full mode on the page: applying and undoing bulk completions/resets/time moves, edits and goal status changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const AiApply = require('../ai-apply.js');
const AiCore = require('../ai-core.js');

function fakeClient(tables) {
  let ids = 0;
  const builder = (name) => {
    const state = { op: 'select', filters: [], values: null };
    const run = () => {
      const rows = tables[name];
      const hit = rows.filter(r => state.filters.every(f => f(r)));
      if (state.op === 'insert') { const row = { id: `log${++ids}`, undone_at: null, undo_expires_at: new Date(Date.now() + 864e5).toISOString(), ...state.values }; rows.push(row); return { data: [row], error: null }; }
      if (state.op === 'update') { hit.forEach(r => Object.assign(r, state.values)); return { data: hit.map(r => ({ id: r.id })), error: null }; }
      if (state.op === 'delete') { tables[name] = rows.filter(r => !hit.includes(r)); return { data: hit.map(r => ({ id: r.id })), error: null }; }
      if (state.op === 'upsert') { for (const v of state.values) { const i = rows.findIndex(r => r.id === v.id); if (i >= 0) rows[i] = { ...v }; else rows.push({ ...v }); } return { data: state.values, error: null }; }
      return { data: hit, error: null };
    };
    const b = {
      select() { return b; }, limit() { return b; },
      update(v) { state.op = 'update'; state.values = v; return b; },
      insert(v) { state.op = 'insert'; state.values = v; return b; },
      delete() { state.op = 'delete'; return b; },
      upsert(v) { state.op = 'upsert'; state.values = v; return b; },
      eq(c, v) { state.filters.push(r => r[c] === v); return b; },
      is(c, v) { state.filters.push(r => (r[c] ?? null) === v); return b; },
      in(c, v) { state.filters.push(r => v.includes(r[c])); return b; },
      single() { const r = run(); return Promise.resolve({ data: r.data?.[0], error: r.error }); },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); },
    };
    return b;
  };
  return { from: builder };
}

function setup() {
  const tables = {
    goals: [{ id: 'g1', user_id: 'u1', title: 'Learn Spanish', description: null, status: 'active', target_date: '2026-12-01', start_date: '2026-09-01' }],
    milestones: [{ id: 'm1', user_id: 'u1', goal_id: 'g1', title: 'Chapter 1', description: null, target_date: null, status: 'pending', completed_at: null, order_index: 0 }],
    tasks: [{ id: 't1', user_id: 'u1', goal_id: 'g1', milestone_id: null, title: 'Vocab', description: null, status: 'active', recurrence_type: 'daily', interval_days: null, days_of_week: null, start_date: '2026-09-25', end_date: null, scheduled_time: null }],
    task_occurrences: [
      { id: 'o1', user_id: 'u1', task_id: 't1', sequence_number: 0, status: 'pending', scheduled_date: '2026-09-25', scheduled_time: null, completed_at: null },
      { id: 'o2', user_id: 'u1', task_id: 't1', sequence_number: 1, status: 'completed', scheduled_date: '2026-09-26', scheduled_time: null, completed_at: '2026-09-20T10:00:00Z' },
      { id: 'o3', user_id: 'u1', task_id: 't1', sequence_number: 2, status: 'pending', scheduled_date: '2026-09-27', scheduled_time: null, completed_at: null },
    ],
    goal_pause_periods: [], avoidance_checkins: [], ai_change_log: [],
  };
  const client = fakeClient(tables);
  const db = {
    client, user: { id: 'u1' }, timezone: 'UTC',
    async read() { return { goals: tables.goals, tasks: tables.tasks, task_occurrences: tables.task_occurrences, goal_pause_periods: tables.goal_pause_periods, milestones: tables.milestones, avoidance_checkins: tables.avoidance_checkins }; },
    async insert(table, payload) { const row = { status: 'active', ...payload, id: `${table}-new`, user_id: 'u1' }; tables[table].push(row); return row; },
    async remove(table, id) { tables[table] = tables[table].filter(r => r.id !== id); if (table === 'tasks') tables.task_occurrences = tables.task_occurrences.filter(o => o.task_id !== id); },
    async update(table, id, values) { Object.assign(tables[table].find(r => r.id === id), values); },
    async transition(id, status) { tables.goals.find(g => g.id === id).status = status; },
    // Same steps as PlannerData.changeSchedule (pending days removed, task updated, new task for a split).
    async changeSchedule(task, plan) {
      tables.task_occurrences = tables.task_occurrences.filter(o => !(plan.removeIds.includes(o.id) && o.status === 'pending'));
      if (plan.kind === 'split') { const created = await this.insert('tasks', plan.newTask); await this.update('tasks', task.id, plan.oldUpdate); return created; }
      await this.update('tasks', task.id, plan.taskUpdate);
      for (const id of plan.retimeIds || []) { const o = tables.task_occurrences.find(x => x.id === id); if (o) o.scheduled_time = plan.taskUpdate.scheduled_time ?? null; }
      return null;
    },
  };
  const core = { ...C, today: () => '2026-09-21' };
  return { tables, db, ai: AiApply.create({ db, core }) };
}
const by = (tables, id) => tables.task_occurrences.find(o => o.id === id);
const item = (id, from, to, status, toStatus, time = null, toTime = time) => ({ occurrence_id: id, task_title: 'Vocab', goal_id: 'g1', goal_title: 'Learn Spanish',
  before: { scheduled_date: from, scheduled_time: time, status }, after: { scheduled_date: to, scheduled_time: toTime, status: toStatus } });
const bulk = (items) => ({ id: 'b', action: 'bulk_change', summary: `Change tasks (${items.length} tasks)`, target: { label: 'All' }, before: {}, after: { kind: 'update_complete', items, excluded: 0 } });

test('bulk complete stamps the completion, reset clears it, and Undo restores both', async () => {
  const { tables, ai } = setup();
  const p = bulk([item('o1', '2026-09-25', '2026-09-25', 'pending', 'completed'), item('o2', '2026-09-26', '2026-09-26', 'completed', 'pending')]);
  assert.equal(AiCore.parseReply('x' + AiCore.SEPARATOR + JSON.stringify({ proposals: [p] })).proposals.length, 1);
  const { entry } = await ai.apply(p);
  assert.equal(by(tables, 'o1').status, 'completed');
  assert.ok(by(tables, 'o1').completed_at);
  assert.deepEqual([by(tables, 'o2').status, by(tables, 'o2').completed_at], ['pending', null]);
  await ai.undo(entry);
  assert.deepEqual([by(tables, 'o1').status, by(tables, 'o1').completed_at], ['pending', null]);
  assert.equal(by(tables, 'o2').status, 'completed');
});

test('bulk moves can change the time, and Undo puts the old time back', async () => {
  const { tables, ai } = setup();
  const { entry } = await ai.apply(bulk([item('o1', '2026-09-25', '2026-09-28', 'pending', 'pending', null, '18:30')]));
  assert.deepEqual([by(tables, 'o1').scheduled_date, by(tables, 'o1').scheduled_time], ['2026-09-28', '18:30']);
  await ai.undo(entry);
  assert.deepEqual([by(tables, 'o1').scheduled_date, by(tables, 'o1').scheduled_time], ['2026-09-25', null]);
});

test('hundreds of days are applied in batches', async () => {
  const { tables, ai } = setup();
  const many = [];
  for (let i = 0; i < 120; i++) { tables.task_occurrences.push({ id: 'x' + i, user_id: 'u1', task_id: 't1', status: 'pending', scheduled_date: '2026-10-01', scheduled_time: null }); many.push(item('x' + i, '2026-10-01', '2026-10-01', 'pending', 'skipped')); }
  await ai.apply(bulk(many));
  assert.ok(tables.task_occurrences.filter(o => o.id.startsWith('x')).every(o => o.status === 'skipped'));
});

const editGoal = { id: 'e1', action: 'edit_item', summary: 'Edit the goal', target: { kind: 'goal', id: 'g1', title: 'Learn Spanish', goal_id: 'g1', goal_title: 'Learn Spanish' }, before: { title: 'Learn Spanish', target_date: '2026-12-01' }, after: { title: 'Spanish B2', target_date: null } };

test('edit a goal and undo it; a stale edit changes nothing', async () => {
  const { tables, ai } = setup();
  assert.equal(AiCore.parseReply('x' + AiCore.SEPARATOR + JSON.stringify({ proposals: [editGoal] })).proposals.length, 1);
  const { entry } = await ai.apply(editGoal);
  assert.deepEqual([tables.goals[0].title, tables.goals[0].target_date], ['Spanish B2', null]);
  await ai.undo(entry);
  assert.deepEqual([tables.goals[0].title, tables.goals[0].target_date], ['Learn Spanish', '2026-12-01']);
  const stale = setup(); stale.tables.goals[0].title = 'Something else';
  await assert.rejects(stale.ai.apply(editGoal), /changed since/);
  assert.equal(stale.tables.ai_change_log.length, 0);
});

test('mark a milestone reached and undo it', async () => {
  const { tables, ai } = setup();
  const p = { id: 'e2', action: 'edit_item', summary: 'Edit the milestone', target: { kind: 'milestone', id: 'm1', title: 'Chapter 1', goal_id: 'g1', goal_title: 'Learn Spanish' }, before: { status: 'pending' }, after: { status: 'completed' } };
  const { entry } = await ai.apply(p);
  assert.equal(tables.milestones[0].status, 'completed');
  assert.ok(tables.milestones[0].completed_at);
  await ai.undo(entry);
  assert.deepEqual([tables.milestones[0].status, tables.milestones[0].completed_at], ['pending', null]);
});

test('a new repeating schedule uses the planner’s own schedule change, and Undo brings the old days back', async () => {
  const { tables, ai } = setup();
  const before = { recurrence_type: 'daily', interval_days: null, days_of_week: null, scheduled_time: null, end_date: null };
  const p = { id: 'e3', action: 'edit_item', summary: 'Edit the task', target: { kind: 'task', id: 't1', title: 'Vocab', goal_id: 'g1', goal_title: 'Learn Spanish' },
    before: { schedule: before }, after: { schedule: { ...before, scheduled_time: '07:00', from: '2026-09-21' } } };
  const { entry } = await ai.apply(p);
  assert.equal(tables.tasks[0].scheduled_time, '07:00');
  assert.equal(by(tables, 'o1').scheduled_time, '07:00');
  await ai.undo(entry);
  assert.equal(tables.tasks[0].scheduled_time, null);
  assert.equal(by(tables, 'o1').scheduled_time, null);
  // A weekly pattern on a task that hasn't started replaces its days; Undo restores them.
  const w = setup();
  by(w.tables, 'o2').status = 'pending'; by(w.tables, 'o2').completed_at = null;
  const weekly = { ...p, after: { schedule: { ...before, recurrence_type: 'weekly', days_of_week: [1], from: '2026-09-21' } } };
  const r = await w.ai.apply(weekly);
  assert.equal(w.tables.tasks[0].recurrence_type, 'weekly');
  assert.ok(!by(w.tables, 'o1'));
  await w.ai.undo(r.entry);
  assert.equal(w.tables.tasks[0].recurrence_type, 'daily');
  assert.ok(by(w.tables, 'o1') && by(w.tables, 'o3'));
});

test('finish a goal and undo it', async () => {
  const { tables, ai } = setup();
  const p = { id: 's1', action: 'set_goal_status', summary: 'Finish "Learn Spanish"', target: { goal_id: 'g1', goal_title: 'Learn Spanish' }, before: { status: 'active' }, after: { status: 'completed' } };
  assert.equal(AiCore.parseReply('x' + AiCore.SEPARATOR + JSON.stringify({ proposals: [p] })).proposals.length, 1);
  const { entry } = await ai.apply(p);
  assert.equal(tables.goals[0].status, 'completed');
  await ai.undo(entry);
  assert.equal(tables.goals[0].status, 'active');
});

test('a task can be marked done ahead of its day', async () => {
  const { tables, ai } = setup();
  await ai.apply({ id: 'ts', action: 'set_task_status', summary: 'Mark done', target: { occurrence_id: 'o3', task_title: 'Vocab', goal_title: 'Learn Spanish' }, before: { status: 'pending', scheduled_date: '2026-09-27', scheduled_time: null }, after: { status: 'completed' } });
  assert.equal(by(tables, 'o3').status, 'completed');
});

test('with days already finished, a new pattern splits the task from the next allowed day, and Undo joins it back', async () => {
  const { tables, ai } = setup();
  const before = { recurrence_type: 'daily', interval_days: null, days_of_week: null, scheduled_time: null, end_date: null };
  const p = { id: 'e4', action: 'edit_item', summary: 'Edit the task', target: { kind: 'task', id: 't1', title: 'Vocab', goal_id: 'g1', goal_title: 'Learn Spanish' },
    before: { schedule: before }, after: { schedule: { ...before, recurrence_type: 'weekly', days_of_week: [3], from: '2026-09-21' } } };
  const { entry } = await ai.apply(p);
  assert.equal(tables.tasks.length, 2);
  assert.equal(tables.tasks[0].end_date, '2026-09-25');
  assert.equal(tables.tasks[1].recurrence_type, 'weekly');
  await ai.undo(entry);
  assert.equal(tables.tasks.length, 1);
  assert.equal(tables.tasks[0].end_date, null);
  assert.ok(by(tables, 'o3'));
});
