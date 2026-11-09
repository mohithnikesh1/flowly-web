// Page-side recording by chat: proposal parsing, score preview, task preview, apply and undo.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const A = require('../ai-core.js');
const AiApply = require('../ai-apply.js');

const TODAY = '2026-09-21';
const checkinProposal = (date, status, before = { status: null, note: null }, note = null) => ({
  id: 'p1', action: 'log_checkin', summary: 'Save check-in', reason: '',
  target: { goal_id: 'g3', goal_title: 'Cut soda', checkin_date: date }, before, after: { status, note },
});
const taskProposal = (status = 'completed', before = { status: 'missed', scheduled_date: '2026-09-20', scheduled_time: '09:00' }) => ({
  id: 'p2', action: 'set_task_status', summary: 'Mark task', reason: '',
  target: { occurrence_id: 'o1', task_title: 'Vocab drill', goal_title: 'Spanish' }, before, after: { status },
});

// ---------- parsing ----------
test('recording proposals are accepted when well formed and dropped when malformed', () => {
  const good = [checkinProposal(TODAY, 'clean'), checkinProposal(TODAY, 'relapse', { status: 'missed', note: null }, 'Rough day'), taskProposal('skipped')];
  const bad = [
    checkinProposal(TODAY, 'missed'),
    checkinProposal('not-a-date', 'clean'),
    { ...checkinProposal(TODAY, 'clean'), after: { status: 'clean', note: 5 } },
    taskProposal('pending'),
    taskProposal('completed', { status: 'completed', scheduled_date: TODAY }),
  ];
  const reply = A.parseReply('Here you go' + A.SEPARATOR + JSON.stringify({ proposals: [...good, ...bad] }));
  assert.deepEqual(reply.proposals.map(p => p.action), ['log_checkin', 'log_checkin', 'set_task_status']);
});

// ---------- score preview ----------
const snap = (checkins) => ({
  core: C, today: TODAY, timezone: 'UTC', periods: [], tasks: [], occurrences: [],
  goals: [{ id: 'g3', title: 'Cut soda', goal_type: 'avoidance', status: 'active', start_date: '2026-09-18' }],
  checkins: checkins.map(([d, s]) => ({ goal_id: 'g3', checkin_date: d, status: s })),
});

test('score preview: logging today extends the streak', () => {
  const s = snap([['2026-09-18', 'clean'], ['2026-09-19', 'clean'], ['2026-09-20', 'clean']]);
  const impact = A.checkinImpact(checkinProposal(TODAY, 'clean'), s);
  assert.deepEqual([impact.before.score, impact.before.current], [56, 3]);
  assert.deepEqual([impact.after.score, impact.after.current], [58, 4]);
});

test('score preview: replacing a past day with a lapse recalculates from that day on', () => {
  const s = snap([['2026-09-18', 'clean'], ['2026-09-19', 'clean'], ['2026-09-20', 'clean']]);
  const impact = A.checkinImpact(checkinProposal('2026-09-20', 'relapse', { status: 'clean', note: null }), s);
  assert.deepEqual([impact.after.score, impact.after.current, impact.after.longest], [44, 0, 2]);
});

test('score preview is unavailable without check-in data instead of guessing', () => {
  assert.equal(A.checkinImpact(checkinProposal(TODAY, 'clean'), { ...snap([]), checkins: undefined }), null);
});

// ---------- task preview ----------
test('task preview marks the task done in its week and leaves other tasks alone', () => {
  const s = {
    core: C, today: TODAY, timezone: 'UTC', periods: [], checkins: [],
    goals: [{ id: 'g1', title: 'Spanish', status: 'active' }],
    tasks: [{ id: 't1', goal_id: 'g1', title: 'Vocab drill', status: 'active' }, { id: 't2', goal_id: 'g1', title: 'Listen', status: 'active' }],
    occurrences: [
      { id: 'o1', task_id: 't1', scheduled_date: '2026-09-20', scheduled_time: '09:00:00', status: 'missed' },
      { id: 'o9', task_id: 't2', scheduled_date: '2026-09-19', scheduled_time: null, status: 'pending' },
    ],
  };
  const done = A.buildPreview(taskProposal('completed'), s);
  const kinds = (byDate) => Object.values(byDate).flat().map(e => `${e.key}:${e.kind}`).sort();
  assert.equal(done.mode, 'week');
  assert.deepEqual(kinds(done.before), ['o1:changing', 'o9:plain']);
  assert.deepEqual(kinds(done.after), ['o1:done', 'o9:plain']);
  assert.deepEqual(kinds(A.buildPreview(taskProposal('skipped'), s).after), ['o1:skipped', 'o9:plain']);
});

// ---------- apply and undo ----------
function fakeClient(tables) {
  let ids = 0;
  const builder = (name) => {
    const state = { op: 'select', filters: [], values: null };
    const run = () => {
      const rows = tables[name];
      const hit = rows.filter(r => state.filters.every(f => f(r)));
      if (state.op === 'insert') { const row = { id: `${name}-${++ids}`, undone_at: null, undo_expires_at: new Date(Date.now() + 864e5).toISOString(), ...state.values }; rows.push(row); return { data: [row], error: null }; }
      if (state.op === 'update') { hit.forEach(r => Object.assign(r, state.values)); return { data: hit.map(r => ({ id: r.id })), error: null }; }
      if (state.op === 'delete') { tables[name] = rows.filter(r => !hit.includes(r)); return { data: hit.map(r => ({ id: r.id })), error: null }; }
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

function setup() {
  const tables = {
    goals: [
      { id: 'g1', user_id: 'u1', status: 'active', goal_type: 'pursuit', start_date: null },
      { id: 'g3', user_id: 'u1', status: 'active', goal_type: 'avoidance', start_date: '2026-09-01' },
    ],
    tasks: [{ id: 't1', goal_id: 'g1', status: 'active' }],
    task_occurrences: [{ id: 'o1', user_id: 'u1', task_id: 't1', status: 'missed', scheduled_date: '2026-09-20', scheduled_time: '09:00:00', completed_at: null }],
    avoidance_checkins: [{ id: 'c1', user_id: 'u1', goal_id: 'g3', checkin_date: '2026-09-20', status: 'clean', note: 'Felt fine' }],
    goal_pause_periods: [], milestones: [], ai_change_log: [],
  };
  const db = {
    client: fakeClient(tables), user: { id: 'u1' }, timezone: 'UTC',
    async read() { return { ...tables }; },
  };
  const core = { ...C, today: () => TODAY };
  return { tables, ai: AiApply.create({ db, core }) };
}
const checkinRow = (tables, date) => tables.avoidance_checkins.find(c => c.goal_id === 'g3' && c.checkin_date === date);

test('a new check-in is saved and logged, and Undo removes it', async () => {
  const { tables, ai } = setup();
  const { entry, firstDate } = await ai.apply(checkinProposal(TODAY, 'difficult_day', { status: null, note: null }, 'Strong urge after dinner'), { includeNote: true });
  assert.equal(firstDate, TODAY);
  assert.deepEqual([checkinRow(tables, TODAY).status, checkinRow(tables, TODAY).note], ['difficult_day', 'Strong urge after dinner']);
  assert.equal(entry.action, 'log_checkin');
  assert.equal(entry.target_id, 'g3');
  assert.deepEqual(entry.before_state, { checkin_date: TODAY, status: null, note: null });
  await ai.undo(entry);
  assert.equal(checkinRow(tables, TODAY), undefined);
  assert.ok(entry.undone_at);
});

test('replacing a check-in with the note unticked keeps the old note, and Undo restores the old result', async () => {
  const { tables, ai } = setup();
  const p = checkinProposal('2026-09-20', 'relapse', { status: 'clean', note: 'Felt fine' }, 'Had one at lunch');
  const { entry } = await ai.apply(p, { includeNote: false });
  assert.deepEqual([checkinRow(tables, '2026-09-20').status, checkinRow(tables, '2026-09-20').note], ['relapse', 'Felt fine']);
  await ai.undo(entry);
  assert.deepEqual([checkinRow(tables, '2026-09-20').status, checkinRow(tables, '2026-09-20').note], ['clean', 'Felt fine']);
});

test('a check-in is refused if it changed after the suggestion, or the goal is no longer active', async () => {
  const stale = setup();
  await assert.rejects(stale.ai.apply(checkinProposal('2026-09-20', 'relapse', { status: 'missed', note: null })), /has changed since/);
  assert.equal(checkinRow(stale.tables, '2026-09-20').status, 'clean');
  const paused = setup();
  paused.tables.goals[1].status = 'paused';
  await assert.rejects(paused.ai.apply(checkinProposal(TODAY, 'clean')), /no longer an active avoidance goal/);
  assert.equal(checkinRow(paused.tables, TODAY), undefined);
  const pausedDay = setup();
  pausedDay.tables.goal_pause_periods.push({ goal_id: 'g3', paused_at: '2026-09-19', resumed_at: null });
  await assert.rejects(pausedDay.ai.apply(checkinProposal(TODAY, 'clean')), /paused period/);
});

test('Undo of a check-in is refused if it was edited afterwards', async () => {
  const { tables, ai } = setup();
  const { entry } = await ai.apply(checkinProposal(TODAY, 'clean'));
  checkinRow(tables, TODAY).status = 'relapse';
  await assert.rejects(ai.undo(entry), /edited since/);
  assert.equal(checkinRow(tables, TODAY).status, 'relapse');
});

test('a task is marked done with a completion time, and Undo puts it back as missed', async () => {
  const { tables, ai } = setup();
  const { entry, firstDate } = await ai.apply(taskProposal('completed'));
  const occ = tables.task_occurrences[0];
  assert.equal(firstDate, '2026-09-20');
  assert.equal(occ.status, 'completed');
  assert.ok(occ.completed_at);
  assert.deepEqual(entry.before_state, { status: 'missed', scheduled_date: '2026-09-20' });
  await ai.undo(entry);
  assert.deepEqual([occ.status, occ.completed_at], ['missed', null]);
});

test('task results are refused when the task changed, and Undo is refused after an edit', async () => {
  const stale = setup();
  stale.tables.task_occurrences[0].status = 'skipped';
  await assert.rejects(stale.ai.apply(taskProposal('completed')), /changed since/);
  assert.equal(stale.tables.task_occurrences[0].status, 'skipped');
  const edited = setup();
  const { entry } = await edited.ai.apply(taskProposal('skipped'));
  edited.tables.task_occurrences[0].scheduled_date = '2026-09-25';
  await assert.rejects(edited.ai.undo(entry), /changed since/);
});
