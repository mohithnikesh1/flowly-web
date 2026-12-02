const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const AiApply = require('../ai-apply.js');

// Tiny in-memory stand-in for the Supabase query builder.
function fakeClient(tables, { logMissing = false } = {}) {
  let ids = 0;
  const builder = (name) => {
    const state = { op: 'select', filters: [], values: null };
    const run = () => {
      if (name === 'ai_change_log' && logMissing) return { data: null, error: { message: 'relation does not exist' } };
      const rows = tables[name];
      const hit = rows.filter(r => state.filters.every(f => f(r)));
      if (state.op === 'insert') { const row = { id: `log${++ids}`, undone_at: null, undo_expires_at: new Date(Date.now() + 864e5).toISOString(), ...state.values }; rows.push(row); return { data: [row], error: null }; }
      if (state.op === 'update') { hit.forEach(r => Object.assign(r, state.values)); return { data: hit.map(r => ({ id: r.id })), error: null }; }
      return { data: hit, error: null };
    };
    const b = {
      select() { return b; }, limit() { return b; },
      update(v) { state.op = 'update'; state.values = v; return b; },
      insert(v) { state.op = 'insert'; state.values = v; return b; },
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

function setup(logMissing = false) {
  const tables = {
    goals: [{ id: 'g1', user_id: 'u1', status: 'active', target_date: '2026-12-01', start_date: '2026-09-01' }, { id: 'g2', user_id: 'u1', status: 'paused', target_date: null, start_date: '2026-09-01' }],
    tasks: [{ id: 't1', goal_id: 'g1', status: 'active' }],
    task_occurrences: [{ id: 'o1', user_id: 'u1', task_id: 't1', status: 'missed', scheduled_date: '2026-09-20', scheduled_time: '09:00:00' }],
    goal_pause_periods: [],
    milestones: [{ id: 'm1', user_id: 'u1', goal_id: 'g1', title: 'Old milestone', status: 'pending', order_index: 0 }],
    avoidance_checkins: [],
    ai_change_log: [],
  };
  const client = fakeClient(tables, { logMissing });
  const transitions = [];
  const db = {
    client, user: { id: 'u1' }, timezone: 'UTC',
    async read() { return { goals: tables.goals, tasks: tables.tasks, task_occurrences: tables.task_occurrences, goal_pause_periods: tables.goal_pause_periods, milestones: tables.milestones, avoidance_checkins: tables.avoidance_checkins }; },
    failOn: null, inserts: 0,
    async insert(table, payload) {
      if (this.failOn && this.failOn === table && ++this.inserts > 1) throw new Error('Database said no.');
      const row = { status: table === 'goals' ? 'active' : table === 'tasks' ? 'active' : 'pending', ...payload, id: `${table}-${tables[table].length + 1}-${Math.random().toString(36).slice(2, 6)}`, user_id: 'u1' };
      tables[table].push(row); return row;
    },
    async remove(table, id) {
      const i = tables[table].findIndex(r => r.id === id); if (i < 0) throw new Error('gone');
      tables[table].splice(i, 1);
      if (table === 'tasks') tables.task_occurrences = tables.task_occurrences.filter(o => o.task_id !== id), db.data = null;
    },
    async transition(id, status) { transitions.push([id, status]); tables.goals.find(g => g.id === id).status = status; },
  };
  const core = { ...C, today: () => '2026-09-21' };
  return { tables, db, transitions, ai: AiApply.create({ db, core }) };
}

const move = { id: 'p1', action: 'move_occurrence', summary: 'Move task', target: { occurrence_id: 'o1' },
  before: { scheduled_date: '2026-09-20', scheduled_time: '09:00', status: 'missed' }, after: { scheduled_date: '2026-09-23', scheduled_time: '09:00' } };
const target = { id: 'p2', action: 'change_goal_target_date', summary: 'Change target', target: { goal_id: 'g1' }, before: { target_date: '2026-12-01' }, after: { target_date: '2026-12-15' } };
const pause = { id: 'p3', action: 'pause_goal', summary: 'Pause', target: { goal_id: 'g1' }, before: { status: 'active' }, after: { status: 'paused' } };
const resume = { id: 'p4', action: 'resume_goal', summary: 'Resume', target: { goal_id: 'g2' }, before: { status: 'paused' }, after: { status: 'active' } };

test('apply move updates the occurrence, logs it, and undo restores it', async () => {
  const { tables, ai } = setup();
  const { entry } = await ai.apply(move);
  assert.equal(tables.task_occurrences[0].scheduled_date, '2026-09-23');
  assert.equal(tables.task_occurrences[0].status, 'pending');
  assert.equal(tables.ai_change_log.length, 1);
  assert.equal(entry.before_state.status, 'missed');
  await ai.undo(entry);
  assert.equal(tables.task_occurrences[0].scheduled_date, '2026-09-20');
  assert.equal(tables.task_occurrences[0].status, 'missed');
  assert.ok(tables.ai_change_log[0].undone_at);
});

test('a voice guard that turns false during the reads stops the change before anything is written', async () => {
  const { tables, db, transitions, ai } = setup();
  let active = true;
  const read = db.read;
  db.read = async function () { active = false; return read.call(this); }; // End pressed while the planner was being read
  for (const p of [move, target, pause]) {
    await assert.rejects(ai.apply(p, null, { guard: () => active }), (e) => e.cancelled === true);
  }
  assert.equal(tables.task_occurrences[0].scheduled_date, '2026-09-20');
  assert.equal(tables.goals[0].target_date, '2026-12-01');
  assert.equal(transitions.length, 0);
  assert.equal(tables.ai_change_log.length, 0);
  // A guard that stays true changes nothing about normal applying.
  const ok = setup();
  const { entry } = await ok.ai.apply(move, null, { guard: () => true });
  assert.ok(entry);
});

test('apply is refused when the task changed after the suggestion', async () => {
  const { tables, ai } = setup();
  tables.task_occurrences[0].scheduled_date = '2026-09-25';
  await assert.rejects(ai.apply(move), /changed since/);
  assert.equal(tables.ai_change_log.length, 0);
});

test('apply is refused for a paused date and a completed occurrence; a past date is allowed and becomes missed', async () => {
  const a = setup();
  a.tables.goal_pause_periods.push({ goal_id: 'g1', paused_at: '2026-09-22T00:00:00Z', resumed_at: null });
  await assert.rejects(a.ai.apply(move), /paused period/);
  const b = setup();
  await b.ai.apply({ ...move, after: { scheduled_date: '2026-09-19', scheduled_time: '09:00' } });
  assert.equal(b.tables.task_occurrences[0].scheduled_date, '2026-09-19');
  assert.equal(b.tables.task_occurrences[0].status, 'missed');
  const c = setup();
  c.tables.task_occurrences[0].status = 'completed';
  await assert.rejects(c.ai.apply(move), /changed since/);
});

test('nothing is changed if the change log table is missing', async () => {
  const { tables, ai } = setup(true);
  await assert.rejects(ai.apply(move), /sql\/03-ai-change-log/);
  assert.equal(tables.task_occurrences[0].scheduled_date, '2026-09-20');
});

test('target date change and undo', async () => {
  const { tables, ai } = setup();
  const { entry } = await ai.apply(target);
  assert.equal(tables.goals[0].target_date, '2026-12-15');
  await ai.undo(entry);
  assert.equal(tables.goals[0].target_date, '2026-12-01');
});

test('target date apply refused when goal target changed meanwhile', async () => {
  const { tables, ai } = setup();
  tables.goals[0].target_date = '2027-01-01';
  await assert.rejects(ai.apply(target), /changed since/);
});

test('pause and resume go through the existing transition and can be undone', async () => {
  const { tables, transitions, ai } = setup();
  const { entry } = await ai.apply(pause);
  assert.deepEqual(transitions[0], ['g1', 'paused']);
  await ai.undo(entry);
  assert.deepEqual(transitions[1], ['g1', 'active']);
  const r = await ai.apply(resume);
  assert.deepEqual(transitions[2], ['g2', 'active']);
  assert.equal(tables.ai_change_log.length, 2);
  assert.ok(r.entry);
});

test('pause refused when goal status no longer matches', async () => {
  const { tables, ai } = setup();
  tables.goals[0].status = 'paused';
  await assert.rejects(ai.apply(pause), /changed since/);
});

test('undo is refused when the item changed afterwards, when expired, and when already undone', async () => {
  const a = setup();
  const { entry } = await a.ai.apply(move);
  a.tables.task_occurrences[0].scheduled_date = '2026-09-30';
  await assert.rejects(a.ai.undo(entry), /changed since the AI moved it/);
  assert.equal(a.tables.task_occurrences[0].scheduled_date, '2026-09-30');

  const b = setup();
  const e2 = (await b.ai.apply(target)).entry;
  e2.undo_expires_at = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(b.ai.undo(e2), /Undo window has passed/);
  e2.undo_expires_at = new Date(Date.now() + 1e6).toISOString();
  await b.ai.undo(e2);
  await assert.rejects(b.ai.undo(e2), /already undone/);
});

// ---------- goal drafts ----------
const task = (ref, title, extra = {}) => ({ ref, title, description: null, milestone_ref: null, milestone_id: null, recurrence_type: 'daily', interval_days: null, days_of_week: null, start_date: '2026-09-22', end_date: null, scheduled_time: null, ...extra });
const plan = () => ({
  id: 'd1', action: 'create_goal_plan', summary: 'x', target: { goal_title: 'Pass exam' }, before: {},
  after: {
    goal: { goal_type: 'pursuit', title: 'Pass exam', description: null, target_date: '2026-12-01', start_date: null },
    milestones: [{ ref: 'a', title: 'Read', description: null, target_date: '2026-10-01' }, { ref: 'b', title: 'Practice', description: null, target_date: null }],
    tasks: [task('t1', 'Read pages', { milestone_ref: 'a' }), task('t2', 'Questions', { milestone_ref: 'b', recurrence_type: 'weekly', days_of_week: [1, 3] }), task('t3', 'Book exam', { recurrence_type: 'once' })],
  },
});
const additions = () => ({
  id: 'd2', action: 'add_to_goal', summary: 'x', target: { goal_id: 'g1', goal_title: 'G1' }, before: {},
  after: { milestones: [{ ref: 'n', title: 'New one', description: null, target_date: null }], tasks: [task('t1', 'Flashcards', { milestone_id: 'm1' }), task('t2', 'Review', { milestone_ref: 'n' })] },
});

test('creating a goal plan creates the goal, milestones and tasks, logs it, and undo removes them', async () => {
  const { tables, ai } = setup();
  const before = { goals: tables.goals.length };
  const r = await ai.apply(plan());
  assert.equal(tables.goals.length, before.goals + 1);
  const goal = tables.goals.at(-1);
  assert.equal(goal.title, 'Pass exam');
  const newMs = tables.milestones.filter(m => m.goal_id === goal.id);
  assert.deepEqual(newMs.map(m => m.title), ['Read', 'Practice']);
  assert.deepEqual(newMs.map(m => m.order_index), [0, 1]);
  const tasks = tables.tasks.filter(t => t.goal_id === goal.id);
  assert.equal(tasks.length, 3);
  assert.equal(tasks.find(t => t.title === 'Read pages').milestone_id, newMs[0].id);
  assert.equal(tasks.find(t => t.title === 'Book exam').milestone_id, null);
  assert.equal(r.summary, 'Create the goal "Pass exam" with 2 milestones and 3 tasks');
  assert.equal(tables.ai_change_log[0].action, 'create_goal_plan');
  await ai.undo(r.entry);
  assert.equal(tables.goals.some(g => g.id === goal.id), false);
  assert.equal(tables.milestones.filter(m => m.goal_id === goal.id).length, 0);
  assert.equal(tables.tasks.filter(t => t.goal_id === goal.id).length, 0);
  assert.ok(tables.ai_change_log[0].undone_at);
});

test('only ticked items are created; unticking a milestone drops its tasks', async () => {
  const { tables, ai } = setup();
  const r = await ai.apply(plan(), { milestones: new Set(['b']), tasks: new Set(['t1', 't2', 't3']) });
  const goal = tables.goals.at(-1);
  assert.deepEqual(tables.milestones.filter(m => m.goal_id === goal.id).map(m => m.title), ['Practice']);
  assert.deepEqual(tables.tasks.filter(t => t.goal_id === goal.id).map(t => t.title).sort(), ['Book exam', 'Questions']);
  assert.equal(r.summary, 'Create the goal "Pass exam" with 1 milestone and 2 tasks');
});

test('additions attach to an existing goal and its milestone, and undo removes only what was added', async () => {
  const { tables, ai } = setup();
  const r = await ai.apply(additions());
  const added = tables.tasks.filter(t => t.title === 'Flashcards' || t.title === 'Review');
  assert.equal(added.length, 2);
  assert.equal(added.find(t => t.title === 'Flashcards').milestone_id, 'm1');
  assert.equal(tables.milestones.find(m => m.title === 'New one').order_index, 1);
  await ai.undo(r.entry);
  assert.equal(tables.tasks.some(t => t.title === 'Flashcards'), false);
  assert.equal(tables.milestones.some(m => m.title === 'New one'), false);
  assert.ok(tables.goals.some(g => g.id === 'g1') && tables.tasks.some(t => t.id === 't1'));
});

test('additions are refused for finished goals, missing milestones, and empty selections (paused goals are fine)', async () => {
  const a = setup(); a.tables.goals[0].status = 'completed';
  await assert.rejects(a.ai.apply(additions()), /no longer active/);
  const paused = setup(); paused.tables.goals[0].status = 'paused';
  await paused.ai.apply(additions());
  const b = setup(); b.tables.milestones.length = 0;
  await assert.rejects(b.ai.apply(additions()), /no longer exists/);
  const c = setup();
  await assert.rejects(c.ai.apply(additions(), { milestones: new Set(), tasks: new Set() }), /Nothing is selected/);
  assert.equal(c.tables.tasks.length, 1);
});

test('a plan may start in the past (its past days become missed), but a broken schedule is refused and nothing is created', async () => {
  const { tables, ai } = setup();
  const p = plan(); p.after.tasks[0].start_date = '2026-09-10';
  await ai.apply(p);
  assert.equal(tables.goals.length, 3);
  const bad = setup();
  const q = plan(); q.after.tasks[0].start_date = 'not-a-date';
  await assert.rejects(bad.ai.apply(q));
  assert.equal(bad.tables.goals.length, 2);
  assert.equal(bad.tables.ai_change_log.length, 0);
});

test('if creation fails part-way, everything created so far is removed again', async () => {
  const { tables, db, ai } = setup();
  db.failOn = 'tasks';
  await assert.rejects(ai.apply(plan()), /Database said no\. Nothing was kept/);
  assert.equal(tables.goals.length, 2);
  assert.equal(tables.milestones.length, 1);
  assert.equal(tables.tasks.length, 1);
  assert.equal(tables.ai_change_log.length, 0);
});

test('undo of a plan is refused when the goal, a task, or history was changed', async () => {
  const cases = [
    (t, g) => { g.title = 'Renamed'; },
    (t, g) => { t.tasks.find(x => x.goal_id === g.id).title = 'Edited'; },
    (t, g) => { t.tasks.push({ id: 'mine', user_id: 'u1', goal_id: g.id, title: 'My own task', status: 'active' }); },
    (t, g) => { t.milestones.find(x => x.goal_id === g.id).status = 'completed'; },
    (t, g) => { t.task_occurrences.push({ id: 'oc', task_id: t.tasks.find(x => x.goal_id === g.id).id, status: 'completed', scheduled_date: '2026-09-22' }); },
    (t, g) => { g.status = 'paused'; },
  ];
  for (const mutate of cases) {
    const { tables, ai } = setup();
    const r = await ai.apply(plan());
    const goal = tables.goals.at(-1);
    mutate(tables, goal);
    await assert.rejects(ai.undo(r.entry), /Undo was not applied|edited since/);
    assert.equal(tables.goals.some(g => g.id === goal.id), true);
  }
});

test('undo of additions ignores items the user already deleted', async () => {
  const { tables, ai } = setup();
  const r = await ai.apply(additions());
  const flash = tables.tasks.find(t => t.title === 'Flashcards');
  tables.tasks.splice(tables.tasks.indexOf(flash), 1);
  await ai.undo(r.entry);
  assert.equal(tables.tasks.some(t => t.title === 'Review'), false);
});

// ---------- bulk changes ----------
function bulkSetup() {
  const s = setup();
  s.tables.task_occurrences.push(
    { id: 'o2', user_id: 'u1', task_id: 't1', status: 'pending', scheduled_date: '2026-09-22', scheduled_time: null },
    { id: 'o3', user_id: 'u1', task_id: 't1', status: 'pending', scheduled_date: '2026-09-22', scheduled_time: '18:00:00' },
  );
  return s;
}
const bulkItem = (id, from, to, status = 'pending', toStatus = 'pending', time = null) => ({
  occurrence_id: id, task_title: 'T', goal_id: 'g1', goal_title: 'G1',
  before: { scheduled_date: from, scheduled_time: time, status }, after: { scheduled_date: to, scheduled_time: time, status: toStatus },
});
const bulkProposal = (items) => ({ id: 'b1', action: 'bulk_change', summary: 'Move tasks (' + items.length + ' tasks)', target: { label: 'All' }, before: {}, after: { kind: 'shift', items, excluded: 0 } });

test('bulk change moves every selected task, logs one entry, and undo restores all of them', async () => {
  const { tables, ai } = bulkSetup();
  const items = [bulkItem('o1', '2026-09-20', '2026-09-24', 'missed', 'pending', '09:00'), bulkItem('o2', '2026-09-22', '2026-09-25'), bulkItem('o3', '2026-09-22', '2026-09-22', 'pending', 'skipped', '18:00')];
  const r = await ai.apply(bulkProposal(items));
  const by = (id) => tables.task_occurrences.find(o => o.id === id);
  assert.deepEqual([by('o1').scheduled_date, by('o1').status], ['2026-09-24', 'pending']);
  assert.deepEqual([by('o2').scheduled_date, by('o2').status], ['2026-09-25', 'pending']);
  assert.deepEqual([by('o3').scheduled_date, by('o3').status], ['2026-09-22', 'skipped']);
  assert.equal(tables.ai_change_log.length, 1);
  assert.equal(tables.ai_change_log[0].action, 'bulk_change');
  assert.equal(r.summary, 'Move tasks (3 tasks)');
  await ai.undo(r.entry);
  assert.deepEqual([by('o1').scheduled_date, by('o1').status], ['2026-09-20', 'missed']);
  assert.deepEqual([by('o2').scheduled_date, by('o2').status], ['2026-09-22', 'pending']);
  assert.deepEqual([by('o3').scheduled_date, by('o3').status], ['2026-09-22', 'pending']);
  assert.ok(tables.ai_change_log[0].undone_at);
});

test('bulk change only touches ticked tasks', async () => {
  const { tables, ai } = bulkSetup();
  const items = [bulkItem('o2', '2026-09-22', '2026-09-25'), bulkItem('o3', '2026-09-22', '2026-09-25', 'pending', 'pending', '18:00')];
  const r = await ai.apply(bulkProposal(items), new Set(['o3']));
  assert.equal(tables.task_occurrences.find(o => o.id === 'o2').scheduled_date, '2026-09-22');
  assert.equal(tables.task_occurrences.find(o => o.id === 'o3').scheduled_date, '2026-09-25');
  assert.equal(r.summary, 'Move tasks (1 task)');
  await assert.rejects(ai.apply(bulkProposal(items), new Set()), /Nothing is selected/);
});

test('bulk apply is refused, changing nothing, when any task changed, completed, or the date is now bad', async () => {
  const cases = [
    (t) => { t.task_occurrences.find(o => o.id === 'o2').scheduled_date = '2026-09-30'; },
    (t) => { t.task_occurrences.find(o => o.id === 'o2').status = 'completed'; },
    (t) => { t.task_occurrences.splice(t.task_occurrences.findIndex(o => o.id === 'o2'), 1); },
    (t) => { t.tasks.splice(0, t.tasks.length); },
  ];
  for (const mutate of cases) {
    const { tables, ai } = bulkSetup();
    mutate(tables);
    const before = JSON.stringify(tables.task_occurrences);
    await assert.rejects(ai.apply(bulkProposal([bulkItem('o1', '2026-09-20', '2026-09-24', 'missed', 'pending', '09:00'), bulkItem('o2', '2026-09-22', '2026-09-25')])));
    assert.equal(JSON.stringify(tables.task_occurrences), before);
    assert.equal(tables.ai_change_log.length, 0);
  }
  const p = setup(); p.tables.goal_pause_periods.push({ goal_id: 'g1', paused_at: '2026-09-24T00:00:00Z', resumed_at: null });
  await assert.rejects(p.ai.apply(bulkProposal([bulkItem('o1', '2026-09-20', '2026-09-24', 'missed', 'pending', '09:00')])), /paused period/);
  const past = setup();
  await assert.rejects(past.ai.apply(bulkProposal([bulkItem('o1', '2026-09-20', '2026-09-19', 'missed', 'pending', '09:00')])), /past/);
});

test('bulk undo is refused if a task was edited after, tolerates deleted tasks, and can be retried', async () => {
  const a = bulkSetup();
  const r = await a.ai.apply(bulkProposal([bulkItem('o2', '2026-09-22', '2026-09-25'), bulkItem('o3', '2026-09-22', '2026-09-25', 'pending', 'pending', '18:00')]));
  a.tables.task_occurrences.find(o => o.id === 'o3').scheduled_date = '2026-10-10';
  await assert.rejects(a.ai.undo(r.entry), /changed after the AI moved/);
  assert.equal(a.tables.task_occurrences.find(o => o.id === 'o2').scheduled_date, '2026-09-25'); // nothing reverted
  const b = bulkSetup();
  const r2 = await b.ai.apply(bulkProposal([bulkItem('o2', '2026-09-22', '2026-09-25'), bulkItem('o3', '2026-09-22', '2026-09-25', 'pending', 'pending', '18:00')]));
  b.tables.task_occurrences.splice(b.tables.task_occurrences.findIndex(o => o.id === 'o3'), 1);
  await b.ai.undo(r2.entry);
  assert.equal(b.tables.task_occurrences.find(o => o.id === 'o2').scheduled_date, '2026-09-22');
});

test('voice stop during an undo\'s reads: nothing is undone, and the error says it was stopped', async () => {
  const { tables, db, ai } = setup();
  const { entry } = await ai.apply(move);
  let active = true;
  const read = db.read;
  db.read = async function () { active = false; return read.call(this); }; // End pressed while the undo was reading
  await assert.rejects(ai.undo(entry, { guard: () => active }), (e) => e.cancelled === true);
  assert.equal(tables.task_occurrences[0].scheduled_date, '2026-09-23', 'the move stays');
  assert.equal(tables.ai_change_log[0].undone_at, null);
});

test('voice stop while additions read the goal\'s milestones: nothing is created', async () => {
  const { tables, db, ai } = setup();
  const before = { milestones: tables.milestones.length, tasks: tables.tasks.length, log: tables.ai_change_log.length };
  let reads = 0;
  const read = db.read;
  db.read = async function () { reads++; return read.call(this); };
  const additions = { id: 'pa', action: 'add_to_goal', summary: 'Add 1 milestone and 1 task to "Goal"', target: { goal_id: 'g1', goal_title: 'Goal' }, before: {},
    after: { milestones: [{ ref: 'm1', title: 'New milestone', description: null, target_date: null }],
      tasks: [{ ref: 't1', title: 'New task', description: null, milestone_ref: 'm1', milestone_id: null, recurrence_type: 'once', interval_days: null, days_of_week: null, start_date: '2026-09-25', end_date: null, scheduled_time: null }] } };
  // Still active for the first check, stopped by the time the milestones have been read.
  await assert.rejects(ai.apply(additions, null, { guard: () => reads < 2 }), (e) => e.cancelled === true);
  assert.equal(tables.milestones.length, before.milestones); assert.equal(tables.tasks.length, before.tasks); assert.equal(tables.ai_change_log.length, before.log);
});
