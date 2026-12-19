// Quick add parser, search and shortcut guard. Pure logic loaded in a vm; no browser.
// Weekday anchors below are written down independently: 2026-01-01 was a Thursday, so 2026-12-14 is a Monday;
// 2027-01-10 is a Sunday; 2028-02-29 is a Tuesday.
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');

function load({ withDocument = false } = {}) {
  const listeners = [], ctx = {};
  if (withDocument) {
    ctx.document = {
      createElement() { throw new Error('not used'); }, addEventListener(name, fn) { listeners.push([name, fn]); },
      els: {}, getElementById(id) { return this.els[id] || null; }, querySelector(sel) { return this.found[sel] || null; }, found: {}, activeElement: null,
    };
  }
  const c = vm.createContext({ console, Intl, Date, Math, Map, Set, Promise, ...ctx });
  c.window = c;
  for (const f of ['planner-core.js', 'planner-quick.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), c, { filename: f });
  // Results are copied into this realm so deepEqual does not trip over the vm's own Array prototype.
  const raw = c.PlannerQuick, J = x => JSON.parse(JSON.stringify(x));
  const Q = { ...raw, parse: (t, o) => J(raw.parse(t, o)), search: (t, d, l) => J(raw.search(t, d, l)) };
  return { c, Q, C: c.PlannerCore, listeners };
}
const { Q, C } = load();
const T = '2026-12-14'; // Monday
const goals = [{ id: 'g1', title: 'Fitness', status: 'active' }, { id: 'g2', title: 'Finish thesis', status: 'active' }, { id: 'g3', title: 'Fiction', status: 'paused' }, { id: 'g4', title: 'Fit for the trail', status: 'active' }];
const P = (text, extra = {}) => Q.parse(text, { today: T, goals, lastGoalId: 'g2', ...extra });
const dow = d => new Date(C.parseDate(d)).getUTCDay();
const kinds = p => p.tokens.map(t => t.kind).sort();

test('anchors: the weekday maths used here agrees with the written-down calendar', () => {
  assert.equal(dow('2026-12-14'), 1); assert.equal(dow('2027-01-10'), 0); assert.equal(dow('2028-02-29'), 2);
});

test('the main example', () => {
  const p = P('read ch 4 every tue 7pm');
  assert.deepEqual({ ...p, tokens: undefined }, { title: 'Read ch 4', start_date: '2026-12-15', scheduled_time: '19:00', recurrence_type: 'weekly', interval_days: null, days_of_week: [2], goal_id: 'g2', tokens: undefined });
  assert.deepEqual(kinds(p), ['repeat', 'time']);
  const t = p.tokens.find(x => x.kind === 'repeat'); assert.equal('read ch 4 every tue 7pm'.slice(t.from, t.to), 'every tue');
});

test('plain text with nothing to understand', () => {
  const p = P('buy milk');
  assert.equal(p.title, 'Buy milk'); assert.equal(p.start_date, T); assert.equal(p.scheduled_time, null);
  assert.equal(p.recurrence_type, 'once'); assert.equal(p.interval_days, null); assert.equal(p.days_of_week, null); assert.deepEqual(p.tokens, []);
  assert.equal(P('').title, ''); assert.equal(P('   ').title, '');
});

test('today, tonight, tomorrow', () => {
  assert.equal(P('call mom today').start_date, T);
  const n = P('dinner tonight'); assert.equal(n.start_date, T); assert.equal(n.scheduled_time, null); assert.equal(n.title, 'Dinner');
  assert.equal(P('call mom tomorrow').start_date, '2026-12-15'); assert.equal(P('call mom tmrw').start_date, '2026-12-15');
  assert.equal(Q.parse('x tomorrow', { today: '2026-12-31', goals }).start_date, '2027-01-01');
  assert.equal(Q.parse('x tomorrow', { today: '2028-02-28', goals }).start_date, '2028-02-29');
  assert.equal(Q.parse('x tomorrow', { today: '2027-02-28', goals }).start_date, '2027-03-01');
  assert.equal(P('Tomorrow, call mom').title, 'Call mom');
});

test('weekday names: next occurrence, today only if it is today', () => {
  assert.equal(P('gym tue').start_date, '2026-12-15');
  assert.equal(P('gym mon').start_date, T); // today is a Monday
  assert.equal(P('gym monday').start_date, T);
  assert.equal(P('gym thursday').start_date, '2026-12-17');
  assert.equal(P('gym fri').start_date, '2026-12-18');
  assert.equal(P('gym sun').start_date, '2026-12-20');
  for (const w of ['mon', 'tue', 'tues', 'wed', 'weds', 'thu', 'thur', 'thurs', 'fri']) { const d = P('gym ' + w).start_date; assert.ok(d >= T && C.daysBetween(T, d) < 7, w); }
  // every weekday name, from a Tuesday and a Saturday
  for (const start of ['2026-12-15', '2026-12-19']) for (const [name, n] of [['sunday', 0], ['monday', 1], ['tuesday', 2], ['wednesday', 3], ['thursday', 4], ['friday', 5], ['saturday', 6]]) {
    const d = Q.parse('x on ' + name, { today: start, goals }).start_date;
    assert.equal(dow(d), n, name); assert.ok(d >= start && C.daysBetween(start, d) < 7);
  }
  assert.equal(Q.parse('gym tue', { today: '2026-12-15', goals }).start_date, '2026-12-15');
});

test('"next tue" is strictly after this week, bare "tue" is the next occurrence', () => {
  assert.equal(P('gym next tue').start_date, '2026-12-22'); // Monday + next Tue
  assert.equal(P('gym next mon').start_date, '2026-12-21');
  assert.equal(P('gym next sun').start_date, '2026-12-27');
  assert.equal(Q.parse('gym next tue', { today: '2026-12-15', goals }).start_date, '2026-12-22'); // on a Tuesday
  assert.equal(Q.parse('gym next fri', { today: '2026-12-19', goals }).start_date, '2026-12-25'); // on a Saturday
  assert.equal(P('gym next tue').title, 'Gym');
});

test('fractions and page counts are not dates', () => {
  for (const [text, title] of [['buy 1/2 gallon milk', 'Buy 1/2 gallon milk'], ['add 3/4 cup flour', 'Add 3/4 cup flour'], ['read pages 10/12', 'Read pages 10/12'], ['read pages 1/12', 'Read pages 1/12']]) {
    const p = P(text); assert.equal(p.title, title); assert.equal(p.start_date, T, text);
  }
  assert.equal(P('essay due 12/20').start_date, '2026-12-20'); assert.equal(P('essay due 12/20').title, 'Essay');
  assert.equal(P('party 12/20 7pm').start_date, '2026-12-20'); assert.equal(P('rent by 10/12').start_date, '2027-10-12');
});
test('month and day: "dec 20", "12/20", ordinals', () => {
  assert.equal(P('party dec 20').start_date, '2026-12-20');
  assert.equal(P('party december 20th').start_date, '2026-12-20');
  assert.equal(P('party 20th dec').start_date, '2026-12-20');
  assert.equal(P('party on 12/20').start_date, '2026-12-20');
  assert.equal(P('party on 12/20').title, 'Party');
  assert.equal(P('pay rent jan 1').start_date, '2027-01-01');
  assert.equal(P('pay rent dec 14').start_date, T); // today counts
  assert.equal(P('call dec 13').start_date, '2027-12-13'); // passed this year: next year
  assert.equal(Q.parse('x on 12/20', { today: '2026-12-21', goals }).start_date, '2027-12-20');
  assert.equal(Q.parse('x jan 31', { today: '2026-12-14', goals }).start_date, '2027-01-31');
});

test('month ends and the leap day', () => {
  assert.equal(Q.parse('x feb 29', { today: '2027-01-10', goals }).start_date, '2028-02-29');
  assert.equal(Q.parse('x feb 29', { today: '2028-02-29', goals }).start_date, '2028-02-29');
  assert.equal(Q.parse('x feb 29', { today: '2028-03-01', goals }).start_date, '2032-02-29');
  assert.equal(Q.parse('x on 2/29', { today: '2026-12-14', goals }).start_date, '2028-02-29');
  assert.equal(Q.parse('x feb 28', { today: '2028-03-01', goals }).start_date, '2029-02-28');
  assert.equal(Q.parse('x apr 30', { today: '2026-05-01', goals }).start_date, '2027-04-30');
  assert.equal(Q.parse('x in 3 days', { today: '2026-12-30', goals }).start_date, '2027-01-02');
  assert.equal(Q.parse('x in 3 days', { today: '2026-02-27', goals }).start_date, '2026-03-02');
  assert.equal(Q.parse('x in 3 days', { today: '2028-02-27', goals }).start_date, '2028-03-01');
  assert.equal(Q.parse('x in 2 weeks', { today: '2026-12-25', goals }).start_date, '2027-01-08');
  assert.equal(Q.parse('x in 1 day', { today: '2026-12-31', goals }).start_date, '2027-01-01');
  // impossible dates are not dates at all
  for (const bad of ['feb 30', '2/30', 'dec 32', 'apr 31', '13/1', '0/5']) { const p = P('x ' + bad); assert.equal(p.start_date, T, bad); assert.equal(p.tokens.length, 0, bad); assert.equal(p.title, 'X ' + bad, bad); }
});

test('year rollover for weekly repeats and for named dates across a new year', () => {
  const p = Q.parse('stretch every fri', { today: '2026-12-30', goals });
  assert.equal(p.start_date, '2027-01-01'); assert.equal(dow(p.start_date), 5);
  const q = Q.parse('stretch every mon wed fri', { today: '2026-12-31', goals });
  assert.equal(q.start_date, '2027-01-01'); assert.deepEqual(q.days_of_week, [1, 3, 5]);
});

test('explicit years belong to the date and remain intact if the chip is removed', () => {
  for (const text of ['March 5, 2028', 'Mar 5th 2028', 'March 5,2028', '5th March 2028', '5 March 2028', '3/5/2028', '3/5 2028', '2028-03-05']) {
    const input = 'Book tickets ' + text + ' at 11am', task = P(input);
    assert.equal(task.start_date, '2028-03-05', text);
    assert.equal(task.scheduled_time, '11:00');
    assert.equal(task.title, 'Book tickets');
    const chip = task.tokens.find(t => t.kind === 'date');
    assert.equal(chip.text, text);
    assert.match(chip.label, /2028/);
    const plain = P(input, {ignore:[{kind:'date',text:chip.key}]});
    assert.equal(plain.title, 'Book tickets ' + text);
    assert.equal(plain.start_date, T);
  }
  assert.equal(P('File on March 5, 2026').start_date, '2026-03-05');
  assert.equal(P('Rest Feb 29, 2028').start_date, '2028-02-29');
  assert.equal(P('Read chapter 2028').title, 'Read chapter 2028');
});
test('impossible dates with a year are marked invalid instead of rolling to another year', () => {
  for (const date of ['Feb 29, 2027', '31st April 2028', '2/30/2028', '2028-13-01', 'May 32 2028']) {
    const parsed = P('Buy tickets ' + date);
    assert.match(parsed.dateError, /Check the date/);
    assert.equal(parsed.tokens.find(t => t.kind === 'date').label, 'Invalid date');
  }
});
test('search projects a future day without creating a row or duplicating a moved or completed occurrence', () => {
  const task = {id:'future',title:'Book tickets',goal_id:'g1',start_date:'2027-03-14',status:'active',recurrence_type:'once'};
  const find = (changes={},rows=[],visible=()=>true) => Q.search('tickets',{tasks:[{...task,...changes}],goals,occurrences:rows,today:T,through:'2027-02-12',visible})[0];
  assert.equal(find().date, '2027-03-14');
  assert.equal(find().current, true);
  assert.equal(find().occurrence, null);
  assert.equal(find({recurrence_type:'weekly',days_of_week:[2]}).date,'2027-03-16');
  assert.equal(find({goal_id:'g3'}).date,null);
  assert.equal(find({},[],()=>false).date,null);
  const row={task_id:task.id,status:'completed',scheduled_date:T,sequence_number:0};
  assert.equal(find({},[row]).date,null);
  assert.equal(find({},[{...row,status:'pending',scheduled_date:'2027-03-25'}]).date,'2027-03-25');
  assert.equal(find({recurrence_type:'every_n_days',interval_days:90,start_date:T},[row]).date,'2027-03-14');
  assert.equal(find({recurrence_type:'daily',start_date:T,end_date:T},[row]).date,null);
});

test('times', () => {
  const t = x => P('x ' + x).scheduled_time;
  assert.equal(t('7pm'), '19:00'); assert.equal(t('7:30 pm'), '19:30'); assert.equal(t('7:30pm'), '19:30'); assert.equal(t('7 pm'), '19:00');
  assert.equal(t('19:00'), '19:00'); assert.equal(t('07:05'), '07:05'); assert.equal(t('noon'), '12:00'); assert.equal(t('at noon'), '12:00');
  assert.equal(t('12am'), '00:00'); assert.equal(t('12pm'), '12:00'); assert.equal(t('12:30 am'), '00:30'); assert.equal(t('9am'), '09:00'); assert.equal(t('at 7pm'), '19:00');
  for (const bad of ['13pm', '0pm', '25:00', '7:60 pm', '7:60pm', '24:00', '99am']) { assert.equal(t(bad), null, bad); assert.equal(P('x ' + bad).title, 'X ' + bad, bad); }
  // bare numbers are never times
  for (const s of ['read ch 4', 'buy 7 apples', 'chapter 12', 'page 7:30', 'at 7', 'room 19', 'genesis 3:16']) assert.equal(P(s).scheduled_time, null, s);
  assert.equal(P('read ch 4').title, 'Read ch 4');
  assert.equal(P('dinner at 7pm').title, 'Dinner'); assert.equal(P('dinner 7:30 pm').title, 'Dinner');
});

test('ordinary words stay in the title', () => {
  for (const s of ['may', 'sat down', 'read chapter 4', 'march plan', 'second draft', 'sun cream', 'we sat down to eat', 'wed my friends', 'may I go', 'plan march', 'march', 'sat', 'sun cream 7pm']) {
    const p = P(s);
    if (s === 'sat' || s === 'sun cream 7pm') continue; // covered below: these end or sit next to a time
    assert.equal(p.start_date, T, s); assert.equal(p.tokens.filter(x => x.kind === 'date').length, 0, s);
    assert.equal(p.title, s[0].toUpperCase() + s.slice(1), s);
  }
  const cream = P('sun cream 7pm'); assert.equal(cream.tokens.filter(x => x.kind === 'date').length, 0); assert.equal(cream.title, 'Sun cream'); assert.equal(cream.scheduled_time, '19:00');
  assert.equal(P('may').title, 'May'); assert.equal(P('march plan').start_date, T); assert.equal(P('second draft').title, 'Second draft');
});

test('soft weekday words count in clear company', () => {
  assert.equal(P('hike sat').start_date, '2026-12-19'); assert.equal(P('hike on sat').start_date, '2026-12-19'); assert.equal(P('hike sat 7pm').start_date, '2026-12-19');
  assert.equal(P('hike this sat').start_date, '2026-12-19'); assert.equal(P('hike next sat').start_date, '2026-12-26'); assert.equal(P('hike sun').start_date, '2026-12-20');
  assert.equal(P('hike sat').title, 'Hike'); assert.equal(P('hike on sat').title, 'Hike'); assert.equal(P('hike this sat').title, 'Hike');
  assert.equal(P('meet wed').start_date, '2026-12-16');
  assert.equal(P('may 5 dentist').start_date, '2027-05-05'); assert.equal(P('may 5 dentist').title, 'Dentist');
  assert.equal(P('march 5 plan').start_date, '2027-03-05');
});

test('repeats', () => {
  const r = s => { const p = P(s); return [p.recurrence_type, p.interval_days, p.days_of_week, p.start_date]; };
  assert.deepEqual(r('water plants every day'), ['daily', null, null, T]);
  assert.deepEqual(r('water plants daily'), ['daily', null, null, T]);
  assert.deepEqual(r('water plants every 3 days'), ['every_n_days', 3, null, T]);
  assert.deepEqual(r('water plants every 1 days'), ['daily', null, null, T]);
  assert.deepEqual(r('water plants every other day'), ['every_n_days', 2, null, T]);
  assert.deepEqual(r('run every tue and thu'), ['weekly', null, [2, 4], '2026-12-15']);
  assert.deepEqual(r('run every thu, tue'), ['weekly', null, [2, 4], '2026-12-15']);
  assert.deepEqual(r('run every mon wed fri'), ['weekly', null, [1, 3, 5], T]);
  assert.deepEqual(r('standup weekdays'), ['weekly', null, [1, 2, 3, 4, 5], T]);
  assert.deepEqual(r('clean weekends'), ['weekly', null, [0, 6], '2026-12-19']);
  assert.deepEqual(r('clean every weekend'), ['weekly', null, [0, 6], '2026-12-19']);
  assert.deepEqual(r('review every week'), ['weekly', null, [1], T]); // same weekday as the start (a Monday)
  assert.deepEqual(r('review dec 20 every week'), ['weekly', null, [0], '2026-12-20']);
  assert.deepEqual(r('review every week from thu'.replace(' from', '')), ['weekly', null, [4], '2026-12-17']);
  assert.deepEqual(r('every day'), ['daily', null, null, T]);
  assert.equal(P('run every tue and thu').title, 'Run'); assert.equal(P('run every tue and').title, 'Run and');
  assert.equal(P('water plants every 3 days').title, 'Water plants');
  assert.deepEqual(r('run every sun'), ['weekly', null, [0], '2026-12-20']);
  assert.equal(P('every day dec 20').start_date, '2026-12-20');
  assert.equal(P('call every').title, 'Call every');
  assert.equal(Q.parse('x weekdays', { today: '2026-12-19', goals }).start_date, '2026-12-21'); // from a Saturday
  assert.equal(Q.parse('x every 7 days', { today: '2026-12-19', goals }).interval_days, 7);
});

test('repeat chips have labels', () => {
  const l = s => P(s).tokens.find(t => t.kind === 'repeat').label;
  assert.equal(l('x daily'), 'Every day'); assert.equal(l('x every 3 days'), 'Every 3 days'); assert.equal(l('x every tue and thu'), 'Every Tue, Thu');
  assert.equal(l('x weekdays'), 'Weekdays'); assert.equal(l('x weekends'), 'Weekends'); assert.equal(l('x every week'), 'Every week');
  assert.equal(Q.repeatSentence(P('x every tue and thu')), 'Repeats every Tue, Thu.'); assert.equal(Q.repeatSentence(P('x weekdays')), 'Repeats on weekdays.');
  assert.equal(Q.repeatSentence(P('x')), ''); assert.equal(Q.repeatSentence(P('x every 3 days')), 'Repeats every 3 days.'); assert.equal(Q.repeatSentence(P('x daily')), 'Repeats daily.');
});

test('goals by "#" and the start of the name', () => {
  assert.equal(P('run #fitn').goal_id, 'g1'); assert.equal(P('run #fitn').title, 'Run');
  assert.equal(P('write #fin').goal_id, 'g2'); assert.equal(P('write #FIN').goal_id, 'g2');
  assert.equal(P('run #fit').goal_id, 'g1'); // shorter title wins among prefixes
  assert.equal(P('run #fit for').title, 'Run for'); assert.equal(P('run #fitf').goal_id, 'g4');
  assert.equal(P('run #fic').goal_id, 'g2'); // a paused goal is never chosen; falls back to the default
  assert.equal(P('run #fic').title, 'Run #fic');
  assert.equal(P('run #thesis').goal_id, 'g2'); assert.equal(P('run #thesis').title, 'Run'); assert.equal(P('run #trail').goal_id, 'g4'); // start of any word in the name
  assert.equal(P('run #fi').goal_id, 'g1'); // whole-name start beats a word start
  assert.equal(P('run #zzz').title, 'Run #zzz'); assert.equal(P('run #').title, 'Run #'); assert.equal(P('call mom #4').title, 'Call mom #4');
  assert.equal(P('run').goal_id, 'g2'); // default: the last goal
  assert.equal(Q.parse('run', { today: T, goals, lastGoalId: 'g3' }).goal_id, 'g1'); // last goal not active: first active
  assert.equal(Q.parse('run', { today: T, goals, lastGoalId: null }).goal_id, 'g1');
  assert.equal(Q.parse('run', { today: T, goals: [] }).goal_id, null);
  assert.equal(Q.parse('run #fi', { today: T, goals: [{ id: 'z', title: 'Fit' }] }).goal_id, 'z');
});

test('a mix of everything', () => {
  const p = P('Call mom on tue at 7:30 pm #fitn');
  assert.equal(p.title, 'Call mom'); assert.equal(p.start_date, '2026-12-15'); assert.equal(p.scheduled_time, '19:30'); assert.equal(p.goal_id, 'g1');
  assert.deepEqual(kinds(p), ['date', 'goal', 'time']);
  assert.equal(P('Submit essay by tomorrow').title, 'Submit essay');
  assert.equal(P('tomorrow 3pm dentist').title, 'Dentist');
  assert.equal(P('  lots   of   space  ').title, 'Lots of space');
  assert.equal(P('stretch, every day.').title, 'Stretch');
});

test('removed pieces turn back into plain title text and do not come back', () => {
  const ig = (kind, text) => ({ ignore: [{ kind, text }] });
  const a = P('read tue', ig('date', 'tue')); assert.equal(a.title, 'Read tue'); assert.equal(a.start_date, T); assert.equal(a.tokens.length, 0);
  const b = P('read ch 4 every tue 7pm', ig('repeat', 'every tue')); assert.equal(b.title, 'Read ch 4 every tue'); assert.equal(b.recurrence_type, 'once'); assert.equal(b.start_date, T); assert.equal(b.scheduled_time, '19:00');
  const c = P('dinner at 7pm', ig('time', 'at 7pm')); assert.equal(c.title, 'Dinner at 7pm'); assert.equal(c.scheduled_time, null);
  const d = P('run #fitn', ig('goal', '#fitn')); assert.equal(d.title, 'Run #fitn'); assert.equal(d.goal_id, 'g2');
  // only the removed piece: a later different date still counts, but a second date word does not replace the removed one
  const e = P('call tue wed', ig('date', 'tue')); assert.equal(e.tokens.length, 0); assert.equal(e.title, 'Call tue wed');
  const f = P('call tomorrow', ig('date', 'tue')); assert.equal(f.start_date, '2026-12-15');
});

test('tokens report where they were found', () => {
  const text = 'Read ch 4 every tue at 7pm #fitn';
  const p = P(text);
  for (const t of p.tokens) { assert.equal(text.slice(t.from, t.to), t.text); assert.ok(t.label); }
  assert.equal(p.tokens.find(t => t.kind === 'time').text, 'at 7pm');
  assert.equal(p.tokens.find(t => t.kind === 'goal').label, 'Fitness');
  assert.deepEqual(p.tokens.map(t => t.from), p.tokens.map(t => t.from).sort((x, y) => x - y));
});

test('hostile and long text', () => {
  const html = '<img src=x onerror=alert(1)> tomorrow';
  const p = P(html); assert.equal(p.title, '<img src=x onerror=alert(1)>'); assert.equal(p.start_date, '2026-12-15');
  const long = 'word '.repeat(2000) + 'tomorrow 7pm';
  const q = P(long); assert.equal(q.start_date, '2026-12-15'); assert.equal(q.scheduled_time, '19:00'); assert.ok(q.title.length > 9000);
  assert.equal(P('😀 tomorrow').title, '😀');
  assert.equal(P('émile tomorrow').title, 'Émile');
  assert.equal(P(null).title, ''); assert.equal(P(undefined).title, '');
  assert.equal(Q.parse('x', { today: T }).goal_id, null);
});

test('search: every word, current first, at most six', () => {
  const tasks = [
    { id: 't1', title: 'Read chapter 4', goal_id: 'g1', status: 'active' }, { id: 't2', title: 'Read chapter 5', goal_id: 'g1', status: 'active' },
    { id: 't3', title: 'Old reading chapter', goal_id: 'g1', status: 'archived' }, { id: 't4', title: 'Chapter outline', goal_id: 'g3', status: 'active' },
  ];
  const sg = [{ id: 'g1', title: 'Finish reading', status: 'active' }, { id: 'g3', title: 'Chapter goal', status: 'paused' }];
  const occ = [
    { id: 'o1', task_id: 't1', status: 'pending', scheduled_date: '2026-12-20' }, { id: 'o1b', task_id: 't1', status: 'pending', scheduled_date: '2026-12-16' },
    { id: 'o2', task_id: 't2', status: 'completed', scheduled_date: '2026-12-16' }, { id: 'o3', task_id: 't3', status: 'pending', scheduled_date: '2026-12-16' },
    { id: 'o4', task_id: 't4', status: 'pending', scheduled_date: '2026-12-16' },
  ];
  const data = { tasks, goals: sg, occurrences: occ, today: T };
  const r = Q.search('CHAPTER', data);
  assert.deepEqual(r.map(x => x.id), ['t1', 't4', 't3', 't2', 'g3']); // current task, then the rest by next day, then goals
  assert.equal(r[0].id, 't1'); assert.equal(r[0].current, true); assert.equal(r[0].occurrence.id, 'o1b'); assert.equal(r[0].date, '2026-12-16'); // next open day, not the later one
  assert.equal(r.find(x => x.id === 't2').current, false); // nothing open
  assert.equal(r.find(x => x.id === 't4').current, false); // its goal is paused
  assert.ok(r.findIndex(x => x.id === 't1') < r.findIndex(x => x.id === 't2'));
  assert.deepEqual(Q.search('read 4', data).map(x => x.id), ['t1']); // both words
  assert.deepEqual(Q.search('read zebra', data), []); assert.deepEqual(Q.search('   ', data), []); assert.deepEqual(Q.search('', data), []);
  const g = Q.search('reading', data); assert.deepEqual(g.map(x => [x.type, x.id]), [['goal', 'g1'], ['task', 't3']]);
  const many = Array.from({ length: 20 }, (_, i) => ({ id: 'm' + i, title: 'Item ' + i, goal_id: 'g1', status: 'active' }));
  assert.equal(Q.search('item', { ...data, tasks: many, occurrences: [] }).length, 6);
  assert.equal(Q.search('item', { ...data, tasks: many, occurrences: [] }, 3).length, 3);
  assert.equal(Q.search('chapter', { ...data, visible: () => false }).filter(x => x.current).length, 0);
});

// ---------- shortcut guard ----------
const node = (props = {}, matches = []) => ({ tagName: 'DIV', isContentEditable: false, closest: sel => (matches.some(m => sel.includes(m)) ? {} : null), ...props });
const key = (k, extra = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, defaultPrevented: false, ...extra });
const env = (extra = {}) => ({ ready: true, busy: false, dialogOpen: false, live: false, page: 'today', els: [node()], ...extra });

test('guard: plain keys are handled', () => {
  for (const k of ['n', 'N', '/', 't', 'T', '1', '2', '3', 'ArrowLeft', 'ArrowRight']) assert.equal(Q.shouldHandle(key(k), env()), true, k);
  assert.equal(Q.shouldHandle(key('?', { shiftKey: true }), env()), true);
  assert.equal(Q.shouldHandle(key('x'), env()), false); assert.equal(Q.shouldHandle(key('Enter'), env()), false); assert.equal(Q.shouldHandle(key('4'), env()), false);
});
test('guard: modifiers, repeats, composition, handled events', () => {
  for (const m of ['ctrlKey', 'metaKey', 'altKey']) for (const k of ['n', 't', '?', '1', 'ArrowLeft', 'k']) assert.equal(Q.shouldHandle(key(k, { [m]: true }), env()), false, m + k);
  assert.equal(Q.shouldHandle(key('n', { shiftKey: true }), env()), false); assert.equal(Q.shouldHandle(key('ArrowLeft', { shiftKey: true }), env()), false);
  assert.equal(Q.shouldHandle(key('n', { repeat: true }), env()), false); assert.equal(Q.shouldHandle(key('n', { isComposing: true }), env()), false);
  assert.equal(Q.shouldHandle(key('n', { defaultPrevented: true }), env()), false);
  assert.equal(Q.shouldHandle(key('k', { ctrlKey: true }), env()), false); // Ctrl+K belongs to Orion
});
test('guard: typing, dialogs, busy, calls, not ready', () => {
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(Q.shouldHandle(key('n'), env({ els: [node({ tagName: tag })] })), false, tag);
  assert.equal(Q.shouldHandle(key('n'), env({ els: [node({ isContentEditable: true })] })), false);
  assert.equal(Q.shouldHandle(key('n'), env({ els: [node({}, ['contenteditable'])] })), false);
  assert.equal(Q.shouldHandle(key('n'), env({ els: [node(), node({ tagName: 'TEXTAREA' })] })), false); // the target or the focused element
  assert.equal(Q.shouldHandle(key('n'), env({ els: [null, undefined] })), true);
  assert.equal(Q.shouldHandle(key('n'), env({ dialogOpen: true })), false); assert.equal(Q.shouldHandle(key('?', { shiftKey: true }), env({ dialogOpen: true })), false);
  assert.equal(Q.shouldHandle(key('n'), env({ busy: true })), false); assert.equal(Q.shouldHandle(key('n'), env({ live: true })), false); assert.equal(Q.shouldHandle(key('n'), env({ ready: false })), false);
  assert.equal(Q.shouldHandle(key('n'), null), false);
});
test('guard: Orion chat and controls that use arrow keys', () => {
  const inChat = node({}, ['#ai-panel']);
  for (const k of ['n', 't', '/', 'ArrowLeft', '1']) assert.equal(Q.shouldHandle(key(k), env({ els: [inChat] })), false, k);
  const tabs = node({}, ['.segmented']);
  assert.equal(Q.shouldHandle(key('ArrowLeft'), env({ els: [tabs] })), false); assert.equal(Q.shouldHandle(key('ArrowRight'), env({ els: [tabs] })), false);
  assert.equal(Q.shouldHandle(key('n'), env({ els: [tabs] })), true); assert.equal(Q.shouldHandle(key('t'), env({ els: [tabs] })), true);
  for (const role of ['radiogroup', 'listbox', 'menu', 'slider', 'grid', 'tablist', 'combobox']) assert.equal(Q.shouldHandle(key('ArrowRight'), env({ els: [node({}, ['[role="' + role + '"]'])] })), false, role);
  assert.equal(Q.shouldHandle(key('ArrowRight'), env({ els: [node({}, ['.action-menu[open]'])] })), false);
});
test('guard: arrows and 1 2 3 only on Today and Calendar', () => {
  for (const page of ['goals', 'progress', 'settings', 'history', 'overdue', '']) {
    for (const k of ['ArrowLeft', 'ArrowRight', '1', '2', '3']) assert.equal(Q.shouldHandle(key(k), env({ page })), false, page + k);
    for (const k of ['n', '/', 't']) assert.equal(Q.shouldHandle(key(k), env({ page })), true, page + k);
  }
  for (const page of ['today', 'calendar']) for (const k of ['ArrowLeft', 'ArrowRight', '1', '2', '3']) assert.equal(Q.shouldHandle(key(k), env({ page })), true, page + k);
});

// ---------- attached once on document ----------
test('the document listener is attached once and clicks the existing buttons', () => {
  const u = load({ withDocument: true });
  assert.equal(u.listeners.length, 2); assert.ok(u.listeners.every(l => l[0] === 'keydown')); // shortcuts, plus a guard that swallows a stray Enter right after saving
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'planner-quick.js'), 'utf8'), u.c); // loaded twice
  assert.equal(u.listeners.length, 2);
  const d = u.c.document, clicks = [], btn = id => ({ id, disabled: false, getClientRects: () => [1], click() { clicks.push(id); } });
  d.els = { planner: { hidden: false }, 'previous-date': btn('previous-date'), 'next-date': btn('next-date'), 'jump-today': btn('jump-today') };
  d.found = { '#view-tabs [data-view="week"]': btn('week'), '#view-tabs [data-view="month"]': btn('month'), '#view-tabs [data-view="today"]': btn('day') };
  u.c.initialized = true; u.c.ui = { busy: false, page: 'calendar' };
  d.activeElement = node();
  const fire = (k, extra = {}) => { let prevented = 0; u.listeners[0][1]({ ...key(k, extra), target: node(), preventDefault() { prevented++; } }); return prevented; };
  assert.equal(fire('ArrowLeft'), 1); assert.equal(fire('ArrowRight'), 1); assert.equal(fire('2'), 1); assert.equal(fire('3'), 1); assert.equal(fire('1'), 1); assert.equal(fire('t'), 1);
  assert.deepEqual(clicks, ['previous-date', 'next-date', 'week', 'month', 'day', 'jump-today']);
  clicks.length = 0;
  assert.equal(fire('ArrowLeft', { ctrlKey: true }), 0);
  u.c.ui.busy = true; assert.equal(fire('ArrowLeft'), 0); u.c.ui.busy = false;
  d.found['dialog[open]'] = {}; assert.equal(fire('ArrowLeft'), 0); delete d.found['dialog[open]'];
  d.found['#orion.is-live'] = {}; assert.equal(fire('ArrowLeft'), 0); assert.equal(fire('t'), 0); delete d.found['#orion.is-live'];
  d.activeElement = node({ tagName: 'INPUT' }); assert.equal(fire('ArrowLeft'), 0); d.activeElement = node();
  d.els['previous-date'].disabled = true; fire('ArrowLeft'); d.els['previous-date'].disabled = false;
  d.els['next-date'].getClientRects = () => []; fire('ArrowRight'); // hidden button is not clicked
  u.c.ui.page = 'goals'; assert.equal(fire('ArrowLeft'), 0); assert.equal(fire('2'), 0);
  u.c.initialized = false; assert.equal(fire('t'), 0);
  assert.deepEqual(clicks, []);
});
test('T from another page goes to today through the app route', () => {
  const u = load({ withDocument: true }), calls = [];
  const d = u.c.document; d.els = { planner: { hidden: false } };
  u.c.initialized = true; u.c.ui = { busy: false, page: 'goals' }; u.c.setPage = p => calls.push(p); d.activeElement = node();
  u.listeners[0][1]({ ...key('t'), target: node(), preventDefault() {} });
  assert.deepEqual(calls, ['today']);
});
