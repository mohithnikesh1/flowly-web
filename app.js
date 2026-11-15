/* Goal Planner Phase 1. No AI, secrets, build tools or additional paid services. */
'use strict';
const C = PlannerCore;
const LOGIN_PAGE = document.body.dataset.preview === 'true' ? 'preview-login.html' : 'index.html';
const client = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const db = new PlannerData(client);
const $ = id => document.getElementById(id);
const ui = { page: 'today', detailGoal: null, view: 'today', date: null, selected: null, filter: 'active', busy: false, opened: new Set(), history: {}, overdue: 15 };
let dialogSave = null, dialogBusy = false, initialized = false;
const names = { pursuit: 'Pursuit', avoidance: 'Avoidance', active: 'Active', paused: 'Paused', completed: 'Completed', abandoned: 'Archived', pending: 'Pending', skipped: 'Skipped', missed: 'Missed', clean: 'Clean day', difficult_day: 'Difficult day', relapse: 'Lapse', unlogged: 'Not logged', archived: 'Archived' };
function el(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; }
function button(text, action, className = '') { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', action); return b; }
function actions(...buttons) { const e = el('div', 'actions'); e.append(...buttons); return e; }
// SVG paths are fixed interface geometry; user content always uses textContent/value.
const iconPaths = {
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  chart:'<path d="M4 20V10h4v10m4 0V4h4v16m4 0v-7M3 20h19"/>',
  settings:'<circle cx="12" cy="12" r="4"/><path d="m12 2 2 3 4-1 1 4 3 2-2 3 1 4-4 1-2 3-3-2-4 1-1-4-3-2 2-3-1-4 4-1Z"/>',
  refresh:'<path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5m-4 8a8 8 0 0 0 14 3l3-3m0 5v-5h-5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', x:'<path d="m6 6 12 12M6 18 18 6"/>',
  'chevron-left':'<path d="m15 5-7 7 7 7"/>', 'chevron-right':'<path d="m9 5 7 7-7 7"/>',
  leaf:'<path d="M20 3C8 2 2 7 5 15c4 8 15 1 15-12ZM4 21 15 9"/>',
  check:'<path d="m5 12 4 4L19 6"/>', clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
function icon(name){const wrap=el('span','icon-wrap');wrap.setAttribute('aria-hidden','true');wrap.innerHTML='<svg class="icon" viewBox="0 0 24 24">'+(iconPaths[name]||iconPaths.target)+'</svg>';return wrap;}
function hydrateIcons(){document.querySelectorAll('[data-icon]').forEach(e=>e.replaceChildren(icon(e.dataset.icon)));}
let toastTimer, celebrationTimer, progressValues=new Map(), nextProgressValues=new Map();
function reducedMotion(){return $('reduce-motion').checked || (typeof matchMedia==='function' && matchMedia('(prefers-reduced-motion: reduce)').matches);}
function motion(element,frames,options={}){if(!element?.animate||reducedMotion())return Promise.resolve();if(typeof PlannerMotion!=='undefined')return PlannerMotion.animate(element,frames,{duration:300,easing:'cubic-bezier(.22,1,.36,1)',...options});return element.animate(frames,{duration:220,easing:'cubic-bezier(.22,1,.36,1)',...options}).finished.catch(()=>{});}
function enter(element){if(typeof PlannerMotion!=='undefined')return PlannerMotion.spring(element,{y:12,scale:1},420);return motion(element,[{opacity:.25,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}]);}
function status(message = '', error = false) {
  clearTimeout(toastTimer);const box=$('page-status');box.textContent=message;box.className=error?'error':'muted';
  if(message)motion(box,[{opacity:0},{opacity:1}],{duration:150});
  if(message&&!error&&!/…$/.test(message))toastTimer=setTimeout(()=>{box.textContent='';},4500);
}
function actionMenu(label,items){
  const menu=el('details','action-menu'), summary=el('summary','','⋯'), list=el('div','menu-items');
  summary.setAttribute('aria-label',label);summary.title=label;
  items.forEach(item=>{const b=button(item.label,()=>{menu.open=false;return item.run();},item.danger?'danger-text':'');list.append(b);});
  menu.append(summary,list);return menu;
}
function emptyState(title,copy,action){const box=el('div','empty-state');box.append(icon('sun'),el('h3','',title),el('p','',copy));if(action)box.append(action);return box;}
function visiblePage(){return $(ui.page==='today'||ui.page==='calendar'?'planning-view':ui.page+'-view');}
function renderPage(){
  $('planning-view').hidden=!['today','calendar'].includes(ui.page);
  ['goals','progress','settings'].forEach(page=>$(page+'-view').hidden=ui.page!==page);
  document.querySelectorAll('[data-page]').forEach(b=>{if(b.dataset.page===ui.page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  const name=ui.page.charAt(0).toUpperCase()+ui.page.slice(1);$('page-name').textContent=name;document.title=name+' · Goal Planner';const glow=document.querySelector('.ambient-header');if(glow)glow.hidden=ui.page!=='today';if(typeof PlannerMotion!=='undefined')PlannerMotion.highlights();
}
function setPage(page){
  if(ui.busy||!initialized)return;
  ui.page=page;
  if(page==='today'){ui.view='today';ui.date=today();ui.selected=ui.date;}
  if(page==='calendar'&&ui.view==='today')ui.view='week';
  render();enter(visiblePage());
}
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
  $('quick-task').disabled=value||!initialized; $('detail-content').inert=value; $('saving-indicator').hidden=!value;
}
async function refresh() { await db.refresh(horizon()); const layout=typeof PlannerMotion!=='undefined'?PlannerMotion.capture():null;render();if(layout)PlannerMotion.reflow(layout); }
async function change(action, message = 'Saved.', afterSave = null) {
  if (ui.busy) return;
  const focusedOccurrence=document.activeElement?.closest?.('[data-occurrence]')?.dataset.occurrence;
  setBusy(true); status('Saving…');
  let saved = false;
  try { await action(); saved = true; if(afterSave)await afterSave(); await refresh(); status(message); return true; }
  catch (e) { status((saved ? 'Your change was saved, but refreshing failed. Click Refresh. ' : '') + e.message, true); }
  finally { setBusy(false);if(focusedOccurrence){const row=Array.from(document.querySelectorAll('[data-occurrence]')).find(r=>r.dataset.occurrence===focusedOccurrence);row?.querySelector('.check-button')?.focus();}else if($('detail-dialog').open)$('close-detail').focus(); }
}
async function navigate(action) {
  if (ui.busy) return;
  action(); setBusy(true); status('Updating your planner…');
  try { await refresh(); status(''); } catch(e) { status(e.message, true); } finally { setBusy(false); }
  enter(visiblePage());
}
function progressBar(value,label,key=label){
  const track=el('div','progress-track'+(label.includes('consistency')?' avoidance-track':'')), fill=el('div','progress-fill');
  track.setAttribute('role','progressbar');track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax','100');track.setAttribute('aria-valuenow',String(value));track.setAttribute('aria-label',label);
  fill.style.width=value+'%';track.append(fill);nextProgressValues.set(key,value);
  const previous=progressValues.get(key)??0;
  if(previous!==value&&typeof requestAnimationFrame==='function')requestAnimationFrame(()=>{motion(fill,[{width:previous+'%'},{width:value+'%'}],{duration:520});});
  return track;
}
function sectionDetails(parent, label, key, build) {
  const details = el('details', 'nested-section'); details.open = ui.opened.has(key);
  details.append(el('summary', '', label)); const content = el('div', 'nested-content'); build(content); details.append(content);
  details.addEventListener('toggle', () => { if (!details.isConnected) return; details.open ? ui.opened.add(key) : ui.opened.delete(key); });
  parent.append(details);if(typeof PlannerMotion!=='undefined')PlannerMotion.expand(details);
}
function occurrenceRow(occ) {
  const task=taskById(occ.task_id),goal=goalById(task.goal_id),milestone=db.data.milestones.find(m=>m.id===task.milestone_id);
  const row=el('article',`agenda-row state-${occ.status}`),body=el('div','row-copy');row.dataset.occurrence=occ.id;row.dataset.motionKey='occurrence:'+occ.id;
  body.append(el('h3','',task.title),el('p','muted',`${timeLabel(occ.scheduled_time)} · ${goal.title}${milestone?' / '+milestone.title:''}`));
  if(occ.note)body.append(el('p','muted',occ.note));
  const update=state=>change(()=>db.update('task_occurrences',occ.id,{status:state,completed_at:state==='completed'?new Date().toISOString():null}),`Task ${state==='pending'?'reset':state}.`,async()=>{
    if(state==='completed'){ui.opened.add('completed');check.classList.add('check-success');check.replaceChildren(icon('check'));await motion(check,[{transform:'scale(.8)'},{transform:'scale(1.18)'},{transform:'scale(1)'}],{duration:240});}
    // Keep the saved row visible until refresh can move it to its new position.
  });
  const complete=occ.status==='completed',check=button('',()=>update(complete?'pending':'completed'),'check-button'+(complete?' checked':''));
  check.setAttribute('aria-label',(complete?'Mark incomplete: ':'Complete: ')+task.title);check.setAttribute('aria-pressed',String(complete));if(complete)check.append(icon('check'));
  const items=[];
  if(['pending','missed'].includes(occ.status))items.push({label:'Skip this occurrence',run:()=>update('skipped')},{label:'Reschedule',run:()=>rescheduleDialog(occ,task)});
  else items.push({label:'Undo '+(complete?'completion':'skip'),run:()=>update('pending')});
  items.push({label:'View goal',run:()=>openGoal(goal)});
  const controls=actions();if(occ.status==='missed')controls.append(el('span','badge amber','Missed'));if(occ.status==='skipped')controls.append(el('span','badge','Skipped'));
  controls.append(actionMenu('Actions for '+task.title,items));row.append(check,body,controls);return row;
}
function render() {
  $('timezone-label').textContent = db.timezone;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === ui.view)));
  nextProgressValues=new Map();renderPage();renderSchedule();renderOverdue();renderGoals();renderFocus();renderProgress();renderGoalDetail();progressValues=nextProgressValues;
}
function renderSchedule() {
  const date = ui.date, selected = ui.selected || date, grid = $('calendar-grid'); grid.replaceChildren();
  $('schedule-heading').textContent = ui.view === 'month' ? C.dateLabel(date, { month: 'long', year: 'numeric', day: undefined }) : ui.view === 'week' ? `Week of ${C.dateLabel(C.weekStart(date))}` : C.dateLabel(date, { weekday: 'long', month: 'long', day: 'numeric' });
  $('schedule-subtitle').textContent=ui.view==='today'?(date===today()?'A little focus. A little progress.':'Your plan for this day.'):'Your time, with room for what matters.';
  if(ui.view==='today'){const strip=el('div','week-strip');for(let i=0;i<7;i++){const d=C.addDays(C.weekStart(date),i),b=button('',()=>navigate(()=>{ui.date=d;ui.selected=d;}));b.append(el('span','date-weekday',['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]),el('span','date-number',String(Number(d.slice(-2)))));b.setAttribute('aria-label',C.dateLabel(d,{weekday:'long',year:'numeric'}));b.setAttribute('aria-pressed',String(d===date));if(d===date)b.classList.add('is-selected');if(d===today())b.classList.add('is-today');strip.append(b);}grid.append(strip);if(typeof PlannerMotion!=='undefined')PlannerMotion.highlights();}
  if (ui.view !== 'today') {
    const dates = ui.view === 'week' ? Array.from({length:7}, (_,i) => C.addDays(C.weekStart(date),i)) : C.monthGrid(date);
    const wrapper = el('div', 'calendar-scroll'), calendar = el('div', `calendar ${ui.view}`);
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach(d => calendar.append(el('div','weekday',d)));
    dates.forEach(d => {
      const cell = button('', () => { ui.selected = d; renderSchedule(); renderFocus(); enter($('day-agenda')); }); cell.className = 'calendar-day';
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
  const completed=occurrences.filter(o=>o.status==='completed'),skipped=occurrences.filter(o=>o.status==='skipped'),pending=occurrences.filter(o=>!['completed','skipped'].includes(o.status));
  $('day-summary').textContent=`${completed.length} of ${occurrences.length} complete`;
  $('today-count').textContent=String(orderedOccurrences(today()).filter(o=>['pending','missed'].includes(o.status)).length);
  if(!occurrences.length)agenda.append(emptyState('A little room in your day.','Add a task, or enjoy the space you’ve made.',button('Add task',quickTask,'primary')));
  if(ui.view==='today'&&pending.length){
    const allDay=pending.filter(o=>!o.scheduled_time);if(allDay.length){agenda.append(el('h3','day-section-title','Anytime'));allDay.forEach(o=>agenda.append(occurrenceRow(o)));}
    const timed=pending.filter(o=>o.scheduled_time);
    if(timed.length){const timeline=el('div','timeline');const hours=timed.map(o=>Number(o.scheduled_time.slice(0,2))),first=Math.min(8,...hours),last=Math.max(20,...hours);let currentHour=-1;if(day===today())currentHour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:db.timezone,hour:'2-digit',hourCycle:'h23'}).format(new Date()));
      for(let hour=first;hour<=last;hour++){const line=el('div','timeline-hour'+(hour===currentHour?' current-hour':'')),label=el('span','hour-label',`${String(hour).padStart(2,'0')}:00`),events=el('div','hour-events');timed.filter(o=>Number(o.scheduled_time.slice(0,2))===hour).forEach(o=>events.append(occurrenceRow(o)));line.append(label,events);timeline.append(line);}agenda.append(timeline);
    }
  }else pending.forEach(o=>agenda.append(occurrenceRow(o)));
  if(completed.length||skipped.length){const done=el('details','completed-section');done.open=ui.opened.has('completed');done.append(el('summary','',`Completed (${completed.length})${skipped.length?' · Skipped ('+skipped.length+')':''}`));[...completed,...skipped].forEach(o=>done.append(occurrenceRow(o)));done.addEventListener('toggle',()=>{if(done.isConnected)done.open?ui.opened.add('completed'):ui.opened.delete('completed');});agenda.append(done);}
  // Goal and milestone target dates are useful calendar context, not task completions.
  db.data.goals.filter(g => g.status === 'active').forEach(g => {
    if (g.target_date === day) agenda.append(el('p','deadline',`Goal target: ${g.title}`));
    goalMilestones(g.id).filter(m => m.target_date === day).forEach(m => agenda.append(el('p','deadline',`Milestone target: ${m.title} · ${g.title}`)));
  });
  const avoids = db.data.goals.filter(g => g.goal_type === 'avoidance' && g.status === 'active' && g.start_date <= day && !C.pausedOn(day,periodRows(g.id),db.timezone));
  if (ui.view==='today')return;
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
function renderGoals(){
  const list=$('goals-list');list.replaceChildren();const goals=db.data.goals.filter(g=>ui.filter==='all'||g.status===ui.filter).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  $('goal-count').textContent=goals.length+' goal'+(goals.length===1?'':'s');
  if(!goals.length)list.append(emptyState('Give your next step a direction.','Create a goal and break it into milestones you can reach.',button('New goal',()=>goalDialog(),'primary')));
  goals.forEach(g=>{const card=el('article','goal-summary');card.dataset.motionKey='goal:'+g.id;const head=el('div','section-header'),symbol=el('span','goal-symbol '+g.goal_type);symbol.append(icon(g.goal_type==='avoidance'?'leaf':'target'));head.append(symbol,el('span','badge',names[g.status]));card.append(head,el('h3','',g.title));if(g.description)card.append(el('p','summary-description',g.description));
    const p=g.goal_type==='pursuit'?C.progress(goalMilestones(g.id)):C.scoreDays(checkinDays(g));
    card.append(el('p','progress-label',g.goal_type==='pursuit'?(p.total?`${p.completed} of ${p.total} milestones · ${p.percent}%`:'No milestones yet'):`Consistency ${p.score}/100 · ${p.current} day streak`));
    if(g.goal_type==='avoidance'||p.total)card.append(progressBar(g.goal_type==='avoidance'?p.score:p.percent,g.goal_type==='avoidance'?'Avoidance consistency score':'Milestone completion',g.id));
    const bottom=el('div','summary-bottom');bottom.append(el('span','muted',g.target_date?'Target '+C.dateLabel(g.target_date):names[g.goal_type]+' goal'),button('View goal ↗',()=>openGoal(g),'text-button'));card.append(bottom);list.append(card);
  });
}
function buildGoalCard(g){
    const card = el('article','goal-card'), head = el('div','section-header'), copy = el('div');
    copy.append(el('h3','goal-title',g.title), el('p','muted',`${names[g.goal_type]} · ${names[g.status]}${g.target_date ? ' · Target '+C.dateLabel(g.target_date,{year:'numeric'}) : ''}`));
    head.append(copy, button('Edit', () => goalDialog(g))); card.append(head);
    if (g.description) card.append(el('p','description',g.description));
    if (g.goal_type === 'pursuit') {
      const p = C.progress(goalMilestones(g.id));
      card.append(el('p','progress-label',p.total ? `${p.completed} of ${p.total} milestones completed · ${p.percent}%` : 'No milestones yet.'));
      if (p.total) card.append(progressBar(p.percent,'Milestone completion',g.id));
    } else renderAvoidance(card,g);
    const goalTasks = db.data.tasks.filter(t => t.goal_id === g.id), taskIds = new Set(goalTasks.map(t => t.id));
    const due = db.data.task_occurrences.filter(o => taskIds.has(o.task_id) && o.scheduled_date >= C.weekStart(today()) && o.scheduled_date < today() && !C.pausedOn(o.scheduled_date,periodRows(g.id),db.timezone));
    card.append(el('p','muted',`${due.filter(o=>o.status==='completed').length} of ${due.length} tasks completed on elapsed days this week.`));
    const controls=actions(button('+ Task',()=>taskDialog(g)),button('+ Milestone',()=>milestoneDialog(g)));controls.classList.add('goal-detail-actions');
    const options=g.status==='active'?[{label:'Pause goal',run:()=>transitionGoal(g,'paused')},{label:'Finish goal',run:()=>transitionGoal(g,'completed')},{label:'Archive goal',run:()=>transitionGoal(g,'abandoned')}]:[{label:g.status==='paused'?'Resume goal':'Reactivate goal',run:()=>transitionGoal(g,'active')}];
    options.push({label:'Delete goal',run:()=>deleteGoal(g),danger:true});controls.append(actionMenu('More goal actions',options));card.append(controls);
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
      // Ended schedules (kept for their history after a schedule change) are listed after current ones.
      const ended=t=>Boolean(t.end_date&&t.end_date<today());
      goalTasks.slice().sort((a,b)=>Number(ended(a))-Number(ended(b))).forEach(t => {
        const row=el('div','item-row'+(ended(t)?' task-ended':'')), body=el('div','row-copy'), milestone=db.data.milestones.find(m=>m.id===t.milestone_id);
        body.append(el('h4','',t.title),el('p','muted',`${recurrenceLabel(t)} · ${timeLabel(t.scheduled_time)}${milestone ? ' · '+milestone.title : ''}`),el('p','muted',`${ended(t)?'Started':'Starts'} ${C.dateLabel(t.start_date,{year:'numeric'})}${t.end_date ? (ended(t)?' · Ended ':' · Ends ')+C.dateLabel(t.end_date,{year:'numeric'}) : ''}`));
        if (t.description) body.append(el('p','muted',t.description));
        row.append(body,actions(button('Edit',()=>taskDialog(g,t)),button('Delete',()=>deleteTask(t),'danger-text')));container.append(row);
      });
      container.append(button('+ Add task',()=>taskDialog(g)));
    });
    return card;
}
function openGoal(g){if(ui.busy)return;ui.detailGoal=g.id;renderGoalDetail();if(!$('detail-dialog').open){$('detail-dialog').showModal();if(typeof PlannerMotion!=='undefined')PlannerMotion.spring($('detail-dialog'),{x:64,scale:1},480);}}
function renderGoalDetail(){if(!ui.detailGoal)return;const g=goalById(ui.detailGoal);if(!g){$('detail-dialog').close();ui.detailGoal=null;return;}$('detail-title').textContent='Goal details';$('detail-content').replaceChildren(buildGoalCard(g));}
function renderAvoidance(card,g) {
  const days=checkinDays(g), score=C.scoreDays(days);
  const box=el('div','consistency'); box.append(el('p','progress-label',`Consistency ${score.score}/100`),progressBar(score.score,'Avoidance consistency score',g.id));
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
    if(days.length>count)container.append(button('Show 14 more days',()=>{ui.history[g.id]=count+14;renderGoalDetail();}));
    if(g.start_date<=today())container.append(button('Choose a date to correct',()=>checkinDialog(g,today())));
  });
}
function renderFocus(){
  const list=$('focus-goals');list.replaceChildren();
  const goals=db.data.goals.filter(g=>g.status==='active'&&g.goal_type==='pursuit');
  goals.slice(0,3).forEach(g=>{const card=el('article','focus-card'),head=el('div','focus-card-heading'),symbol=el('span','goal-symbol');symbol.append(icon('target'));head.append(symbol,el('h3','',g.title));card.append(head);const p=C.progress(goalMilestones(g.id));card.append(el('p','progress-label',p.total?`${p.completed} of ${p.total} milestones complete`:'Ready for your first milestone'));if(p.total)card.append(progressBar(p.percent,'Milestone completion',g.id));card.append(button('View milestones ↗',()=>{ui.opened.add(g.id+':milestones');openGoal(g);},'text-button'));list.append(card);});
  if(!goals.length)list.append(emptyState('Something to work toward.','Your active pursuit goals will appear here.',button('New goal',()=>goalDialog())));
  const checks=$('focus-checkins');checks.replaceChildren();const day=ui.view==='today'?ui.date:ui.selected;
  const avoids=db.data.goals.filter(g=>g.status==='active'&&g.goal_type==='avoidance'&&g.start_date<=day&&!C.pausedOn(day,periodRows(g.id),db.timezone));
  avoids.forEach(g=>{const card=el('article','focus-card'),head=el('div','focus-card-heading'),symbol=el('span','goal-symbol avoidance'),record=db.data.avoidance_checkins.find(c=>c.goal_id===g.id&&c.checkin_date===day);symbol.append(icon('leaf'));head.append(symbol,el('h3','',g.title));card.append(head,el('p','muted',record?names[record.status]:day>today()?'Check in on this date.':day<today()?'You can still log this day.':'How did today go?'));if(day<=today())card.append(button(record?'Edit check-in':'Daily check-in',()=>checkinDialog(g,day),'checkin-action'));card.append(button('View history ↗',()=>{ui.opened.add(g.id+':history');openGoal(g);},'text-button'));checks.append(card);});
  if(!avoids.length)checks.append(el('p','muted','No check-ins due on this date.'));
}
function renderProgress(){
  const list=$('progress-list');list.replaceChildren();const overview=el('div','progress-overview');
  const stats=[['Active goals',db.data.goals.filter(g=>g.status==='active').length,'In progress'],['Milestones reached',db.data.milestones.filter(m=>m.status==='completed').length,'Across your goals'],['Goals completed',db.data.goals.filter(g=>g.status==='completed').length,'Steps worth celebrating']];
  stats.forEach(([label,value,note])=>{const card=el('div','stat-card');card.append(el('p','',label),el('strong','',String(value)),el('p','',note));overview.append(card);});list.append(overview);
  const goals=db.data.goals.filter(g=>g.status!=='abandoned');
  if(!goals.length)list.append(emptyState('Progress starts with a goal.','Your milestones and daily check-ins will build a picture here.',button('New goal',()=>goalDialog(),'primary')));
  goals.forEach(g=>{const section=el('article','progress-goal'),head=el('div','section-header');head.append(el('h2','',g.title),button('View goal ↗',()=>openGoal(g),'text-button'));section.append(head);
    if(g.goal_type==='pursuit'){const p=C.progress(goalMilestones(g.id));section.append(el('p','muted',p.total?`${p.completed} of ${p.total} milestones completed · ${p.percent}%`:'Add milestones to track your goal’s progress.'));if(p.total)section.append(progressBar(p.percent,'Milestone completion',g.id));}
    else{const days=checkinDays(g),p=C.scoreDays(days);section.append(el('p','muted',`Consistency ${p.score}/100 · ${p.current} day streak · Best ${p.longest} days`),progressBar(p.score,'Avoidance consistency score',g.id));
      const strip=el('div','history-strip');days.slice(-28).forEach(d=>{const cell=el('span','history-day '+d.status);cell.title=C.dateLabel(d.checkin_date)+': '+(names[d.status]||d.status);cell.setAttribute('aria-label',cell.title);strip.append(cell);});section.append(strip);
      const legend=el('div','history-legend');[['clean','Avoided'],['relapse','Lapse'],['missed','Missed'],['paused','Paused']].forEach(([state,label])=>{const item=el('span'),swatch=el('span','legend-swatch '+state);item.append(swatch,document.createTextNode(label));legend.append(item);});section.append(legend,el('p','small muted','Daily history · up to the last 28 tracked days'));
    }list.append(section);
  });
}
let dialogNext=null;
function quickTask(){
  if(ui.busy||!initialized)return;const goals=db.data.goals.filter(g=>g.status==='active');
  if(!goals.length){goalDialog();return;}
  if(goals.length===1){taskDialog(goals[0]);return;}
  openEditor('Add a task',()=>{field('goal_id','Which goal is this task for?',{required:true,options:goals.map(g=>[g.id,g.title]),value:goals[0].id});},null);
  $('save-editor').textContent='Continue';dialogNext=v=>{const g=goalById(v.goal_id);if(g)taskDialog(g);};
}
async function closeDialog(dialog){
  if(dialog.dataset.closing==='true')return;dialog.dataset.closing='true';
  await motion(dialog,[{opacity:1,transform:'translateX(0)'},{opacity:0,transform:dialog.id==='confirm-dialog'?'translateY(8px)':'translateX(25px)'}],{duration:150});
  dialog.close();dialog.dataset.closing='false';
}
function confirmChoice(title,copy,label='Confirm',destructive=false){
  if(ui.busy)return Promise.resolve(false);
  return new Promise(resolve=>{const dialog=$('confirm-dialog');$('confirm-title').textContent=title;$('confirm-copy').textContent=copy;$('accept-confirm').textContent=label;$('accept-confirm').className='primary'+(destructive?' destructive':'');let settled=false;
    const finish=async value=>{if(settled)return;settled=true;await closeDialog(dialog);resolve(value);};
    $('cancel-confirm').onclick=()=>finish(false);$('accept-confirm').onclick=()=>finish(true);dialog.oncancel=e=>{e.preventDefault();finish(false);};dialog.showModal();if(typeof PlannerMotion!=='undefined')PlannerMotion.spring(dialog,{y:12,scale:.97},360);$('cancel-confirm').focus();
  });
}
function celebrate(){clearTimeout(celebrationTimer);const box=$('celebration');box.hidden=false;if(typeof PlannerMotion!=='undefined')PlannerMotion.ripple(box);motion(box,[{opacity:0,translate:'0 14px',scale:.94},{opacity:1,translate:'0 0',scale:1}],{duration:340});celebrationTimer=setTimeout(()=>{box.hidden=true;},4000);}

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
  if(ui.busy)return;dialogNext=null;$('editor-title').textContent=title;$('editor-fields').replaceChildren();$('editor-error').textContent='';$('save-editor').textContent='Save';dialogSave=save;build();$('editor-dialog').showModal();if(typeof PlannerMotion!=='undefined')PlannerMotion.spring($('editor-dialog'),{x:64,scale:1},480);
}
function closeEditor(){if(!dialogBusy)return closeDialog($('editor-dialog'));}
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
    const hasEnded=Boolean(t?.end_date&&t.end_date<today());
    if(hasEnded){$('editor-fields').append(el('p','muted','This schedule has ended and is kept for its history. Add a new task to plan more days.'));return;}
    const repeat=field('recurrence_type','Repeats',{value:t?.recurrence_type||'once',options:[['once','One time'],['daily','Daily'],['every_n_days','Every N days'],['weekly','Selected weekdays']]});
    const interval=field('interval_days','Repeat every how many days?',{type:'number',value:t?.interval_days||2,min:1,max:36600});interval.step='1';
    const weekdayBox=el('fieldset','weekday-picker');weekdayBox.append(el('legend','','Weekdays'));['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach((n,i)=>{const lab=el('label'),cb=el('input');cb.type='checkbox';cb.name='weekday';cb.value=i;cb.checked=Boolean(t?.days_of_week?.includes(i));lab.append(cb,document.createTextNode(n));weekdayBox.append(lab);});$('editor-fields').append(weekdayBox);
    let endField;const toggle=()=>{interval.parentElement.hidden=repeat.value!=='every_n_days';weekdayBox.hidden=repeat.value!=='weekly';if(endField)endField.parentElement.hidden=repeat.value==='once';};repeat.onchange=toggle;
    if(!t)field('start_date','Start date',{type:'date',value:today(),required:true});
    endField=field('end_date','End date (optional)',{type:'date',value:t?.end_date});field('scheduled_time','Time (leave empty for all day)',{type:'time',value:t?.scheduled_time?.slice(0,5)});toggle();
    if(t){field('applies_from','Schedule changes apply from',{type:'date',value:today(),required:true,min:today()});$('editor-fields').append(el('p','muted',`${t.start_date<=today()?'Started':'Starts'} ${C.dateLabel(t.start_date,{year:'numeric'})}. Past days and anything you completed, skipped or moved by hand stay as they are. To move one date only, use Reschedule in the calendar.`));}
  },async v=>{
    const payload={title:validTitle(v.title),description:v.description.trim()||null,milestone_id:v.milestone_id||null};
    if(t){
      let plan={kind:'none'};
      if(!(t.end_date&&t.end_date<today())){
        const next={recurrence_type:v.recurrence_type,interval_days:v.recurrence_type==='every_n_days'?Number(v.interval_days):null,days_of_week:v.recurrence_type==='weekly'?new FormData($('editor-form')).getAll('weekday').map(Number):null,end_date:v.end_date||null,scheduled_time:v.scheduled_time||null};
        plan=C.scheduleChange(t,next,v.applies_from||today(),db.data.task_occurrences,today());
      }
      if(plan.kind!=='none'&&!await confirmChoice('Change this schedule?',scheduleChangeText(t,plan,payload.title),'Change schedule'))throw new Error('Schedule change cancelled. Nothing was saved.');
      if(plan.newTask)Object.assign(plan.newTask,payload);
      await db.update('tasks',t.id,payload);
      if(plan.kind!=='none')await db.changeSchedule(t,plan);
    }else{
      C.parseDate(v.start_date);if(v.end_date&&v.end_date<v.start_date)throw new Error('End date must be on or after the start date.');
      const task={...payload,goal_id:g.id,recurrence_type:v.recurrence_type,start_date:v.start_date,end_date:v.end_date||null,scheduled_time:v.scheduled_time||null,interval_days:v.recurrence_type==='every_n_days'?Number(v.interval_days):null,days_of_week:v.recurrence_type==='weekly'?new FormData($('editor-form')).getAll('weekday').map(Number):null};
      C.recurrence(task,v.start_date);await db.insert('tasks',task);
    }ui.opened.add(g.id+':tasks');
  });
}
// Plain-language summary of a schedule change for the confirmation dialog.
function scheduleChangeText(t,plan,title){
  const day=d=>C.dateLabel(d,{weekday:'short',year:'numeric'}),n=(count,word)=>`${count} ${word}${count===1?'':'s'}`,parts=[];
  const repeats=x=>x.recurrence_type==='once'?'once':x.recurrence_type==='daily'?'daily':x.recurrence_type==='every_n_days'?`every ${x.interval_days} days`:'every '+[...(x.days_of_week||[])].sort((a,b)=>a-b).map(d=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ');
  const pattern=x=>`${repeats(x)}${x.scheduled_time?' at '+timeLabel(x.scheduled_time):', all day'}`;
  if(plan.kind==='split'){
    parts.push(`From ${day(plan.from)}, “${title}” will repeat ${pattern(plan.newTask)}${plan.newTask.end_date?' until '+day(plan.newTask.end_date):''}.`);
    parts.push(`The current schedule ends on ${day(C.addDays(plan.from,-1))} and keeps its history.`);
    if(plan.removeIds.length)parts.push(`${n(plan.removeIds.length,'upcoming day')} on the old schedule will be removed.`);
  }else if(plan.kind==='replace'){
    parts.push(`“${title}” hasn’t started yet, so its schedule is replaced: it will repeat ${pattern({...t,...plan.taskUpdate})}.`);
  }else{
    if(plan.timeChanged)parts.push(plan.taskUpdate.scheduled_time?`From ${day(plan.from)}, it moves to ${timeLabel(plan.taskUpdate.scheduled_time)} (${n(plan.retimeIds.length,'upcoming day')} updated).`:`From ${day(plan.from)}, it becomes an all-day task (${n(plan.retimeIds.length,'upcoming day')} updated).`);
    if(plan.endChanged)parts.push(plan.taskUpdate.end_date?`It will end on ${day(plan.taskUpdate.end_date)}${plan.removeIds.length?`; ${n(plan.removeIds.length,'upcoming day')} after that will be removed`:''}.`:'It will no longer have an end date.');
  }
  if(plan.keptMoved)parts.push(`${n(plan.keptMoved,'day')} you moved or added a note to will stay as they are.`);
  return parts.join(' ');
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
async function transitionGoal(g,next){
  const text=next==='paused'?`Pause “${g.title}”? Tasks and check-in scoring stop during the pause. The pause date is excluded until you resume.`:next==='active'?`Resume “${g.title}” from today? Paused days stay excluded.`:next==='completed'?`Finish “${g.title}”? Future tasks and check-in scoring stop. Your history stays saved.`:`Archive “${g.title}”? Its history stays saved, and you can reactivate it later.`;
  if(await confirmChoice(next==='completed'?'Finish this goal?':'Change goal status?',text,next==='completed'?'Finish goal':'Confirm')){const ok=await change(()=>db.transition(g.id,next),'Goal status updated.');if(ok&&next==='completed')celebrate();}
}
async function deleteGoal(g){if(await confirmChoice('Delete this goal?',`Permanently delete “${g.title}” and all its milestones, tasks, occurrence history, check-ins and pause history? There is no Undo. Archive keeps the history instead.`,'Delete goal',true))await change(()=>db.remove('goals',g.id),'Goal deleted.');}
async function deleteMilestone(m){if(await confirmChoice('Delete this milestone?',`Delete “${m.title}”? Its tasks remain under the goal, without this milestone. There is no Undo.`,'Delete milestone',true))await change(()=>db.remove('milestones',m.id),'Milestone deleted.');}
async function deleteTask(t){if(await confirmChoice('Delete this task?',`Permanently delete “${t.title}” and every occurrence, including completed and skipped history? There is no Undo.`,'Delete task',true))await change(()=>db.remove('tasks',t.id),'Task deleted.');}

$('editor-form').addEventListener('submit',async event=>{
  event.preventDefault();if(dialogBusy)return;if(dialogNext){const next=dialogNext,v=values();dialogNext=null;$('editor-dialog').close();next(v);return;}dialogBusy=true;$('editor-error').textContent='';$('save-editor').disabled=true;$('save-editor').textContent='Saving…';
  let saved=false;
  try{await dialogSave(values());saved=true;await closeDialog($('editor-dialog'));setBusy(true);await refresh();status('Saved.');}
  catch(e){if(saved)status('Saved, but refreshing failed. Click Refresh. '+e.message,true);else $('editor-error').textContent=e.message;}
  finally{dialogBusy=false;$('save-editor').disabled=false;$('save-editor').textContent='Save';setBusy(false);if(!$('editor-dialog').open&&$('detail-dialog').open)$('close-detail').focus();}
});
$('close-editor').onclick=closeEditor;$('cancel-editor').onclick=closeEditor;$('editor-dialog').addEventListener('cancel',e=>{e.preventDefault();if(!dialogBusy)closeEditor();});
$('new-goal').onclick=()=>goalDialog();$('goal-filter').onchange=e=>{ui.filter=e.target.value;const before=typeof PlannerMotion!=='undefined'?PlannerMotion.capture():null;renderGoals();if(before)PlannerMotion.reflow(before);};
$('more-overdue').onclick=()=>{ui.overdue+=15;renderOverdue();};
$('refresh-button').onclick=()=>initialized?navigate(()=>{}):start();
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>navigate(()=>{ui.view=b.dataset.view;ui.page=ui.view==='today'?'today':'calendar';ui.selected=ui.date;}));
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>setPage(b.dataset.page));
$('quick-task').onclick=quickTask;$('view-all-goals').onclick=()=>setPage('goals');
$('close-detail').onclick=()=>{if(!ui.busy)closeDialog($('detail-dialog'));};
$('detail-dialog').addEventListener('cancel',e=>{e.preventDefault();if(!ui.busy)closeDialog($('detail-dialog'));});
$('detail-dialog').addEventListener('close',()=>{ui.detailGoal=null;});
$('previous-date').onclick=()=>navigate(()=>{ui.date=ui.view==='month'?C.shiftMonth(ui.date,-1):C.addDays(ui.date,ui.view==='week'?-7:-1);ui.selected=ui.date;});
$('next-date').onclick=()=>navigate(()=>{ui.date=ui.view==='month'?C.shiftMonth(ui.date,1):C.addDays(ui.date,ui.view==='week'?7:1);ui.selected=ui.date;});
$('jump-today').onclick=()=>navigate(()=>{ui.date=today();ui.selected=ui.date;});
$('logout-button').onclick=async()=>{try{const {error}=await client.auth.signOut();if(error)throw error;location.replace(LOGIN_PAGE);}catch(e){status('Could not log out: '+e.message,true);}};
client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){$('planner').hidden=true;location.replace(LOGIN_PAGE);}});
async function start(){
  if(ui.busy)return;setBusy(true);$('startup-error').hidden=true;status('Opening your planner…');
  try{if(!await db.initialize()){location.replace(LOGIN_PAGE);return;}ui.date=ui.date||today();ui.selected=ui.selected||ui.date;const email=db.user.email||'',isGuest=Boolean(db.user.is_anonymous);$('welcome-message').textContent=isGuest?'Guest':email;$('settings-email').textContent=isGuest?'Guest account: not saved to an email yet.':email;$('settings-timezone').textContent=db.timezone;const displayName=db.user.user_metadata?.full_name||(isGuest?'Guest':email.split('@')[0])||'You';$('account-name').textContent=displayName;$('user-initial').textContent=displayName.slice(0,1).toUpperCase();await refresh();$('planner').hidden=false;initialized=true;lastDay=today();status('');if(typeof window!=='undefined'&&typeof CustomEvent==='function')window.dispatchEvent(new CustomEvent('planner-ready',{detail:{user:db.user}}));}
  catch(e){$('startup-message').textContent=e.message;$('startup-error').hidden=false;$('planner').hidden=true;status('Could not open the planner.',true);}
  finally{setBusy(false);}
}
$('retry-button').onclick=start;
let lastDay=null;
setInterval(()=>{if(!initialized||ui.busy||dialogBusy||$('editor-dialog').open||$('detail-dialog').open||$('confirm-dialog').open||document.hidden)return;const d=today();if(lastDay&&d!==lastDay)navigate(()=>{ui.date=d;ui.selected=d;});lastDay=d;},60000);
// Motion preference is device-local only. Account and planner data remain in Supabase.
try{$('reduce-motion').checked=localStorage.getItem('gp-reduce-motion')==='true';}catch{}
function applyMotionPreference(){document.documentElement.classList.toggle('reduce-motion',$('reduce-motion').checked);if(typeof PlannerMotion!=='undefined')PlannerMotion.sync();}
applyMotionPreference();$('reduce-motion').onchange=()=>{try{localStorage.setItem('gp-reduce-motion',String($('reduce-motion').checked));}catch{}applyMotionPreference();};
const mobileSettings=button('',()=>setPage('settings'));mobileSettings.dataset.page='settings';mobileSettings.className='mobile-settings';mobileSettings.append(icon('settings'),document.createTextNode('Settings'));document.querySelector('.main-nav').append(mobileSettings);
hydrateIcons();
document.addEventListener('click',event=>{document.querySelectorAll('.action-menu[open]').forEach(menu=>{if(!menu.contains(event.target))menu.open=false;});});
document.addEventListener('keydown',event=>{if(event.key==='Escape')document.querySelectorAll('.action-menu[open]').forEach(menu=>menu.open=false);});
start();
