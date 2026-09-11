/* Goal Planner Phase 1. No AI, secrets, build tools or additional paid services. */
'use strict';
const C = PlannerCore;
const client = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const db = new PlannerData(client);
const $ = id => document.getElementById(id);
const ui = { view: 'today', date: null, selected: null, filter: 'active', busy: false, opened: new Set(), history: {}, overdue: 15 };
let dialogSave = null, dialogBusy = false, initialized = false;
const names = { pursuit: 'Pursuit', avoidance: 'Avoidance', active: 'Active', paused: 'Paused', completed: 'Completed', abandoned: 'Archived', pending: 'Pending', skipped: 'Skipped', missed: 'Missed', clean: 'Clean day', difficult_day: 'Difficult day', relapse: 'Lapse', unlogged: 'Not logged', archived: 'Archived' };
function el(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; }
function button(text, action, className = '') { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', action); return b; }
function actions(...buttons) { const e = el('div', 'actions'); e.append(...buttons); return e; }
function status(message = '', error = false) { $('page-status').textContent = message; $('page-status').className = error ? 'error' : 'muted'; }
function today() { return C.today(db.timezone); }
function horizon() { const standard = C.addDays(today(), 60); const visible = C.monthGrid(ui.date || today()).at(-1); return visible > standard ? visible : standard; }
function timeLabel(time) { if (!time) return 'All day'; const [h, m] = time.split(':'); return `${Number(h) % 12 || 12}:${m} ${Number(h) >= 12 ? 'PM' : 'AM'}`; }
function goalById(id) { return db.data.goals.find(g => g.id === id); }
function taskById(id) { return db.data.tasks.find(t => t.id === id); }
function goalMilestones(id) { return db.data.milestones.filter(m => m.goal_id === id).sort((a,b) => a.order_index - b.order_index || a.id.localeCompare(b.id)); }
function periodRows(id) { return db.periods(id); }
function checkinDays(goal) { return C.avoidanceDays(goal, db.data.avoidance_checkins.filter(c => c.goal_id === goal.id), periodRows(goal.id), db.timezone, today()); }
function taskVisible(occ) {
  const task = taskById(occ.task_id), goal = task && goalById(task.goal_id);
  return Boolean(task && goal && task.status === 'active' && goal.status === 'active' && !C.pausedOn(occ.scheduled_date, periodRows(goal.id), db.timezone));
}
function orderedOccurrences(date) {
  return db.data.task_occurrences.filter(o => o.scheduled_date === date && taskVisible(o)).sort((a,b) => (a.scheduled_time || '').localeCompare(b.scheduled_time || '') || taskById(a.task_id).title.localeCompare(taskById(b.task_id).title));
}
function setBusy(value) {
  ui.busy = value;
  $('planner').inert = value;
  $('refresh-button').disabled = value;
  $('logout-button').disabled = value;
  $('planner').setAttribute('aria-busy', String(value));
}
async function refresh() { await db.refresh(horizon()); render(); }
async function change(action, message = 'Saved.') {
  if (ui.busy) return;
  setBusy(true); status('Saving…');
  let saved = false;
  try { await action(); saved = true; await refresh(); status(message); }
  catch (e) { status((saved ? 'Your change was saved, but refreshing failed. Click Refresh. ' : '') + e.message, true); }
  finally { setBusy(false); }
}
async function navigate(action) {
  if (ui.busy) return;
  action(); setBusy(true); status('Updating your planner…');
  try { await refresh(); status(''); } catch(e) { status(e.message, true); } finally { setBusy(false); }
}
function progressBar(value, label) { const p = el('progress'); p.max = 100; p.value = value; p.setAttribute('aria-label', label); return p; }
function sectionDetails(parent, label, key, build) {
  const details = el('details', 'nested-section'); details.open = ui.opened.has(key);
  details.append(el('summary', '', label)); const content = el('div', 'nested-content'); build(content); details.append(content);
  details.addEventListener('toggle', () => { if (!details.isConnected) return; details.open ? ui.opened.add(key) : ui.opened.delete(key); });
  parent.append(details);
}
function occurrenceRow(occ) {
  const task = taskById(occ.task_id), goal = goalById(task.goal_id), milestone = db.data.milestones.find(m => m.id === task.milestone_id);
  const row = el('article', `agenda-row state-${occ.status}`), body = el('div', 'row-copy');
  body.append(el('h3', '', task.title), el('p', 'muted', `${timeLabel(occ.scheduled_time)} · ${goal.title}${milestone ? ' / ' + milestone.title : ''}`));
  if (occ.note) body.append(el('p', 'muted', occ.note));
  const controls = el('div', 'actions');
  const update = state => change(() => db.update('task_occurrences', occ.id, { status: state, completed_at: state === 'completed' ? new Date().toISOString() : null }), `Task ${state === 'pending' ? 'reset' : state}.`);
  if (occ.status === 'pending' || occ.status === 'missed') {
    if (occ.status === 'missed') controls.append(el('span', 'badge', 'Missed'));
    controls.append(button('Complete', () => update('completed')), button('Skip', () => update('skipped')), button('Reschedule', () => rescheduleDialog(occ, task)));
  } else controls.append(el('span', 'badge', names[occ.status]), button('Undo', () => update('pending')));
  row.append(body, controls); return row;
}
function render() {
  $('timezone-label').textContent = db.timezone;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === ui.view)));
  renderSchedule(); renderOverdue(); renderGoals();
}
function renderSchedule() {
  const date = ui.date, selected = ui.selected || date, grid = $('calendar-grid'); grid.replaceChildren();
  $('schedule-heading').textContent = ui.view === 'month' ? C.dateLabel(date, { month: 'long', year: 'numeric', day: undefined }) : ui.view === 'week' ? `Week of ${C.dateLabel(C.weekStart(date))}` : date === today() ? 'Today' : C.dateLabel(date, { weekday: 'long', year: 'numeric' });
  $('schedule-subtitle').textContent = ui.view === 'today' ? C.dateLabel(date, { weekday: 'long', year: 'numeric' }) : 'Select a day to view and manage its tasks.';
  if (ui.view !== 'today') {
    const dates = ui.view === 'week' ? Array.from({length:7}, (_,i) => C.addDays(C.weekStart(date),i)) : C.monthGrid(date);
    const wrapper = el('div', 'calendar-scroll'), calendar = el('div', `calendar ${ui.view}`);
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach(d => calendar.append(el('div','weekday',d)));
    dates.forEach(d => {
      const cell = button('', () => { ui.selected = d; renderSchedule(); }); cell.className = 'calendar-day';
      if (d === today()) cell.classList.add('is-today');
      if (d === selected) cell.classList.add('is-selected');
      if (ui.view === 'month' && d.slice(0,7) !== date.slice(0,7)) cell.classList.add('outside');
      cell.setAttribute('aria-label', C.dateLabel(d, { weekday:'long', year:'numeric' })); cell.setAttribute('aria-pressed', String(d === selected));
      cell.append(el('span','day-number',String(Number(d.slice(-2)))));
      const rows = orderedOccurrences(d);
      rows.slice(0,3).forEach(o => cell.append(el('span', `calendar-event state-${o.status}`, `${o.scheduled_time ? timeLabel(o.scheduled_time) + ' ' : ''}${taskById(o.task_id).title}`)));
      if (rows.length > 3) cell.append(el('span','muted',`+${rows.length-3} more`));
      const checkinCount = db.data.goals.filter(g => g.goal_type === 'avoidance' && g.status === 'active' && g.start_date <= d && !C.pausedOn(d,periodRows(g.id),db.timezone)).length;
      if (checkinCount) cell.append(el('span','checkin-dot',`${checkinCount} check-in${checkinCount === 1 ? '' : 's'}`));
      calendar.append(cell);
    });
    wrapper.append(calendar); grid.append(wrapper);
  }
  const agenda = $('day-agenda'); agenda.replaceChildren();
  const day = ui.view === 'today' ? date : selected;
  if (ui.view !== 'today') agenda.append(el('h3','agenda-heading',C.dateLabel(day,{weekday:'long',year:'numeric'})));
  const occurrences = orderedOccurrences(day);
  if (!occurrences.length) agenda.append(el('p','empty','No tasks scheduled for this day.'));
  occurrences.forEach(o => agenda.append(occurrenceRow(o)));
  // Goal and milestone target dates are useful calendar context, not task completions.
  db.data.goals.filter(g => g.status === 'active').forEach(g => {
    if (g.target_date === day) agenda.append(el('p','deadline',`Goal target: ${g.title}`));
    goalMilestones(g.id).filter(m => m.target_date === day).forEach(m => agenda.append(el('p','deadline',`Milestone target: ${m.title} · ${g.title}`)));
  });
  const avoids = db.data.goals.filter(g => g.goal_type === 'avoidance' && g.status === 'active' && g.start_date <= day && !C.pausedOn(day,periodRows(g.id),db.timezone));
  if (avoids.length) agenda.append(el('h3','agenda-heading','Avoidance check-ins'));
  avoids.forEach(g => {
    const row = el('article','agenda-row'), body = el('div','row-copy'), record = db.data.avoidance_checkins.find(c => c.goal_id === g.id && c.checkin_date === day);
    body.append(el('h3','',g.title), el('p','muted',record ? names[record.status] : day > today() ? 'Check in on this date.' : day < today() ? 'Missed check-in' : 'How did today go?'));
    row.append(body);
    if (day <= today()) {
      if (record) row.append(button('Edit check-in', () => checkinDialog(g,day)));
      else row.append(actions(...['clean','difficult_day','relapse'].map(s => button(names[s], () => checkinDialog(g,day,s)))));
    }
    agenda.append(row);
  });
}
function renderOverdue() {
  const rows = db.data.task_occurrences.filter(o => o.scheduled_date < today() && ['missed','pending'].includes(o.status) && taskVisible(o)).sort((a,b) => b.scheduled_date.localeCompare(a.scheduled_date));
  $('overdue-panel').hidden = !rows.length; $('overdue-list').replaceChildren();
  rows.slice(0,ui.overdue).forEach(o => { const row = occurrenceRow(o); row.querySelector('.row-copy').append(el('p','muted',C.dateLabel(o.scheduled_date,{year:'numeric'}))); $('overdue-list').append(row); });
  $('more-overdue').hidden = rows.length <= ui.overdue;
}
function renderGoals() {
  const list = $('goals-list'); list.replaceChildren();
  const goals = db.data.goals.filter(g => ui.filter === 'all' || g.status === ui.filter).sort((a,b) => b.created_at.localeCompare(a.created_at));
  if (!goals.length) list.append(el('p','empty',ui.filter === 'active' ? 'No active goals yet. Add one to get started.' : 'No goals match this filter.'));
  goals.forEach(g => {
    const card = el('article','goal-card'), head = el('div','section-header'), copy = el('div');
    copy.append(el('h3','goal-title',g.title), el('p','muted',`${names[g.goal_type]} · ${names[g.status]}${g.target_date ? ' · Target '+C.dateLabel(g.target_date,{year:'numeric'}) : ''}`));
    head.append(copy, button('Edit', () => goalDialog(g))); card.append(head);
    if (g.description) card.append(el('p','description',g.description));
    if (g.goal_type === 'pursuit') {
      const p = C.progress(goalMilestones(g.id));
      card.append(el('p','progress-label',p.total ? `${p.completed} of ${p.total} milestones completed · ${p.percent}%` : 'No milestones yet.'));
      if (p.total) card.append(progressBar(p.percent,'Milestone completion'));
    } else renderAvoidance(card,g);
    const goalTasks = db.data.tasks.filter(t => t.goal_id === g.id), taskIds = new Set(goalTasks.map(t => t.id));
    const due = db.data.task_occurrences.filter(o => taskIds.has(o.task_id) && o.scheduled_date >= C.weekStart(today()) && o.scheduled_date < today() && !C.pausedOn(o.scheduled_date,periodRows(g.id),db.timezone));
    card.append(el('p','muted',`${due.filter(o=>o.status==='completed').length} of ${due.length} tasks completed on elapsed days this week.`));
    const controls = actions(button('+ Task', () => taskDialog(g)), button('+ Milestone', () => milestoneDialog(g)));
    if (g.status === 'active') controls.append(button('Pause', () => transitionGoal(g,'paused')),button('Finish goal', () => transitionGoal(g,'completed')),button('Archive', () => transitionGoal(g,'abandoned')));
    else controls.append(button(g.status === 'paused' ? 'Resume' : 'Reactivate', () => transitionGoal(g,'active')));
    controls.append(button('Delete', () => deleteGoal(g),'danger-text')); card.append(controls);
    sectionDetails(card,`Milestones (${goalMilestones(g.id).length})`,g.id+':milestones',container => {
      const milestones = goalMilestones(g.id);
      if (!milestones.length) container.append(el('p','empty','No milestones yet.'));
      milestones.forEach(m => {
        const row = el('div','item-row'), body = el('div','row-copy'); body.append(el('h4',m.status === 'completed' ? 'done' : '',m.title));
        if (m.description) body.append(el('p','muted',m.description));
        body.append(el('p','muted',`${names[m.status]}${m.target_date ? ' · Target '+C.dateLabel(m.target_date) : ''}${m.completed_at ? ' · Completed '+C.dateLabel(C.localDate(m.completed_at,db.timezone)) : ''}`));
        row.append(body,actions(button(m.status === 'completed' ? 'Mark incomplete' : 'Complete', () => change(() => db.update('milestones',m.id,{status:m.status === 'completed' ? 'pending' : 'completed',completed_at:m.status === 'completed' ? null : new Date().toISOString()}),'Milestone updated.')),button('Edit',()=>milestoneDialog(g,m)),button('Delete',()=>deleteMilestone(m),'danger-text'))); container.append(row);
      });
      container.append(button('+ Add milestone',()=>milestoneDialog(g)));
    });
    sectionDetails(card,`Tasks (${goalTasks.length})`,g.id+':tasks',container => {
      if (!goalTasks.length) container.append(el('p','empty','No tasks yet.'));
      goalTasks.forEach(t => {
        const row=el('div','item-row'), body=el('div','row-copy'), milestone=db.data.milestones.find(m=>m.id===t.milestone_id);
        body.append(el('h4','',t.title),el('p','muted',`${recurrenceLabel(t)} · ${timeLabel(t.scheduled_time)}${milestone ? ' · '+milestone.title : ''}`),el('p','muted',`Starts ${C.dateLabel(t.start_date,{year:'numeric'})}${t.end_date ? ' · Ends '+C.dateLabel(t.end_date,{year:'numeric'}) : ''}`));
        if (t.description) body.append(el('p','muted',t.description));
        row.append(body,actions(button('Edit',()=>taskDialog(g,t)),button('Delete',()=>deleteTask(t),'danger-text')));container.append(row);
      });
      container.append(button('+ Add task',()=>taskDialog(g)));
    });
    list.append(card);
  });
}
function renderAvoidance(card,g) {
  const days=checkinDays(g), score=C.scoreDays(days);
  const box=el('div','consistency'); box.append(el('p','progress-label',`Consistency ${score.score}/100`),progressBar(score.score,'Avoidance consistency score'));
  const stats=el('div','score-stats'); stats.append(el('span','',`${score.current} day streak`),el('span','',`Best ${score.longest} days`),el('span','',`${score.successful} successful days`)); box.append(stats);
  box.append(el('p','muted small','Clean +2 · Difficult +1 · Lapse −10 · Missed −5. A difficult day still means you avoided the behavior.'));
  card.append(box);
  const count=ui.history[g.id]||14;
  sectionDetails(card,'Check-in history',g.id+':history',container=>{
    container.append(el('p','muted','Correct earlier entries here. Paused dates do not change your score or streak.'));
    days.slice(-count).reverse().forEach(d=>{
      const row=el('div','item-row'), body=el('div','row-copy');body.append(el('h4','',C.dateLabel(d.checkin_date,{weekday:'short',year:'numeric'})),el('p','muted',names[d.status]));if(d.note)body.append(el('p','muted',d.note));
      row.append(body);if(d.status!=='paused')row.append(button('Edit',()=>checkinDialog(g,d.checkin_date)));container.append(row);
    });
    if(days.length>count)container.append(button('Show 14 more days',()=>{ui.history[g.id]=count+14;renderGoals();}));
    if(g.start_date<=today())container.append(button('Choose a date to correct',()=>checkinDialog(g,today())));
  });
}
function recurrenceLabel(t) {
  if(t.recurrence_type==='once')return 'One time';if(t.recurrence_type==='daily')return 'Daily';if(t.recurrence_type==='every_n_days')return `Every ${t.interval_days} days`;
  return 'Weekly: '+[...(t.days_of_week||[])].sort((a,b)=>a-b).map(d=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ');
}
function field(name,label,{type='text',value='',required=false,options=null,min=null,max=null}={}) {
  const wrap=el('div','field'), id='field-'+name, lab=el('label','',label);lab.htmlFor=id;
  const input=el(options?'select':type==='textarea'?'textarea':'input');input.name=name;input.id=id;
  if(options)options.forEach(([v,text])=>{const o=el('option','',text);o.value=v;input.append(o);});else if(type==='textarea')input.rows=3;else input.type=type;
  input.value=value??'';input.required=required;if(min!==null)input.min=min;if(max!==null)input.max=max;
  if(type==='text')input.maxLength=300;if(type==='textarea')input.maxLength=5000;
  wrap.append(lab,input);$('editor-fields').append(wrap);return input;
}
function openEditor(title,build,save) {
  if(ui.busy)return;$('editor-title').textContent=title;$('editor-fields').replaceChildren();$('editor-error').textContent='';$('save-editor').textContent='Save';dialogSave=save;build();$('editor-dialog').showModal();
}
function closeEditor(){if(!dialogBusy)$('editor-dialog').close();}
function values(){return Object.fromEntries(new FormData($('editor-form')));}
function validTitle(v){const t=v.trim();if(!t)throw new Error('Enter a title.');return t;}
function goalDialog(g=null){
  openEditor(g?'Edit goal':'New goal',()=>{
    field('title','Title',{value:g?.title,required:true});
    if(!g){const type=field('goal_type','Type',{value:'pursuit',options:[['pursuit','Pursuit'],['avoidance','Avoidance']]});const start=field('start_date','Tracking start date',{type:'date',value:today()});start.parentElement.hidden=true;type.onchange=()=>{start.parentElement.hidden=type.value!=='avoidance';start.required=type.value==='avoidance';};}
    field('description','Description (optional)',{type:'textarea',value:g?.description});field('target_date','Target date (optional)',{type:'date',value:g?.target_date});
  },async v=>{const payload={title:validTitle(v.title),description:v.description.trim()||null,target_date:v.target_date||null};if(g)await db.update('goals',g.id,payload);else await db.insert('goals',{...payload,goal_type:v.goal_type,start_date:v.goal_type==='avoidance'?v.start_date:null});});
}
function milestoneDialog(g,m=null){
  openEditor(m?'Edit milestone':'New milestone',()=>{field('title','Title',{value:m?.title,required:true});field('description','Description (optional)',{type:'textarea',value:m?.description});field('target_date','Target date (optional)',{type:'date',value:m?.target_date});},async v=>{
    const payload={title:validTitle(v.title),description:v.description.trim()||null,target_date:v.target_date||null};
    if(m)await db.update('milestones',m.id,payload);else await db.insert('milestones',{...payload,goal_id:g.id,order_index:Math.max(-1,...goalMilestones(g.id).map(x=>x.order_index))+1});ui.opened.add(g.id+':milestones');
  });
}
function taskDialog(g,t=null){
  openEditor(t?'Edit task':'New task',()=>{
    field('title','Title',{value:t?.title,required:true});field('description','Description (optional)',{type:'textarea',value:t?.description});
    field('milestone_id','Milestone',{value:t?.milestone_id,options:[['','No milestone'],...goalMilestones(g.id).map(m=>[m.id,m.title])]});
    if(t){$('editor-fields').append(el('p','muted','To move one date, use Reschedule in the calendar. The repeating schedule stays unchanged.'));return;}
    const repeat=field('recurrence_type','Repeats',{value:'once',options:[['once','One time'],['daily','Daily'],['every_n_days','Every N days'],['weekly','Selected weekdays']]});
    const interval=field('interval_days','Repeat every how many days?',{type:'number',value:2,min:1,max:36600});interval.step='1';
    const weekdayBox=el('fieldset','weekday-picker');weekdayBox.append(el('legend','','Weekdays'));['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach((n,i)=>{const lab=el('label'),cb=el('input');cb.type='checkbox';cb.name='weekday';cb.value=i;lab.append(cb,document.createTextNode(n));weekdayBox.append(lab);});$('editor-fields').append(weekdayBox);
    const toggle=()=>{interval.parentElement.hidden=repeat.value!=='every_n_days';weekdayBox.hidden=repeat.value!=='weekly';};repeat.onchange=toggle;toggle();
    field('start_date','Start date',{type:'date',value:today(),required:true});field('end_date','End date (optional)',{type:'date'});field('scheduled_time','Time (leave empty for all day)',{type:'time'});
  },async v=>{
    const payload={title:validTitle(v.title),description:v.description.trim()||null,milestone_id:v.milestone_id||null};
    if(t)await db.update('tasks',t.id,payload);else{
      C.parseDate(v.start_date);if(v.end_date&&v.end_date<v.start_date)throw new Error('End date must be on or after the start date.');
      const task={...payload,goal_id:g.id,recurrence_type:v.recurrence_type,start_date:v.start_date,end_date:v.end_date||null,scheduled_time:v.scheduled_time||null,interval_days:v.recurrence_type==='every_n_days'?Number(v.interval_days):null,days_of_week:v.recurrence_type==='weekly'?new FormData($('editor-form')).getAll('weekday').map(Number):null};
      C.recurrence(task,v.start_date);await db.insert('tasks',task);
    }ui.opened.add(g.id+':tasks');
  });
}
function checkinDialog(g,date,initial=null){
  openEditor('Check-in · '+g.title,()=>{
    const input=field('checkin_date','Date',{type:'date',value:date,required:true,min:g.start_date,max:today()});
    const choice=field('status','Result',{options:[['clean','Clean day — avoided the behavior'],['difficult_day','Difficult day — still avoided it'],['relapse','Lapse — the behavior occurred'],['missed','Missed check-in (past dates only)']]});
    const note=field('note','Reflection / trigger (optional)',{type:'textarea'});
    const fill=()=>{const record=db.data.avoidance_checkins.find(c=>c.goal_id===g.id&&c.checkin_date===input.value);choice.value=record?.status||initial||'clean';note.value=record?.note||'';};input.onchange=fill;fill();
  },v=>db.checkin(g,v.checkin_date,v.status,v.note));
}
function rescheduleDialog(o,t){
  openEditor('Reschedule · '+t.title,()=>{field('scheduled_date','New date',{type:'date',value:o.scheduled_date,required:true});field('scheduled_time','Time (leave empty for all day)',{type:'time',value:o.scheduled_time?.slice(0,5)});field('note','Note (optional)',{type:'textarea',value:o.note});$('editor-fields').append(el('p','muted','Only this occurrence moves. Its repeating schedule and history stay intact.'));},async v=>{
    C.parseDate(v.scheduled_date);const g=goalById(t.goal_id);if(C.pausedOn(v.scheduled_date,periodRows(g.id),db.timezone))throw new Error('Choose a date outside the goal’s paused days.');
    await db.update('task_occurrences',o.id,{scheduled_date:v.scheduled_date,scheduled_time:v.scheduled_time||null,note:v.note.trim()||null,status:v.scheduled_date<today()?'missed':'pending',completed_at:null});
  });
}
function transitionGoal(g,next){
  const text=next==='paused'?`Pause “${g.title}”? Tasks and check-in penalties stop during the pause. The pause date is excluded until you resume.`:next==='active'?`Resume “${g.title}” from today? Paused days stay excluded.`:next==='completed'?`Finish “${g.title}”? Future tasks and check-in penalties stop. Your history stays saved.`:`Archive “${g.title}”? Its history stays saved, and you can reactivate it later.`;
  if(confirm(text))change(()=>db.transition(g.id,next),'Goal status updated.');
}
function deleteGoal(g){if(confirm(`Permanently delete “${g.title}” and all its milestones, tasks, occurrence history, check-ins and pause history? There is no Undo. Archive keeps the history instead.`))change(()=>db.remove('goals',g.id),'Goal deleted.');}
function deleteMilestone(m){if(confirm(`Delete “${m.title}”? Its tasks remain under the goal, without this milestone. There is no Undo.`))change(()=>db.remove('milestones',m.id),'Milestone deleted.');}
function deleteTask(t){if(confirm(`Permanently delete “${t.title}” and every occurrence, including completed and skipped history? There is no Undo.`))change(()=>db.remove('tasks',t.id),'Task deleted.');}

$('editor-form').addEventListener('submit',async event=>{
  event.preventDefault();if(dialogBusy)return;dialogBusy=true;$('editor-error').textContent='';$('save-editor').disabled=true;$('save-editor').textContent='Saving…';
  let saved=false;
  try{await dialogSave(values());saved=true;$('editor-dialog').close();setBusy(true);await refresh();status('Saved.');}
  catch(e){if(saved)status('Saved, but refreshing failed. Click Refresh. '+e.message,true);else $('editor-error').textContent=e.message;}
  finally{dialogBusy=false;$('save-editor').disabled=false;$('save-editor').textContent='Save';setBusy(false);}
});
$('close-editor').onclick=closeEditor;$('cancel-editor').onclick=closeEditor;$('editor-dialog').addEventListener('cancel',e=>{if(dialogBusy)e.preventDefault();});
$('new-goal').onclick=()=>goalDialog();$('goal-filter').onchange=e=>{ui.filter=e.target.value;renderGoals();};
$('more-overdue').onclick=()=>{ui.overdue+=15;renderOverdue();};
$('refresh-button').onclick=()=>initialized?navigate(()=>{}):start();
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>navigate(()=>{ui.view=b.dataset.view;ui.selected=ui.date;}));
$('previous-date').onclick=()=>navigate(()=>{ui.date=ui.view==='month'?C.shiftMonth(ui.date,-1):C.addDays(ui.date,ui.view==='week'?-7:-1);ui.selected=ui.date;});
$('next-date').onclick=()=>navigate(()=>{ui.date=ui.view==='month'?C.shiftMonth(ui.date,1):C.addDays(ui.date,ui.view==='week'?7:1);ui.selected=ui.date;});
$('jump-today').onclick=()=>navigate(()=>{ui.date=today();ui.selected=ui.date;});
$('logout-button').onclick=async()=>{try{const {error}=await client.auth.signOut();if(error)throw error;location.replace('index.html');}catch(e){status('Could not log out: '+e.message,true);}};
client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){$('planner').hidden=true;location.replace('index.html');}});
async function start(){
  if(ui.busy)return;setBusy(true);$('startup-error').hidden=true;status('Opening your planner…');
  try{if(!await db.initialize()){location.replace('index.html');return;}ui.date=ui.date||today();ui.selected=ui.selected||ui.date;$('welcome-message').textContent=db.user.email;await refresh();$('planner').hidden=false;initialized=true;lastDay=today();status('');}
  catch(e){$('startup-message').textContent=e.message;$('startup-error').hidden=false;$('planner').hidden=true;status('Could not open the planner.',true);}
  finally{setBusy(false);}
}
$('retry-button').onclick=start;
let lastDay=null;
setInterval(()=>{if(!initialized||ui.busy||dialogBusy||$('editor-dialog').open||document.hidden)return;const d=today();if(lastDay&&d!==lastDay)navigate(()=>{ui.date=d;ui.selected=d;});lastDay=d;},60000);
start();
