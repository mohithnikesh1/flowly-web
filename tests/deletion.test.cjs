// Page-side AI-assisted deletion: parsing, what gets removed, the saved copy, delete, and restore on Undo.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const A = require('../ai-core.js');
const AiApply = require('../ai-apply.js');

const proposal = (kind, id, title, extra = {}) => ({
  id: 'p1', action: `delete_${kind}`, summary: `Delete ${kind}`, reason: '',
  target: { kind, id, title, goal_id: 'g1', goal_title: 'Learn Spanish' }, before: { title }, after: {}, ...extra,
});

test('deletion proposals are accepted when well formed and dropped otherwise', () => {
  const good = [proposal('goal', 'g1', 'Learn Spanish'), proposal('task', 't1', 'Vocab drill')];
  const bad = [
    { ...proposal('goal', 'g1', 'Learn Spanish'), target: { kind: 'task', id: 'g1', title: 'x' } },
    { ...proposal('milestone', 'm1', 'Chapter 1'), before: {} },
    { ...proposal('task', 't1', 'Vocab drill'), action: 'delete_occurrence' },
  ];
  const reply = A.parseReply('ok' + A.SEPARATOR + JSON.stringify({ proposals: [...good, ...bad] }));
  assert.deepEqual(reply.proposals.map(p => p.action), ['delete_goal', 'delete_task']);
  assert.equal(A.buildPreview(good[0], { core: C, today: '2026-09-21', timezone: 'UTC', goals: [], tasks: [], occurrences: [] }), null, 'no calendar for deletions');
});

// Real-database behaviour the fake copies: deleting a goal cascades to its children,
// deleting a task removes its days, and deleting a milestone unlinks its tasks.
function fakeClient(tables, faults = {}) {
  let ids = 0;
  const cascade = (name, removed) => {
    const gone = new Set(removed.map(r => r.id));
    if (name === 'goals') for (const t of ['milestones', 'tasks', 'avoidance_checkins', 'goal_pause_periods']) { const kids = tables[t].filter(r => gone.has(r.goal_id)); tables[t] = tables[t].filter(r => !gone.has(r.goal_id)); if (t === 'tasks') cascade('tasks', kids); }
    if (name === 'tasks') tables.task_occurrences = tables.task_occurrences.filter(o => !gone.has(o.task_id));
    if (name === 'milestones') tables.tasks.forEach(t => { if (gone.has(t.milestone_id)) t.milestone_id = null; });
  };
  const builder = (name) => {
    const state = { op: 'select', filters: [], values: null };
    const run = () => {
      if (faults[`${state.op}:${name}`]) return { data: null, error: { message: `Simulated ${state.op} failure on ${name}` } };
      const rows = tables[name];
      const hit = rows.filter(r => state.filters.every(f => f(r)));
      if (state.op === 'insert') {
        const list = (Array.isArray(state.values) ? state.values : [state.values]).map(v => ({ ...(name === 'ai_change_log' ? { id: `log${++ids}`, undone_at: null, undo_expires_at: new Date(Date.now() + 864e5).toISOString() } : {}), ...structuredClone(v) }));
        if (list.some(v => rows.some(r => r.id === v.id))) return { data: null, error: { message: 'duplicate key' } };
        rows.push(...list); return { data: list, error: null };
      }
      if (state.op === 'update') { hit.forEach(r => Object.assign(r, structuredClone(state.values))); return { data: hit.map(r => ({ id: r.id })), error: null }; }
      if (state.op === 'delete') { tables[name] = rows.filter(r => !hit.includes(r)); cascade(name, hit); return { data: hit.map(r => ({ id: r.id })), error: null }; }
      return { data: hit, error: null };
    };
    const b = {
      select() { return b; }, limit() { return b; },
      update(v) { state.op = 'update'; state.values = v; return b; },
      insert(v) { state.op = 'insert'; state.values = v; return b; },
      delete() { state.op = 'delete'; return b; },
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

function setup(faults = {}) {
  const u = 'u1';
  const tables = {
    goals: [{ id: 'g1', user_id: u, title: 'Learn Spanish', goal_type: 'avoidance', status: 'active', start_date: '2026-09-01', created_at: '2026-09-01T10:00:00Z' }, { id: 'g2', user_id: u, title: 'Other', goal_type: 'pursuit', status: 'active' }],
    milestones: [{ id: 'm1', user_id: u, goal_id: 'g1', title: 'Chapter 1', status: 'completed', order_index: 0 }],
    tasks: [{ id: 't1', user_id: u, goal_id: 'g1', milestone_id: 'm1', title: 'Vocab drill', status: 'active' }, { id: 't2', user_id: u, goal_id: 'g1', milestone_id: 'm1', title: 'Listen', status: 'active' }, { id: 't3', user_id: u, goal_id: 'g2', milestone_id: null, title: 'Run', status: 'active' }],
    task_occurrences: [
      { id: 'o1', user_id: u, task_id: 't1', sequence_number: 0, scheduled_date: '2026-09-19', status: 'completed', completed_at: '2026-09-19T08:00:00Z' },
      { id: 'o2', user_id: u, task_id: 't1', sequence_number: 1, scheduled_date: '2026-09-20', status: 'missed' },
      { id: 'o3', user_id: u, task_id: 't2', sequence_number: 0, scheduled_date: '2026-09-22', status: 'pending' },
      { id: 'o4', user_id: u, task_id: 't3', sequence_number: 0, scheduled_date: '2026-09-22', status: 'pending' },
    ],
    avoidance_checkins: [{ id: 'c1', user_id: u, goal_id: 'g1', checkin_date: '2026-09-20', status: 'clean', note: 'private note' }],
    goal_pause_periods: [{ id: 'pp1', user_id: u, goal_id: 'g1', paused_at: '2026-09-10', resumed_at: '2026-09-12' }],
    ai_change_log: [],
  };
  const db = { client: fakeClient(tables, faults), user: { id: u }, timezone: 'UTC', async read() { return structuredClone(tables); } };
  return { tables, faults, ai: AiApply.create({ db, core: { ...C, today: () => '2026-09-21' } }) };
}
const snapshot = (t) => JSON.stringify(['goals', 'milestones', 'tasks', 'task_occurrences', 'avoidance_checkins', 'goal_pause_periods'].map(k => t[k].slice().sort((a, b) => a.id.localeCompare(b.id))));

test('the scope counts everything a goal deletion removes', () => {
  const { tables } = setup();
  const s = AiApply.deletionScope('goal', 'g1', tables);
  assert.deepEqual(s.counts, { milestones: 1, tasks: 2, linkedTasks: 0, days: 3, doneDays: 1, checkins: 1 });
  assert.deepEqual(s.rows.goal_pause_periods.map(p => p.id), ['pp1']);
  assert.deepEqual(AiApply.deletionScope('milestone', 'm1', tables).relink, ['t1', 't2']);
  assert.equal(AiApply.deletionScope('task', 'nope', tables).item, null);
});

test('deleting a goal saves a full copy first, removes everything, and Undo restores it exactly', async () => {
  const { tables, ai } = setup();
  const before = snapshot(tables);
  const { entry } = await ai.apply(proposal('goal', 'g1', 'Learn Spanish'));
  assert.equal(entry.action, 'delete_goal');
  assert.equal(entry.before_state.rows.task_occurrences.length, 3);
  assert.deepEqual(tables.goals.map(g => g.id), ['g2']);
  assert.deepEqual(tables.task_occurrences.map(o => o.id), ['o4'], 'only the other goal’s days remain');
  assert.equal(tables.avoidance_checkins.length, 0);
  await ai.undo(entry);
  assert.equal(snapshot(tables), before, 'every row is back with the same ids and values');
  assert.deepEqual(tables.ai_change_log[0].before_state, { cleared: true }, 'the saved copy is cleared after Undo');
});

test('deleting a milestone unlinks its tasks; Undo restores it and re-links them', async () => {
  const { tables, ai } = setup();
  const { entry } = await ai.apply(proposal('milestone', 'm1', 'Chapter 1'));
  assert.equal(tables.milestones.length, 0);
  assert.deepEqual(tables.tasks.filter(t => t.goal_id === 'g1').map(t => t.milestone_id), [null, null]);
  await ai.undo(entry);
  assert.equal(tables.milestones[0].status, 'completed');
  assert.deepEqual(tables.tasks.filter(t => t.goal_id === 'g1').map(t => t.milestone_id), ['m1', 'm1']);
});

test('deleting a task removes its days; Undo restores them, without its milestone if that is gone', async () => {
  const { tables, ai } = setup();
  const { entry } = await ai.apply(proposal('task', 't1', 'Vocab drill'));
  assert.deepEqual(tables.task_occurrences.map(o => o.id).sort(), ['o3', 'o4']);
  tables.milestones = [];
  await ai.undo(entry);
  const t1 = tables.tasks.find(t => t.id === 't1');
  assert.equal(t1.milestone_id, null);
  assert.equal(tables.task_occurrences.find(o => o.id === 'o1').status, 'completed', 'completed history is back');
});

test('nothing is deleted if the item was renamed since, or the copy for Undo cannot be saved', async () => {
  const renamed = setup();
  renamed.tables.goals[0].title = 'Spanish (renamed)';
  await assert.rejects(renamed.ai.apply(proposal('goal', 'g1', 'Learn Spanish')), /changed since/);
  assert.equal(renamed.tables.goals.length, 2);
  const noLog = setup({ 'insert:ai_change_log': true });
  await assert.rejects(noLog.ai.apply(proposal('goal', 'g1', 'Learn Spanish')), /nothing was deleted/);
  assert.equal(noLog.tables.goals.length, 2);
});

test('if the delete itself fails, the log entry is marked as not done and its copy cleared', async () => {
  const { tables, ai } = setup({ 'delete:goals': true });
  await assert.rejects(ai.apply(proposal('goal', 'g1', 'Learn Spanish')), /Nothing was deleted/);
  assert.equal(tables.goals.length, 2);
  const log = tables.ai_change_log[0];
  assert.match(log.summary, /^Not deleted:/);
  assert.ok(log.undone_at);
  assert.deepEqual(log.before_state, { cleared: true });
});

test('Undo is refused when the copy was cleared or the parent goal is gone; a failed restore leaves nothing half-restored', async () => {
  const cleared = setup();
  const a = await cleared.ai.apply(proposal('task', 't1', 'Vocab drill'));
  await assert.rejects(cleared.ai.undo({ ...a.entry, before_state: { cleared: true } }), /no longer available/);
  const orphan = setup();
  const b = await orphan.ai.apply(proposal('task', 't1', 'Vocab drill'));
  orphan.tables.goals = orphan.tables.goals.filter(g => g.id !== 'g1');
  await assert.rejects(orphan.ai.undo(b.entry), /goal has been deleted/);
  const broken = setup();
  const c = await broken.ai.apply(proposal('goal', 'g1', 'Learn Spanish'));
  broken.faults['insert:avoidance_checkins'] = true;
  await assert.rejects(broken.ai.undo(c.entry), /nothing was restored/);
  assert.deepEqual(broken.tables.goals.map(g => g.id), ['g2']);
  assert.deepEqual(broken.tables.task_occurrences.map(o => o.id), ['o4']);
  assert.equal(broken.tables.ai_change_log[0].undone_at, null, 'still undoable later');
});
