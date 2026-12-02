const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const A = require('../ai-core.js');

const move = (oldDate, newDate) => ({
  id: 'p1', action: 'move_occurrence', summary: 'Move "Vocab drill"', reason: 'Busy day',
  target: { occurrence_id: 'o1', task_title: 'Vocab drill', goal_title: 'Spanish' },
  before: { scheduled_date: oldDate, scheduled_time: '09:00', status: 'pending' },
  after: { scheduled_date: newDate, scheduled_time: '09:00' },
});
const target = (oldDate, newDate) => ({
  id: 'p2', action: 'change_goal_target_date', summary: 'Change target', reason: '',
  target: { goal_id: 'g1', goal_title: 'Spanish' }, before: { target_date: oldDate }, after: { target_date: newDate },
});
const pause = (paused, goalId = 'g1') => ({
  id: 'p3', action: paused ? 'pause_goal' : 'resume_goal', summary: paused ? 'Pause' : 'Resume', reason: '',
  target: { goal_id: goalId, goal_title: goalId === 'g1' ? 'Spanish' : 'Running' },
  before: { status: paused ? 'active' : 'paused' }, after: { status: paused ? 'paused' : 'active' },
});
const snap = (extra = {}) => ({
  core: C, today: '2026-09-21', timezone: 'UTC', nowIso: '2026-09-21T15:00:00Z',
  goals: [
    { id: 'g1', title: 'Spanish', status: 'active' },
    { id: 'g2', title: 'Running', status: 'paused' },
    { id: 'g3', title: 'Reading', status: 'active' },
  ],
  tasks: [
    { id: 't1', goal_id: 'g1', title: 'Vocab drill', status: 'active', recurrence_type: 'daily', start_date: '2026-09-01', scheduled_time: '09:00:00' },
    { id: 't2', goal_id: 'g2', title: 'Morning run', status: 'active', recurrence_type: 'daily', start_date: '2026-09-01', scheduled_time: null },
    { id: 't3', goal_id: 'g3', title: 'Read chapter', status: 'active', recurrence_type: 'daily', start_date: '2026-09-01', scheduled_time: null },
  ],
  occurrences: [
    { id: 'o1', task_id: 't1', sequence_number: 21, scheduled_date: '2026-09-22', scheduled_time: '09:00:00', status: 'pending' },
    { id: 'o2', task_id: 't1', sequence_number: 23, scheduled_date: '2026-09-24', scheduled_time: '09:00:00', status: 'pending' },
    { id: 'o3', task_id: 't3', sequence_number: 22, scheduled_date: '2026-09-23', scheduled_time: null, status: 'pending' },
  ],
  periods: [],
  ...extra,
});
const all = (byDate) => Object.values(byDate).flat();
const kinds = (byDate) => all(byDate).map(e => e.kind);

// ---------- reply parsing ----------
test('plain text reply has no proposals', () => {
  assert.deepEqual(A.parseReply('  Hello there  '), { text: 'Hello there', proposals: [] });
});

test('reply with proposals splits text and JSON', () => {
  const reply = 'I suggest this.' + A.SEPARATOR + JSON.stringify({ proposals: [move('2026-09-22', '2026-09-24')] });
  const r = A.parseReply(reply);
  assert.equal(r.text, 'I suggest this.');
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].id, 'p1');
});

test('text shown while streaming never includes the separator or partial JSON', () => {
  assert.equal(A.visibleText('Hello'), 'Hello');
  assert.equal(A.visibleText('Hello' + A.SEPARATOR + '{"propo'), 'Hello');
  assert.equal(A.visibleText(A.SEPARATOR + '{"proposals":[]}'), '');
});

test('malformed or invalid proposals are dropped but the text survives', () => {
  assert.deepEqual(A.parseReply('Hi' + A.SEPARATOR + '{not json'), { text: 'Hi', proposals: [] });
  assert.deepEqual(A.parseReply('Hi' + A.SEPARATOR + '{"proposals":"x"}'), { text: 'Hi', proposals: [] });
  const bad = [
    null, 5, {}, { ...move('2026-09-22', '2026-09-24'), action: 'delete_goal' },
    { ...move('2026-09-22', '2026-09-24'), summary: 42 },
    { ...move('2026-09-22', '2026-09-24'), after: { scheduled_date: 'tomorrow' } },
    { ...target(null, '2026-12-01'), after: { target_date: null } },
    { ...pause(true), target: {} },
  ];
  const r = A.parseReply('Hi' + A.SEPARATOR + JSON.stringify({ proposals: [...bad, move('2026-09-22', '2026-09-24')] }));
  assert.equal(r.proposals.length, 1);
});

test('at most ten proposals are kept', () => {
  const many = Array.from({ length: 12 }, () => move('2026-09-22', '2026-09-24'));
  assert.equal(A.parseReply('x' + A.SEPARATOR + JSON.stringify({ proposals: many })).proposals.length, 10);
});

test('history entries mention suggestions and history keeps the last ten', () => {
  assert.equal(A.historyEntry('Sure.', []), 'Sure.');
  assert.equal(A.historyEntry('', [{ summary: 'Pause "X"' }]), '(I suggested: Pause "X".)');
  // Small spoken changes applied without review are remembered as done, not as suggestions.
  const quick = { summary: 'Move "Gym" to Mon', quick: true }, big = { summary: 'Shift 5 tasks' };
  assert.equal(A.historyEntry('Done.', [quick, big], (p) => p.quick), 'Done. (Done: Move "Gym" to Mon.) (I suggested: Shift 5 tasks.)');
  const h = Array.from({ length: 15 }, (_, i) => ({ role: 'user', content: String(i) }));
  assert.equal(A.trimHistory(h).length, 10);
  assert.equal(A.trimHistory(h)[0].content, '5');
});

// ---------- previews: move ----------
test('move within one week shows a single week with changing, ghost and moved items', () => {
  const p = A.buildPreview(move('2026-09-22', '2026-09-24'), snap());
  assert.equal(p.mode, 'week');
  assert.equal(p.rows.length, 1);
  assert.equal(p.dates.length, 7);
  assert.equal(p.caption, 'Week of Sep 21');
  assert.deepEqual(p.touched, ['2026-09-22', '2026-09-24']);
  assert.equal(p.before['2026-09-22'].find(e => e.key === 'o1').kind, 'changing');
  assert.equal(p.after['2026-09-22'].find(e => e.kind === 'ghost').label, 'Vocab drill');
  assert.equal(p.after['2026-09-22'].some(e => e.key === 'o1'), false);
  // The other Vocab drill on Sep 24 stays, and the moved one joins it.
  assert.deepEqual(p.after['2026-09-24'].map(e => e.kind).sort(), ['moved', 'plain']);
  assert.equal(p.after['2026-09-23'].length, 1); // unrelated task unchanged
  assert.ok(!kinds(p.before).includes('moved'));
});

test('move to another week of the same month shows the whole month', () => {
  const p = A.buildPreview(move('2026-09-22', '2026-09-29'), snap());
  assert.equal(p.mode, 'month');
  assert.equal(p.rows.length, 6);
  assert.equal(p.dates.length, 42);
  assert.equal(p.focusMonth, '2026-09');
  assert.equal(p.caption, 'September 2026');
});

test('move across distant dates shows two separate weeks in date order', () => {
  const p = A.buildPreview(move('2026-12-15', '2026-09-22'), snap());
  assert.equal(p.mode, 'weeks');
  assert.equal(p.rows.length, 2);
  assert.ok(p.rows[0][0] < p.rows[1][0]);
  assert.match(p.caption, /^Weeks of Sep 21 and Dec 14$/);
});

test('move still previews when the task is not in the local data', () => {
  const p = A.buildPreview(move('2026-09-22', '2026-09-24'), snap({ occurrences: [], tasks: [] }));
  assert.equal(p.before['2026-09-22'].length, 1);
  assert.equal(p.before['2026-09-22'][0].kind, 'changing');
  assert.equal(p.after['2026-09-24'][0].kind, 'moved');
});

test('tasks from inactive goals do not appear on the previewed calendar', () => {
  const p = A.buildPreview(move('2026-09-22', '2026-09-24'), snap({
    occurrences: [...snap().occurrences, { id: 'o9', task_id: 't2', sequence_number: 21, scheduled_date: '2026-09-23', scheduled_time: null, status: 'pending' }],
  }));
  assert.equal(all(p.after).some(e => e.label === 'Morning run'), false);
});

// ---------- previews: target date ----------
test('target date change shows the new month with old and new markers', () => {
  const p = A.buildPreview(target('2026-09-25', '2026-09-30'), snap());
  assert.equal(p.mode, 'month');
  assert.equal(p.caption, 'September 2026');
  assert.equal(p.before['2026-09-25'].find(e => e.kind === 'target').label, 'Target: Spanish');
  assert.equal(p.after['2026-09-30'].find(e => e.kind === 'target-new').label, 'Target: Spanish');
  assert.equal(p.after['2026-09-25'].find(e => e.kind === 'ghost').label, 'Target: Spanish');
  assert.ok(!kinds(p.before).includes('target-new'));
});

test('target date captions cover an old date in another month and no old date', () => {
  assert.match(A.buildPreview(target('2026-12-01', '2026-10-15'), snap()).caption, /^October 2026 · Currently Dec 1, 2026$/);
  const none = A.buildPreview(target(null, '2026-10-15'), snap());
  assert.match(none.caption, /No target date is set yet/);
  assert.deepEqual(none.legend.before, []);
});

// ---------- previews: pause and resume ----------
test('pausing marks only that goal\'s tasks as hidden in the next two weeks', () => {
  const p = A.buildPreview(pause(true), snap());
  assert.equal(p.mode, 'fortnight');
  assert.equal(p.dates.length, 14);
  assert.equal(p.dates[0], '2026-09-21');
  assert.equal(all(p.after).filter(e => e.kind === 'paused').length, 2);
  assert.equal(all(p.after).filter(e => e.kind === 'plain').length, 1);
  assert.equal(kinds(p.before).every(k => k === 'plain'), true);
  assert.match(p.note, /2 scheduled tasks/);
});

test('pausing leaves days that already passed untouched', () => {
  // Wednesday: Tuesday's task is in the past, Thursday's is still ahead.
  const p = A.buildPreview(pause(true), snap({ today: '2026-09-23' }));
  assert.equal(p.after['2026-09-22'][0].kind, 'plain');
  assert.equal(p.after['2026-09-24'].find(e => e.key === 'o2').kind, 'paused');
  assert.equal(all(p.after).filter(e => e.kind === 'paused').length, 1);
  assert.match(p.note, /^1 scheduled task from/);
});

test('pausing a goal with nothing scheduled says so', () => {
  const p = A.buildPreview(pause(true), snap({ occurrences: [] }));
  assert.match(p.note, /no scheduled tasks/);
  assert.deepEqual(p.legend.after, []);
});

test('resuming shows repeating tasks coming back from today, never earlier', () => {
  const s = snap({ periods: [{ goal_id: 'g2', paused_at: '2026-09-10T10:00:00Z', resumed_at: null }] });
  const p = A.buildPreview(pause(false, 'g2'), s);
  const back = all(p.after).filter(e => e.kind === 'returning');
  assert.equal(back.length, 14);
  assert.ok(back.every(e => e.date >= '2026-09-21'));
  assert.equal(all(p.before).filter(e => e.label === 'Morning run').length, 0);
  assert.match(p.note, /14 tasks/);
});

test('resuming does not double count an occurrence that already exists', () => {
  const s = snap({
    periods: [{ goal_id: 'g2', paused_at: '2026-09-10T10:00:00Z', resumed_at: null }],
    occurrences: [...snap().occurrences, { id: 'o8', task_id: 't2', sequence_number: 25, scheduled_date: '2026-09-26', scheduled_time: null, status: 'pending' }],
  });
  const back = all(A.buildPreview(pause(false, 'g2'), s).after).filter(e => e.kind === 'returning');
  assert.equal(back.length, 14);
  assert.equal(back.filter(e => e.date === '2026-09-26').length, 1);
});

// ---------- previews: no data ----------
test('preview returns null without usable planner data', () => {
  assert.equal(A.buildPreview(move('2026-09-22', '2026-09-24'), null), null);
  assert.equal(A.buildPreview(move('2026-09-22', '2026-09-24'), { core: C }), null);
  assert.equal(A.buildPreview({ ...move('2026-09-22', '2026-09-24'), action: 'nope' }, snap()), null);
});

// ---------- goal drafts ----------
const draftPlan = () => ({
  id: 'd1', action: 'create_goal_plan', summary: 'Create the goal "Pass exam" with 2 milestones and 3 tasks', reason: 'Plan',
  target: { goal_title: 'Pass exam' }, before: {},
  after: {
    goal: { goal_type: 'pursuit', title: 'Pass exam', description: null, target_date: '2026-10-02', start_date: null },
    milestones: [{ ref: 'a', title: 'Read', description: null, target_date: '2026-09-30' }, { ref: 'b', title: 'Practice', description: null, target_date: null }],
    tasks: [
      { ref: 't1', title: 'Read 20 pages', milestone_ref: 'a', milestone_id: null, recurrence_type: 'daily', interval_days: null, days_of_week: null, start_date: '2026-09-22', end_date: null, scheduled_time: '19:30' },
      { ref: 't2', title: 'Questions', milestone_ref: 'b', milestone_id: null, recurrence_type: 'weekly', interval_days: null, days_of_week: [1, 3], start_date: '2026-09-22', end_date: null, scheduled_time: null },
      { ref: 't3', title: 'Mock', milestone_ref: null, milestone_id: null, recurrence_type: 'once', interval_days: null, days_of_week: null, start_date: '2026-09-28', end_date: null, scheduled_time: null },
    ],
  },
});
const withDraft = (p) => `Here is a plan.${A.SEPARATOR}${JSON.stringify({ proposals: [p] })}`;

test('draft proposals are accepted when well formed and dropped when malformed', () => {
  assert.equal(A.parseReply(withDraft(draftPlan())).proposals.length, 1);
  const noGoal = draftPlan(); delete noGoal.after.goal;
  const badTask = draftPlan(); badTask.after.tasks[0].recurrence_type = 'hourly';
  const tooMany = draftPlan(); tooMany.after.tasks = Array.from({ length: 201 }, (_, i) => ({ ...draftPlan().after.tasks[0], ref: 'x' + i }));
  const dupRef = draftPlan(); dupRef.after.milestones[1].ref = 'a';
  const emptyAdd = { ...draftPlan(), action: 'add_to_goal', target: { goal_id: 'g1', goal_title: 'X' }, after: { milestones: [], tasks: [] } };
  for (const p of [noGoal, badTask, tooMany, dupRef, emptyAdd]) assert.equal(A.parseReply(withDraft(p)).proposals.length, 0);
});

test('unticking a milestone also removes its tasks', () => {
  const p = draftPlan();
  const all = A.chosenItems(p);
  assert.equal(all.milestones.length, 2); assert.equal(all.tasks.length, 3);
  const sel = { milestones: new Set(['b']), tasks: new Set(['t1', 't2', 't3']) };
  const some = A.chosenItems(p, sel);
  assert.deepEqual(some.tasks.map(t => t.ref), ['t2', 't3']);
});

test('recurrenceText describes schedules in plain language', () => {
  const t = draftPlan().after.tasks;
  assert.equal(A.recurrenceText(C, t[0]), 'Daily at 7:30 PM, from Sep 22');
  assert.equal(A.recurrenceText(C, t[1]), 'Mon, Wed, from Sep 22');
  assert.equal(A.recurrenceText(C, t[2]), 'One time on Sep 28');
  assert.equal(A.recurrenceText(C, { ...t[0], recurrence_type: 'every_n_days', interval_days: 3, end_date: '2026-12-01' }), 'Every 3 days at 7:30 PM, from Sep 22 until Dec 1');
});

test('draft preview adds new tasks and milestone dates, and follows the selection', () => {
  const s = snap();
  const full = A.buildPreview(draftPlan(), s);
  assert.equal(full.mode, 'fortnight');
  const newOf = (m) => Object.values(m.after).flat().filter(e => e.kind === 'new');
  assert.ok(newOf(full).some(e => e.label === 'Read 20 pages'));
  assert.ok(Object.values(full.after).flat().some(e => e.kind === 'target-new' && e.label === 'Milestone: Read'));
  assert.equal(Object.values(full.before).flat().filter(e => e.kind === 'new').length, 0);
  const onlyLoose = A.buildPreview(draftPlan(), s, { milestones: new Set(), tasks: new Set(['t1', 't3']) });
  assert.deepEqual(newOf(onlyLoose).map(e => e.label), ['Mock']);
  const noTasks = A.buildPreview(draftPlan(), s, { milestones: new Set(), tasks: new Set() });
  assert.ok(noTasks.note);
});

test('a draft that starts later shows the weeks where it begins', () => {
  const p = draftPlan();
  p.after.tasks.forEach(t => { t.start_date = '2026-11-02'; });
  p.after.milestones.forEach(m => { m.target_date = null; });
  p.after.goal.target_date = null;
  const m = A.buildPreview(p, snap());
  assert.ok(m.dates.includes('2026-11-02'));
  assert.ok(Object.values(m.after).flat().some(e => e.kind === 'new'));
});

test('history state: undone, available, or expired', () => {
  const now = Date.parse('2026-09-21T12:00:00Z');
  assert.equal(A.historyState({ undone_at: '2026-09-21T11:00:00Z', undo_expires_at: '2026-09-22T00:00:00Z' }, now), 'undone');
  assert.equal(A.historyState({ undone_at: null, undo_expires_at: '2026-09-22T00:00:00Z' }, now), 'available');
  assert.equal(A.historyState({ undone_at: null, undo_expires_at: '2026-09-21T11:59:59Z' }, now), 'expired');
  assert.equal(A.historyState({ undone_at: null, undo_expires_at: 'garbage' }, now), 'expired');
});

// ---------- bulk changes ----------
const bItem = (id, from, to, toStatus = 'pending', goal = 'g1') => ({
  occurrence_id: id, task_title: 'Task ' + id, goal_id: goal, goal_title: goal === 'g1' ? 'Spanish' : 'Reading',
  before: { scheduled_date: from, scheduled_time: null, status: 'pending' }, after: { scheduled_date: to, scheduled_time: null, status: toStatus },
});
const bulkProp = (items) => ({ id: 'b1', action: 'bulk_change', summary: 'Move tasks (' + items.length + ' tasks)', reason: '', target: { label: 'All active goals' }, before: {}, after: { kind: 'shift', items, excluded: 1 } });
const withBulk = (p) => `Here.${A.SEPARATOR}${JSON.stringify({ proposals: [p] })}`;

test('bulk proposals are accepted when well formed and dropped otherwise', () => {
  assert.equal(A.parseReply(withBulk(bulkProp([bItem('a', '2026-09-22', '2026-09-24')]))).proposals.length, 1);
  const bad = [
    bulkProp([]), bulkProp(Array.from({ length: 501 }, (_, i) => bItem('x' + i, '2026-09-22', '2026-09-24'))),
    bulkProp([bItem('a', '2026-09-22', '2026-09-24'), bItem('a', '2026-09-23', '2026-09-24')]),
    bulkProp([{ ...bItem('a', '2026-09-22', '2026-09-24'), after: { scheduled_date: 'soon', status: 'pending' } }]),
    bulkProp([{ ...bItem('a', '2026-09-22', '2026-09-24'), after: { scheduled_date: '2026-09-24', status: 'finished' } }]),
  ];
  for (const p of bad) assert.equal(A.parseReply(withBulk(p)).proposals.length, 0);
});

test('bulk preview shows moved, old and skipped spots, and follows the selection', () => {
  const s = snap();
  const p = bulkProp([bItem('a', '2026-09-22', '2026-09-24'), bItem('b', '2026-09-22', '2026-09-22', 'skipped'), bItem('c', '2026-09-23', '2026-09-25')]);
  const m = A.buildPreview(p, s);
  const flat = (v) => Object.values(m[v]).flat();
  assert.ok(flat('after').some(e => e.kind === 'moved' && e.date === '2026-09-24'));
  assert.ok(flat('after').some(e => e.kind === 'ghost' && e.date === '2026-09-22'));
  assert.ok(flat('after').some(e => e.kind === 'skipped' && e.date === '2026-09-22'));
  assert.ok(flat('before').some(e => e.kind === 'changing' && e.label === 'Task a'));
  assert.match(m.note, /left out/);
  const one = A.buildPreview(p, s, new Set(['c']));
  assert.equal(Object.values(one.after).flat().filter(e => e.kind === 'moved').length, 1);
  assert.equal(A.chosenBulk(p, new Set(['a', 'c'])).length, 2);
  assert.equal(A.chosenBulk(p).length, 3);
});

test('bulk preview reports changes that fall outside the weeks shown', () => {
  const p = bulkProp([bItem('a', '2026-09-22', '2026-09-24'), bItem('z', '2026-09-22', '2027-03-01')]);
  const m = A.buildPreview(p, snap());
  assert.ok(m.dates.length <= 35);
  assert.match(m.note, /outside the weeks shown/);
});
