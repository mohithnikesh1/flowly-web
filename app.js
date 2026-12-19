/* Flowly (planner app). Phase 1. No AI, secrets, build tools or additional paid services. */
'use strict';
const C = PlannerCore;
const LOGIN_PAGE = document.body.dataset.preview === 'true' ? 'preview-login.html' : 'index.html';
// The installed Tauri client has only account and planner screens.
if (typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)) {
  const brand = document.querySelector('a.brand');
  brand.removeAttribute('href');
  brand.removeAttribute('title');
  brand.removeAttribute('aria-label');
  document.querySelector('[data-pane="account"] a[href="index.html?home=1"]')?.closest('.settings-row')?.remove();
}
const client = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const db = new PlannerData(client);
const $ = id => document.getElementById(id);
const ui = { page: 'today', detailGoal: null, view: 'today', dayLayout: 'agenda', date: null, selected: null, filter: 'active', busy: false, opened: new Set(), history: {}, overdue: 15 };
try{if(localStorage.getItem('gp-day-layout')==='timeline')ui.dayLayout='timeline';}catch{}
let dialogSave = null, dialogBusy = false, initialized = false;
const names = { pursuit: 'Pursuit', avoidance: 'Avoidance', active: 'Active', paused: 'Paused', completed: 'Completed', abandoned: 'Archived', pending: 'Pending', skipped: 'Skipped', missed: 'Missed', clean: 'Clean day', difficult_day: 'Hard day', relapse: 'Slipped', unlogged: 'Not logged', archived: 'Archived' };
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
  check:'<path d="m5 12 4 4L19 6"/>', user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', contrast:'<circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor"/>', mic:'<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
function icon(name){const wrap=el('span','icon-wrap');wrap.setAttribute('aria-hidden','true');wrap.innerHTML='<svg class="icon" viewBox="0 0 24 24">'+(iconPaths[name]||iconPaths.target)+'</svg>';return wrap;}
function hydrateIcons(){document.querySelectorAll('[data-icon]').forEach(e=>e.replaceChildren(icon(e.dataset.icon)));}
let toastTimer, celebrationTimer, progressValues=new Map(), nextProgressValues=new Map();
function reducedMotion(){return $('reduce-motion').checked || (typeof matchMedia==='function' && matchMedia('(prefers-reduced-motion: reduce)').matches);}
function motion(element,frames,options={}){if(!element?.animate||reducedMotion())return Promise.resolve();if(typeof PlannerMotion!=='undefined')return PlannerMotion.animate(element,frames,{duration:300,easing:'cubic-bezier(.22,1,.36,1)',...options});return element.animate(frames,{duration:220,easing:'cubic-bezier(.22,1,.36,1)',...options}).finished.catch(()=>{});}
function enter(element){if(typeof PlannerMotion!=='undefined')return PlannerMotion.spring(element,{y:12,scale:1},420);return motion(element,[{opacity:.25,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}]);}
function status(message = '', error = false, action = null, quiet = false) {
  clearTimeout(toastTimer);const box=$('page-status');box.textContent=message;box.className=error?'error':quiet?'muted is-quiet':'muted';
  if(message&&(action||error)){const b=button(action?action.label:'Dismiss',()=>{clearTimeout(toastTimer);box.textContent='';return action?action.run():undefined;},'plain status-action');box.append(b);}
  if(message&&!quiet)motion(box,[{opacity:0},{opacity:1}],{duration:150});
  const hide=()=>{toastTimer=setTimeout(()=>{if(!box.matches?.(':hover')&&!box.contains(document.activeElement))box.textContent='';else hide();},action?6000:4500);};
  if(message&&!error&&!/…$/.test(message))hide();
}
function actionMenu(label,items){
  const menu=el('details','action-menu'), summary=el('summary','','⋯'), list=el('div','menu-items');
  summary.setAttribute('aria-label',label);summary.title=label;
  items.forEach(item=>{const b=button(item.label,()=>{menu.open=false;return item.run();},item.danger?'danger-text':'');list.append(b);});
  menu.append(summary,list);return menu;
}
function emptyState(title,copy,...buttons){const box=el('div','empty-state');box.append(el('p','empty-title',title));if(copy)box.append(el('p','muted',copy));const acts=buttons.filter(Boolean);if(acts.length)box.append(actions(...acts));return box;}
function askOrionButton(){return typeof window!=='undefined'&&window.AiAssistant?.open?button('Ask Orion',()=>window.AiAssistant.open(),'plain'):null;}
// Goal identity colours: one of eight muted dot colours, stable per goal.
function goalColor(goalId){let h=0;for(const ch of String(goalId))h=(h*31+ch.charCodeAt(0))>>>0;return 'goal-c'+(h%8);}
function segmented(container,attr,current,onPick){
  if(!container||!container.querySelectorAll)return;
  const items=container.querySelectorAll('['+attr+']');
  items.forEach(b=>{const on=b.getAttribute(attr)===current;b.setAttribute(b.getAttribute('role')==='radio'?'aria-checked':'aria-pressed',String(on));if(b.getAttribute('role')==='radio')b.tabIndex=on?0:-1;b.onclick=()=>onPick(b.getAttribute(attr));});
  container.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;const list=Array.from(items),i=list.indexOf(document.activeElement);if(i<0)return;e.preventDefault();const next=list[(i+(e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1)+list.length)%list.length];next.focus();next.click();};
}
// Settings sections. Voice and history exist only when their scripts loaded (not in the preview).
function wideSettings(){return typeof matchMedia==='function'&&matchMedia('(min-width: 1024px)').matches;}
function settingsAvailable(key){if(key==='voice')return Boolean(document.querySelector('#settings-view .orion-voice-settings'));if(key==='history')return Boolean(document.querySelector('#settings-view .ai-history-card'));return true;}
function renderSettings(){
  const view=$('settings-view');if(!view||!view.querySelectorAll)return;
  if(ui.settingsSection&&!settingsAvailable(ui.settingsSection))ui.settingsSection=null;
  if(!ui.settingsSection&&wideSettings())ui.settingsSection='account';
  if(ui.settingsSection)view.setAttribute('data-section',ui.settingsSection);else view.removeAttribute('data-section');
  const titles={account:'Account',appearance:'Appearance',calendar:'Calendar',voice:'Voice Assistant',history:'Recent Assistant Changes'};
  view.querySelectorAll('[data-settings]').forEach(b=>{const key=b.dataset.settings;b.hidden=!settingsAvailable(key);
    if(key===ui.settingsSection)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    b.onclick=()=>{ui.settingsSection=key;renderSettings();if(!wideSettings()){const pane=key==='voice'?view.querySelector('.orion-voice-settings'):key==='history'?view.querySelector('.ai-history-card'):view.querySelector('[data-pane="'+key+'"]');const head=pane?.querySelector('h2');if(head){head.tabIndex=-1;head.focus();}}};});
  const back=$('settings-back');if(back)back.setAttribute('aria-label','Back to Settings'+(ui.settingsSection?' from '+titles[ui.settingsSection]:''));
  const set=(id,text)=>{const e=$(id);if(e)e.textContent=text;};
  set('settings-account-summary',$('settings-email')?.textContent||'');
  const theme=typeof window!=='undefined'&&window.PlannerTheme?window.PlannerTheme.get():'system';set('settings-appearance-summary',theme.charAt(0).toUpperCase()+theme.slice(1));
  set('settings-calendar-summary',db.timezone||'');
  set('settings-voice-summary',document.getElementById('orion-voice')?'On':'Off');
}
function visiblePage(){return $(ui.page==='today'||ui.page==='calendar'?'planning-view':ui.page+'-view');}
function renderPage(){
  $('planning-view').hidden=!['today','calendar'].includes(ui.page);
  ['goals','progress','settings','history','overdue'].forEach(page=>$(page+'-view').hidden=ui.page!==page);
  const navPage=ui.page==='history'?'settings':ui.page==='overdue'?'today':ui.page;
  document.querySelectorAll('[data-page]').forEach(b=>{if(b.dataset.page===navPage)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  const name=ui.page==='history'?'Assistant Changes':ui.page==='overdue'?'Overdue':ui.page.charAt(0).toUpperCase()+ui.page.slice(1);$('page-name').textContent=name;document.title=name+' · Flowly';if(typeof PlannerMotion!=='undefined')PlannerMotion.highlights();
}
const PAGE_HASH={history:'#assistant-changes',overdue:'#overdue'};
function setPage(page,{fromHash=false}={}){
  if(!initialized)return;
  if(ui.busy){pendingRoute=true;return;}
  if(page!==ui.page&&rankUpTimer!==null)hideRankUp();
  // Pages with their own address (Assistant Changes, Overdue): Back, Forward and refresh work.
  if(!fromHash&&typeof location!=='undefined'&&typeof history!=='undefined'&&history.pushState){const want=PAGE_HASH[page]||'';if((location.hash||'')!==want){if(want)history.pushState({flowly:page},'',want);else history.replaceState(null,'',location.pathname+location.search);}}
  if(page==='settings'&&!wideSettings())ui.settingsSection=null;
  ui.page=page;
  if(page==='today'){ui.view='today';ui.date=today();ui.selected=ui.date;}
  if(PAGE_HASH[page]&&typeof setTimeout==='function')setTimeout(()=>{const h=$(page==='history'?'history-heading':'overdue-page-heading');if(h&&h.focus){h.tabIndex=-1;h.focus();}},0);
  if(page==='calendar'&&ui.view==='today')ui.view='week';
  render();enter(visiblePage());
}
function today() { return C.today(db.timezone); }
function horizon() { const standard = C.addDays(today(), 60); const visible = C.monthGrid(ui.date || today()).at(-1); return visible > standard ? visible : standard; }
function timeLabel(time) { if (!time) return 'All day'; const [h, m] = time.split(':'); return `${Number(h) % 12 || 12}:${m} ${Number(h) >= 12 ? 'PM' : 'AM'}`; }
// For the narrow calendar cells: 10a, 2:30p.
function shortTime(time){const [h,m]=time.split(':');return `${Number(h)%12||12}${m==='00'?'':':'+m}${Number(h)>=12?'p':'a'}`;}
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
let pendingRoute=false;
function setBusy(value, quiet = false) {
  ui.busy = value;
  if(!value&&pendingRoute&&typeof setTimeout==='function'){pendingRoute=false;setTimeout(()=>routeFromHash(),0);}
  $('planner').inert = value;
  $('refresh-button').disabled = value;
  $('logout-button').disabled = value;
  $('planner').setAttribute('aria-busy', String(value));
  $('quick-task').disabled=value||!initialized; $('detail-content').inert=value; $('saving-indicator').hidden=!value||quiet;
}
async function refresh() { await db.refresh(horizon()); const layout=typeof PlannerMotion!=='undefined'?PlannerMotion.capture():null;render();if(layout)PlannerMotion.reflow(layout); }
// options.quiet: no "Saving…" or success toast (the success text is still announced to screen readers); errors always show.
// options.afterRender: called right after the refreshed page is drawn, before it is painted. It starts visual effects and
// returns false when it showed nothing (then the success toast appears as usual). It can never fail a saved change.
async function change(action, message = 'Saved.', afterSave = null, options = null) {
  if (ui.busy) return;
  const quiet=Boolean(options&&options.quiet);
  // The person's own change (not one Orion is already animating): a dot will travel from where they pressed to where the task went.
  let ownFx=null;if(!(options&&options.afterRender)&&typeof PlannerFx!=='undefined'&&PlannerFx.watch){try{ownFx=PlannerFx.watch();}catch{ownFx=null;}}
  const focusedOccurrence=document.activeElement?.closest?.('[data-occurrence]')?.dataset.occurrence;
  setBusy(true,quiet); if(!quiet)status('Saving…');
  let saved = false;
  try { await action(); saved = true; if(afterSave)await afterSave(); await refresh(); let shown=true; if(options&&options.afterRender){try{shown=options.afterRender()!==false;}catch{shown=false;}} if(ownFx){try{ownFx.play();}catch{}} status(message,false,null,quiet&&shown); return true; }
  catch (e) {
    if(saved)status('Saved. The page couldn’t refresh. Reload to see the latest.',true,{label:'Reload',run:()=>location.reload()});
    else if(e.code==='STALE_OCCURRENCE'){
      // Retrying the old action would still be based on the same stale row.
      try { await refresh(); status(e.message,true); }
      catch { status(e.message+' Reload to see the latest.',true,{label:'Reload',run:()=>location.reload()}); }
    }else status(e.message,true,{label:'Try Again',run:()=>change(action,message,afterSave,options)});
  }
  finally { setBusy(false);if(focusedOccurrence){const row=Array.from(document.querySelectorAll('[data-occurrence]')).find(r=>r.dataset.occurrence===focusedOccurrence);row?.querySelector('.check-button')?.focus();}else if($('detail-dialog').open)$('close-detail').focus(); }
}
async function navigate(action) {
  if (ui.busy) return;
  action(); setBusy(true); status('Updating your planner…');
  try { await refresh(); status(''); } catch(e) { status(e.message, true); return false; } finally { setBusy(false); }
  enter(visiblePage());
  return true;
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
// One task on one day was moved or skipped: offer the way back, to exactly what it was.
const lostFocus=()=>!document.activeElement||document.activeElement===document.body;
async function withUndo(occ,fields,message){
  const before={};for(const key of Object.keys(fields))before[key]=occ[key]??null;
  const expected={...occ};
  let saved;
  const ok=await change(async()=>{saved={...await db.update('task_occurrences',occ.id,fields,expected)};},message);
  if(ok){
    status(message,false,{label:'Undo',run:async()=>{
      const back=await change(()=>db.update('task_occurrences',occ.id,before,saved),'Put back.');
      if(back&&lostFocus())Array.from(document.querySelectorAll('[data-occurrence]')).find(r=>r.dataset.occurrence===occ.id)?.querySelector('.check-button')?.focus();
    }});
    // The row went away with the keyboard focus on it: the next useful thing is the way back.
    if(lostFocus())$('page-status').querySelector('button')?.focus();
  }
  return ok;
}
function occurrenceRow(occ) {
  const task=taskById(occ.task_id),goal=goalById(task.goal_id),milestone=db.data.milestones.find(m=>m.id===task.milestone_id);
  const row=el('article',`agenda-row state-${occ.status}`),body=el('div','row-copy');row.dataset.occurrence=occ.id;row.dataset.motionKey='occurrence:'+occ.id;
  const meta=el('p','muted row-meta');if(occ.status==='missed')meta.append(el('span','flag-warn','Missed · '));if(occ.status==='skipped')meta.append(el('span','','Skipped · '));meta.append(document.createTextNode(`${goal.title}${milestone?' · '+milestone.title:''}`));
  body.append(el('h3','',task.title),meta);
  if(occ.note)body.append(el('p','muted',occ.note));
  let saved;
  const update=state=>change(async()=>{
    const fields={status:state,completed_at:state==='completed'?new Date().toISOString():null};
    saved={...await db.update('task_occurrences',occ.id,fields,occ)};
  },`Task ${state==='pending'?'reset':state}.`,async()=>{
    if(state==='completed'){ui.opened.add('completed');check.classList.add('check-success');check.replaceChildren(icon('check'));await motion(check,[{transform:'scale(.8)'},{transform:'scale(1.18)'},{transform:'scale(1)'}],{duration:240});}
    // Keep the saved row visible until refresh can move it to its new position.
  });
  const complete=occ.status==='completed',check=button('',async()=>{
    const target=complete?'pending':'completed';
    const ok=await update(target);
    if(ok&&target==='completed')status(`Completed: ${task.title}`+(typeof PlannerRank!=='undefined'?` · +${PlannerRank.POINTS.task} points`:''),false,{
      label:'Undo',run:()=>change(()=>db.update('task_occurrences',occ.id,{status:'pending',completed_at:null},saved),'Task reset.')
    });
  },'check-button'+(complete?' checked':''));
  check.setAttribute('aria-label',(complete?'Mark incomplete: ':'Complete: ')+task.title);check.setAttribute('aria-pressed',String(complete));if(complete)check.append(icon('check'));
  const items=[];
  const moveTo=d=>{if(C.pausedOn(d,periodRows(goal.id),db.timezone)){status('That day falls inside a paused period for this goal. Pick another date.',true);return;}return withUndo(occ,{scheduled_date:d,status:'pending',completed_at:null},`Moved “${task.title}” to ${C.dateLabel(d,{weekday:'long'})}.`);};
  if(['pending','missed'].includes(occ.status)){
    if(occ.scheduled_date!==today())items.push({label:'Move to Today',run:()=>moveTo(today())});
    if(occ.scheduled_date!==C.addDays(today(),1))items.push({label:'Move to Tomorrow',run:()=>moveTo(C.addDays(today(),1))});
    items.push({label:'Move to Next Week',run:()=>moveTo(C.addDays(occ.scheduled_date>today()?occ.scheduled_date:today(),7))},{label:'Pick a Date…',run:()=>rescheduleDialog(occ,task)});
    if(task.recurrence_type!=='once')items.push({label:'Change Repeating Schedule…',run:()=>taskDialog(goal,task)});
    items.push({label:'Skip',run:()=>withUndo(occ,{status:'skipped',completed_at:null},`Skipped “${task.title}”.`)});
  }
  else items.push({label:'Undo '+(complete?'Completion':'Skip'),run:()=>update('pending')});
  items.push({label:'View Goal',run:()=>openGoal(goal)});
  const controls=actions();if(occ.scheduled_time)controls.append(el('span','row-time',timeLabel(occ.scheduled_time)));
  controls.append(actionMenu('Actions for '+task.title,items));row.append(check,body,controls);return row;
}
function render() {
  $('timezone-label').textContent = db.timezone;
  $('view-tabs').querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === ui.view)));
  // A new render replaces the rows, so anything Orion was still animating toward them stops here.
  if(typeof PlannerFx!=='undefined')PlannerFx.cancel();
  tierInfo=currentTier();
  nextProgressValues=new Map();renderPage();renderSettings();renderSchedule();renderOverdue();renderGoals();renderFocus();renderTier();renderRank();renderProgress();renderGoalDetail();progressValues=nextProgressValues;
}
function checkinsDue(day){return db.data.goals.filter(g=>g.goal_type==='avoidance'&&g.status==='active'&&g.start_date<=day&&day<=today()&&!C.pausedOn(day,periodRows(g.id),db.timezone)&&!db.data.avoidance_checkins.some(c=>c.goal_id===g.id&&c.checkin_date===day)).length;}
function plural(n,word){return `${n} ${word}${n===1?'':'s'}`;}
// The facts line under the heading: real numbers, never slogans.
function scheduleSummary(date){
  if(ui.view==='today'){
    const occ=orderedOccurrences(date),done=occ.filter(o=>o.status==='completed').length,left=occ.filter(o=>['pending','missed'].includes(o.status)).length,due=checkinsDue(date);
    const parts=[];if(left)parts.push(`${left} left`);if(due)parts.push(`${plural(due,'check-in')} due`);if(done)parts.push(`${done} done`);
    return parts.length?parts.join(' · '):'Nothing scheduled';
  }
  const dates=ui.view==='week'?Array.from({length:7},(_,i)=>C.addDays(C.weekStart(date),i)):C.monthGrid(date).filter(d=>d.slice(0,7)===date.slice(0,7));
  const occ=dates.flatMap(d=>orderedOccurrences(d)),done=occ.filter(o=>o.status==='completed').length;
  return occ.length?`${plural(occ.length,'task')} this ${ui.view==='week'?'week':'month'} · ${done} done`:`Nothing scheduled this ${ui.view==='week'?'week':'month'}`;
}
function setDayLayout(layout){ui.dayLayout=layout==='timeline'?'timeline':'agenda';try{localStorage.setItem('gp-day-layout',ui.dayLayout);}catch{}renderSchedule();}
function listGroup(title,rows){const wrap=el('section','agenda-group');if(title)wrap.append(el('h2','group-title',title));const list=el('div','list-group');rows.forEach(r=>list.append(r));wrap.append(list);return wrap;}
const DAY_WORDS={met:'kept',showed:'showed up',missed:'missed'};
function renderSchedule() {
  const date = ui.date, selected = ui.selected || date, grid = $('calendar-grid'); grid.replaceChildren();
  const heading=$('schedule-heading');
  if(ui.view==='today'){
    // A large day number with the weekday and month beside it.
    const meta=el('span','date-meta');meta.append(el('span','date-weekday-name',C.dateLabel(date,{weekday:'long',month:undefined,day:undefined})),el('span','date-month',C.dateLabel(date,{month:'long',year:'numeric',day:undefined})));
    heading.replaceChildren(el('span','date-numeral',String(Number(date.slice(-2)))),meta);heading.className='is-numeral';
    heading.setAttribute('aria-label',C.dateLabel(date,{weekday:'long',month:'long',day:'numeric',year:'numeric'}));
  }else{
    heading.className='';
    heading.removeAttribute('aria-label');
    heading.textContent=ui.view==='month'?C.dateLabel(date,{month:'long',year:'numeric',day:undefined}):'Week of '+C.dateLabel(C.weekStart(date));
  }
  $('schedule-subtitle').textContent=scheduleSummary(date);
  // The button back to now is only useful when you are somewhere else.
  const now=today();$('jump-today').hidden=ui.view==='today'?date===now:ui.view==='week'?C.weekStart(date)===C.weekStart(now)&&selected===now:date.slice(0,7)===now.slice(0,7)&&selected===now;
  const layoutTabs=$('layout-tabs');if(layoutTabs){layoutTabs.hidden=ui.view!=='today';segmented(layoutTabs,'data-layout',ui.dayLayout,setDayLayout);}
  if(ui.view==='today'){const strip=el('div','week-strip');for(let i=0;i<7;i++){const d=C.addDays(C.weekStart(date),i),b=button('',()=>navigate(()=>{ui.date=d;ui.selected=d;}));const dayRows=orderedOccurrences(d),count=dayRows.length,allDone=count>0&&dayRows.every(o=>o.status==='completed');b.dataset.date=d;b.append(el('span','date-weekday',['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]),el('span','date-number',String(Number(d.slice(-2)))),el('span','date-dot'+(count?' has-tasks':'')+(allDone?' all-done':'')));b.setAttribute('aria-label',C.dateLabel(d,{weekday:'long',year:'numeric'})+(count?`, ${plural(count,'task')}`:''));b.setAttribute('aria-pressed',String(d===date));if(d===date)b.classList.add('is-selected');if(d===today())b.classList.add('is-today');const went=tierInfo?.days?.find(x=>x.date===d);if(went&&d<=today()&&DAY_WORDS[went.state]){b.dataset.went=went.state;b.setAttribute('aria-label',b.getAttribute('aria-label')+', '+DAY_WORDS[went.state]);}strip.append(b);}grid.append(strip);if(typeof PlannerMotion!=='undefined')PlannerMotion.highlights();}
  if (ui.view !== 'today') {
    const dates = ui.view === 'week' ? Array.from({length:7}, (_,i) => C.addDays(C.weekStart(date),i)) : C.monthGrid(date);
    const wrapper = el('div', 'calendar-scroll'), calendar = el('div', `calendar ${ui.view}`);
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach(d => calendar.append(el('div','weekday',d)));
    dates.forEach(d => {
      const cell = button('', () => { ui.selected = d; renderSchedule(); renderFocus(); enter($('day-agenda')); }); cell.className = 'calendar-day'; cell.dataset.date = d;
      if (d === today()) cell.classList.add('is-today');
      if (d === selected) cell.classList.add('is-selected');
      if (ui.view === 'month' && d.slice(0,7) !== date.slice(0,7)) cell.classList.add('outside');
      const rows = orderedOccurrences(d);
      cell.setAttribute('aria-label', C.dateLabel(d, { weekday:'long', year:'numeric' })+(rows.length?`, ${plural(rows.length,'task')}`:'')); cell.setAttribute('aria-pressed', String(d === selected));
      cell.append(el('span','day-number',String(Number(d.slice(-2)))));
      const events=el('span','day-events');
      rows.slice(0,3).forEach(o => {const ev=el('span', `calendar-event state-${o.status}`);ev.append(el('span','goal-dot '+goalColor(taskById(o.task_id).goal_id)),el('span','event-text',`${o.scheduled_time ? shortTime(o.scheduled_time) + ' ' : ''}${taskById(o.task_id).title}`));events.append(ev);});
      if (rows.length > 3) events.append(el('span','muted more-events',`+${rows.length-3} more`));
      cell.append(events);
      // Check-ins that were answered that day, as their coloured dots. Days still to come stay clean.
      const asked=d<=today()?db.data.goals.filter(g=>g.goal_type==='avoidance'&&g.status==='active'&&g.start_date<=d&&!C.pausedOn(d,periodRows(g.id),db.timezone)):[];
      if(asked.length){
        const box=el('span','checkin-dot'),words=[];
        asked.forEach(g=>{const c=db.data.avoidance_checkins.find(x=>x.goal_id===g.id&&x.checkin_date===d),state=c?c.status:d<today()?'missed':'open';box.append(el('span','dot '+state));words.push(`${g.title}: ${state==='open'?'not checked in yet':(names[state]||state).toLowerCase()}`);});
        box.title=words.join(', ');cell.setAttribute('aria-label',cell.getAttribute('aria-label')+', '+words.join(', '));cell.append(box);
      }
      calendar.append(cell);
    });
    wrapper.append(calendar); grid.append(wrapper);
  }
  const agenda = $('day-agenda'); agenda.replaceChildren();
  const day = ui.view === 'today' ? date : selected;
  if (ui.view !== 'today') agenda.append(el('h2','agenda-heading',C.dateLabel(day,{weekday:'long',year:'numeric'})));
  const occurrences = orderedOccurrences(day);
  const completed=occurrences.filter(o=>o.status==='completed'),skipped=occurrences.filter(o=>o.status==='skipped'),pending=occurrences.filter(o=>!['completed','skipped'].includes(o.status));
  const past=inactiveHistory(day),taskCount=occurrences.length+past.tasks.length;
  const doneCount=completed.length+past.tasks.filter(o=>o.status==='completed').length;
  $('day-summary').textContent=`${doneCount} of ${taskCount} complete`;
  $('day-summary').style.setProperty('--completed', (taskCount ? doneCount / taskCount : 0) + 'turn');
  const leftToday=orderedOccurrences(today()).filter(o=>['pending','missed'].includes(o.status)).length;$('today-count').textContent=leftToday?String(leftToday):'';
  if(!taskCount&&!past.checkins.length)agenda.append(emptyState(`Nothing scheduled for ${C.dateLabel(day,{weekday:'long',month:undefined,day:undefined})}.`,'',button('New Task',newTask,'plain'),askOrionButton()));
  if(ui.view==='today'&&pending.length){
    const allDay=pending.filter(o=>!o.scheduled_time);if(allDay.length)agenda.append(listGroup('Anytime',allDay.map(occurrenceRow)));
    const timed=pending.filter(o=>o.scheduled_time);
    if(timed.length&&ui.dayLayout!=='timeline')agenda.append(listGroup('Scheduled',timed.map(occurrenceRow)));
    if(timed.length&&ui.dayLayout==='timeline'){const timeline=el('div','timeline');const hours=timed.map(o=>Number(o.scheduled_time.slice(0,2))),first=Math.min(8,...hours),last=Math.max(20,...hours);let currentHour=-1;if(day===today())currentHour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:db.timezone,hour:'2-digit',hourCycle:'h23'}).format(new Date()));
      for(let hour=first;hour<=last;hour++){const line=el('div','timeline-hour'+(hour===currentHour?' current-hour':'')),label=el('span','hour-label',`${String(hour).padStart(2,'0')}:00`),events=el('div','hour-events');timed.filter(o=>Number(o.scheduled_time.slice(0,2))===hour).forEach(o=>events.append(occurrenceRow(o)));line.append(label,events);timeline.append(line);}agenda.append(el('h2','group-title','Scheduled'),timeline);
    }
  }else if(pending.length)agenda.append(listGroup('',pending.map(occurrenceRow)));
  if(completed.length||skipped.length){const done=el('details','completed-section');done.open=ui.opened.has('completed');done.append(el('summary','',`Completed (${completed.length})${skipped.length?' · Skipped ('+skipped.length+')':''}`));const list=el('div','list-group');[...completed,...skipped].forEach(o=>list.append(occurrenceRow(o)));done.append(list);done.addEventListener('toggle',()=>{if(done.isConnected)done.open?ui.opened.add('completed'):ui.opened.delete('completed');});agenda.append(done);}
  // Past work stays visible when opening a flower, without reactivating a goal
  // or offering stale checkboxes, drag handles or rescheduling actions.
  const historyRows=[...past.tasks,...past.checkins].map(record=>{
    const task=record.task_id && taskById(record.task_id),goal=goalById(task?task.goal_id:record.goal_id);
    const row=el('article','item-row'),body=el('div','row-copy');
    body.append(el('h3','',task?task.title:goal.title),el('p','muted',names[record.status]+(task?' · '+goal.title:'')));
    row.append(body,button('View Goal',()=>openGoal(goal),'plain'));
    return row;
  });
  if(historyRows.length)agenda.append(listGroup('History',historyRows));
  // Goal and milestone target dates are useful calendar context, not task completions.
  db.data.goals.filter(g => g.status === 'active').forEach(g => {
    if (g.target_date === day) agenda.append(el('p','deadline',`Goal target: ${g.title}`));
    goalMilestones(g.id).filter(m => m.target_date === day).forEach(m => agenda.append(el('p','deadline',`Milestone target: ${m.title} · ${g.title}`)));
  });
  const avoids = db.data.goals.filter(g => g.goal_type === 'avoidance' && g.status === 'active' && g.start_date <= day && !C.pausedOn(day,periodRows(g.id),db.timezone));
  if (ui.view==='today')return;
  if (avoids.length) agenda.append(el('h2','agenda-heading','Check-ins'));
  const checkRows=[];
  avoids.forEach(g => {
    const row = el('article','agenda-row'), body = el('div','row-copy'), record = db.data.avoidance_checkins.find(c => c.goal_id === g.id && c.checkin_date === day);
    body.append(el('h3','',g.title), el('p','muted',record ? names[record.status] : day > today() ? 'Check in on this date.' : day < today() ? 'Missed check-in' : 'How did today go?'));
    row.append(body);
    if (day <= today()) {
      if (record) row.append(button('Edit Check-In', () => checkinDialog(g,day),'plain'));
      else row.append(actions(...['clean','difficult_day','relapse'].map(s => button(names[s], () => checkinDialog(g,day,s)))));
    }
    checkRows.push(row);
  });
  if(checkRows.length)agenda.append(listGroup('',checkRows));
}
// Overdue: only the last OVERDUE_DAYS days ask for attention. Older missed tasks stay in history and Progress.
const OVERDUE_DAYS=7;
function isOpenPast(o){return o.scheduled_date<today()&&['missed','pending'].includes(o.status)&&taskVisible(o);}
function overdueRows(){const from=C.addDays(today(),-OVERDUE_DAYS);return db.data.task_occurrences.filter(o=>isOpenPast(o)&&o.scheduled_date>=from).sort((a,b)=>b.scheduled_date.localeCompare(a.scheduled_date)||(b.scheduled_time||'').localeCompare(a.scheduled_time||''));}
const OLDER_LIMIT=50;
function olderOverdueRows(){const from=C.addDays(today(),-OVERDUE_DAYS);return db.data.task_occurrences.filter(o=>isOpenPast(o)&&o.scheduled_date<from).sort((a,b)=>b.scheduled_date.localeCompare(a.scheduled_date)).slice(0,OLDER_LIMIT);}
function olderOverdueCount(){const from=C.addDays(today(),-OVERDUE_DAYS);return db.data.task_occurrences.filter(o=>isOpenPast(o)&&o.scheduled_date<from).length;}
function renderOverdue() {
  const rows=overdueRows(),older=olderOverdueCount();
  // Today: one calm summary row.
  $('overdue-panel').hidden=!rows.length;
  $('overdue-heading').textContent=`Overdue · ${rows.length}`;
  $('overdue-detail').textContent=rows.length?`From the last ${OVERDUE_DAYS} days, oldest ${C.dateLabel(rows[rows.length-1].scheduled_date,{weekday:'short'})}.`:'';
  // The Overdue page: the full list with one-at-a-time and all-at-once fixes.
  $('overdue-intro').textContent=rows.length?`${plural(rows.length,'task')} from the last ${OVERDUE_DAYS} days ${rows.length===1?'wasn’t':'weren’t'} done. Reschedule, move or skip them, one at a time or all at once.`:older?`Nothing from the last ${OVERDUE_DAYS} days. ${plural(older,'older task')} ${older===1?'is':'are'} still open.`:'Nothing overdue. Frame this.';
  const olderRows=ui.overdueOlder&&older?olderOverdueRows():[];
  $('overdue-list').replaceChildren();$('overdue-list').hidden=!rows.length&&!olderRows.length;
  [...rows.slice(0,ui.overdue),...olderRows].forEach(o=>{const row=occurrenceRow(o);const flag=row.querySelector('.flag-warn');if(flag&&flag.remove)flag.remove();row.querySelector('.row-copy').append(el('p','due',`Due ${C.dateLabel(o.scheduled_date,{weekday:'short'})}`));const t=taskById(o.task_id);const acts=row.querySelector('.actions');if(acts)acts.replaceChildren(button('Reschedule',()=>rescheduleDialog(o,t),'plain row-action'),...Array.from(acts.children));$('overdue-list').append(row);});
  $('more-overdue').hidden=rows.length<=ui.overdue;
  const olderNote=$('overdue-older');olderNote.textContent=older?(ui.overdueOlder?`Showing ${plural(Math.min(older,OLDER_LIMIT),'older task')}${older>OLDER_LIMIT?' of '+older:''} (more than ${OVERDUE_DAYS} days ago). `:`${plural(older,'older task')} (more than ${OVERDUE_DAYS} days ago) ${older===1?'is':'are'} not listed. `):'';
  if(older)olderNote.append(button(ui.overdueOlder?'Hide Older Tasks':'Review Older Tasks',()=>{ui.overdueOlder=!ui.overdueOlder;renderOverdue();},'plain'));
  ['overdue-reschedule','overdue-reschedule-all','overdue-today-all','overdue-skip-all'].forEach(id=>{const b=$(id);if(b)b.disabled=!rows.length;});
}
// Reschedule All: oldest first, at most 3 per day from today, counting only the moved tasks; paused days are skipped.
function spreadPlan(rows){
  const load=new Map(),plan=[];let last=today();
  [...rows].sort((a,b)=>a.scheduled_date.localeCompare(b.scheduled_date)||(a.scheduled_time||'').localeCompare(b.scheduled_time||'')).forEach(o=>{
    const gid=taskById(o.task_id).goal_id;
    for(let i=0;i<=60;i++){const d=C.addDays(today(),i);if(C.pausedOn(d,periodRows(gid),db.timezone))continue;if((load.get(d)||0)<3){load.set(d,(load.get(d)||0)+1);plan.push({o,changes:{scheduled_date:d,status:'pending',completed_at:null}});if(d>last)last=d;break;}}
  });
  plan.days=C.daysBetween(today(),last)+1;return plan;
}
// Writes one occurrence only if it still looks the way it did when the plan was made (so a change made meanwhile, for example
// on another device, is never overwritten). Returns 'ok', 'conflict' (it changed; skipped) or throws on a real error.
async function guardedUpdate(id,expect,changes){
  try{await db.update('task_occurrences',id,changes,expect);return 'ok';}
  catch(e){if(e.code==='STALE_OCCURRENCE')return 'conflict';throw e;}
}
async function bulkOverdue(kind){
  if(ui.busy||!initialized)return;
  // Start from fresh data, so pauses and changes made elsewhere are taken into account.
  setBusy(true);status('Checking your overdue tasks…');
  try{await refresh();}catch(e){setBusy(false);status(e.message,true);return;}
  setBusy(false);status('');
  const rows=overdueRows();if(!rows.length)return;
  let plan;
  if(kind==='skip'){
    if(!await confirmChoice(`Skip ${plural(rows.length,'overdue task')}?`,'They’re marked as skipped and leave the Overdue list. Your future schedule doesn’t change, and you can undo this right after.','Skip All'))return;
    plan=rows.map(o=>({o,changes:{status:'skipped',completed_at:null}}));
  }else if(kind==='today'){const d=today();plan=rows.filter(o=>!C.pausedOn(d,periodRows(taskById(o.task_id).goal_id),db.timezone)).map(o=>({o,changes:{scheduled_date:d,status:'pending',completed_at:null}}));}
  else plan=spreadPlan(rows);
  if(!plan.length){status('Those tasks can’t be moved right now because their goals are paused.',true);return;}
  const left=rows.length-plan.length;
  // Apply one by one; remember exactly what was changed so Undo can put back just those.
  const applied=[];let conflicts=0,failure=null;
  setBusy(true);status('Saving…');
  try{
    for(const p of plan){
      const before={scheduled_date:p.o.scheduled_date,status:p.o.status,completed_at:p.o.completed_at??null};
      const r=await guardedUpdate(p.o.id,before,p.changes);
      if(r==='ok')applied.push({id:p.o.id,before,after:p.changes});
      else conflicts++;
    }
  }catch(e){failure=e;}
  try{await refresh();}catch(e){failure=failure||e;}
  setBusy(false);
  const verb=kind==='skip'?'Skipped':kind==='today'?'Moved':'Rescheduled';
  const where=kind==='today'?' to today':kind==='spread'&&plan.days>1?` over the next ${plan.days} days`:kind==='spread'?' to today':'';
  const notes=[];
  if(conflicts)notes.push(`${plural(conflicts,'task')} changed elsewhere and ${conflicts===1?'was':'were'} left as ${conflicts===1?'it was':'they were'}`);
  if(left)notes.push(kind==='spread'?`${left} couldn’t be placed in the next 60 days`:`${left} on paused goals ${left===1?'was':'were'} left`);
  const undo=applied.length?{label:'Undo',run:()=>undoBulk(applied)}:null;
  if(failure){status(`${verb} ${applied.length} of ${plan.length} before an error: ${failure.message}${applied.length?' Undo puts those back.':''}`,true,undo);return;}
  status(`${verb} ${plural(applied.length,'task')}${where}.${notes.length?' '+notes.join('; ')+'.':''}`,false,undo);
}
// Undo restores only rows still in the state this operation left them in.
async function undoBulk(applied){
  if(ui.busy)return;
  let restored=0,changed=0,failure=null;
  setBusy(true);status('Undoing…');
  try{for(const a of applied){const r=await guardedUpdate(a.id,{status:a.after.status,scheduled_date:a.after.scheduled_date||a.before.scheduled_date},a.before);if(r==='ok')restored++;else changed++;}}catch(e){failure=e;}
  try{await refresh();}catch(e){failure=failure||e;}
  setBusy(false);
  if(failure){status(`Undid ${restored} of ${applied.length} before an error: ${failure.message}`,true);return;}
  status(`Undone: ${plural(restored,'task')} put back.${changed?` ${plural(changed,'task')} had changed since and ${changed===1?'was':'were'} left as ${changed===1?'it is':'they are'}.`:''}`);
}
function goalSubtitle(g){
  if(g.goal_type==='avoidance'){const s=C.scoreDays(checkinDays(g));return `Consistency ${s.score}/100`+(g.status!=='active'?' · '+names[g.status]:'');}
  const ms=goalMilestones(g.id),next=ms.find(m=>m.status!=='completed'),parts=[];
  if(g.status!=='active')parts.push(names[g.status]);
  parts.push(next?`Next: ${next.title}`:ms.length?'All milestones done':'No milestones yet');
  if(g.target_date)parts.push('Target '+C.dateLabel(g.target_date));
  return parts.join(' · ');
}
function renderGoals(){
  const list=$('goals-list');list.replaceChildren();const goals=db.data.goals.filter(g=>ui.filter==='all'||g.status===ui.filter).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  $('goal-count').textContent=goals.length+' goal'+(goals.length===1?'':'s');
  segmented($('goal-filter-tabs'),'data-filter',ui.filter,value=>{const select=$('goal-filter');select.value=value;if(select.onchange)select.onchange({target:select});});
  if(!goals.length){list.append(emptyState(ui.filter==='active'?'No goals yet.':'No goals here.',ui.filter==='active'?'Start with the one you keep putting off.':'',button('New Goal',()=>goalDialog(),'plain'),askOrionButton()));return;}
  // The whole card opens its goal. No extra focus stop for the progress or streak.
  const group=el('div','list-group goal-list');
  goals.forEach(g=>{
    const row=button('',()=>openGoal(g),'goal-row');row.dataset.motionKey='goal:'+g.id;row.dataset.goal=g.id;
    row.dataset.kind=g.goal_type;
    const copy=el('span','goal-row-copy');const title=el('span','goal-row-title');title.append(el('span','goal-dot '+goalColor(g.id)),document.createTextNode(g.title));
    copy.append(title,el('span','goal-row-sub',goalSubtitle(g)));
    const trail=el('span','goal-row-trail');
    if(g.goal_type==='avoidance'){const s=C.scoreDays(checkinDays(g));trail.append(checkinStrip(g),el('span','goal-row-figure',`${s.current}-day streak`));}
    else{
      const p=C.progress(goalMilestones(g.id)),path=p.total?goalPath(g):null;
      if(path){path.setAttribute('aria-hidden','true');trail.append(path);}
      if(p.total){trail.append(el('span','goal-row-figure',`${p.completed} of ${p.total}`));if(!path)trail.append(progressBar(p.percent,'Milestone completion',g.id));}
    }
    row.append(copy,trail);group.append(row);
  });
  list.append(group);
}
// A goal drawn as its milestones, in order. The marker stands at the first one that is still open.
function goalPath(g,compact=false){
  if(typeof PlannerPictures==='undefined')return null;
  const list=goalMilestones(g.id);if(!list.length)return null;
  const at=list.findIndex(m=>m.status!=='completed');
  return PlannerPictures.path({compact,color:`var(--g${goalColor(g.id).slice(-1)})`,label:`Milestones for ${g.title}`,stops:list.map((m,i)=>({title:m.title,state:m.status==='completed'?'done':i===at?'current':'next',date:m.target_date?C.dateLabel(m.target_date):''}))});
}
function buildGoalCard(g){
    const card = el('article','goal-card'), head = el('div','section-header'), copy = el('div');card.dataset.goal=g.id;
    const gt=el('h3','goal-title');gt.append(el('span','goal-dot '+goalColor(g.id)),document.createTextNode(' '+g.title));copy.append(gt, el('p','muted',`${names[g.goal_type]} · ${names[g.status]}${g.target_date ? ' · Target '+C.dateLabel(g.target_date,{year:'numeric'}) : ''}`));
    head.append(copy, button('Edit', () => goalDialog(g))); card.append(head);
    if (g.description) card.append(el('p','description',g.description));
    if (g.goal_type === 'pursuit') {
      const p = C.progress(goalMilestones(g.id));
      card.append(el('p','progress-label',p.total ? `${p.completed} of ${p.total} milestones completed · ${p.percent}%` : 'No milestones yet.'));
      if (p.total) card.append(goalPath(g)||progressBar(p.percent,'Milestone completion',g.id));
    } else renderAvoidance(card,g);
    const goalTasks = db.data.tasks.filter(t => t.goal_id === g.id), taskIds = new Set(goalTasks.map(t => t.id));
    const due = db.data.task_occurrences.filter(o => taskIds.has(o.task_id) && o.scheduled_date >= C.weekStart(today()) && o.scheduled_date < today() && !C.pausedOn(o.scheduled_date,periodRows(g.id),db.timezone));
    card.append(el('p','muted',`${due.filter(o=>o.status==='completed').length} of ${due.length} tasks completed on elapsed days this week.`));
    const controls=actions(button('Add Task',()=>taskDialog(g)),button('Add Milestone',()=>milestoneDialog(g)));controls.classList.add('goal-detail-actions');
    const options=g.status==='active'?[{label:'Pause Goal',run:()=>transitionGoal(g,'paused')},{label:'Finish Goal',run:()=>transitionGoal(g,'completed')},{label:'Archive Goal',run:()=>transitionGoal(g,'abandoned')}]:[{label:g.status==='paused'?'Resume Goal':'Reactivate Goal',run:()=>transitionGoal(g,'active')}];
    options.push({label:'Delete Goal',run:()=>deleteGoal(g),danger:true});controls.append(actionMenu('More goal actions',options));card.append(controls);
    sectionDetails(card,`Milestones (${goalMilestones(g.id).length})`,g.id+':milestones',container => {
      const milestones = goalMilestones(g.id);
      if (!milestones.length) container.append(el('p','empty','No milestones yet.'));
      milestones.forEach(m => {
        const row = el('div','item-row'), body = el('div','row-copy'); row.dataset.milestone=m.id; body.append(el('h4',m.status === 'completed' ? 'done' : '',m.title));
        if (m.description) body.append(el('p','muted',m.description));
        body.append(el('p','muted',`${names[m.status]}${m.target_date ? ' · Target '+C.dateLabel(m.target_date) : ''}${m.completed_at ? ' · Completed '+C.dateLabel(C.localDate(m.completed_at,db.timezone)) : ''}`));
        row.append(body,actions(button(m.status === 'completed' ? 'Mark Incomplete' : 'Complete', () => change(() => db.update('milestones',m.id,{status:m.status === 'completed' ? 'pending' : 'completed',completed_at:m.status === 'completed' ? null : new Date().toISOString()}),'Milestone updated.')),button('Edit',()=>milestoneDialog(g,m)),button('Delete',()=>deleteMilestone(m),'danger-text'))); container.append(row);
      });
      container.append(button('Add Milestone',()=>milestoneDialog(g),'plain'));
    });
    sectionDetails(card,`Tasks (${goalTasks.length})`,g.id+':tasks',container => {
      if (!goalTasks.length) container.append(el('p','empty','No tasks yet.'));
      // Ended schedules (kept for their history after a schedule change) are listed after current ones.
      const ended=t=>Boolean(t.end_date&&t.end_date<today());
      goalTasks.slice().sort((a,b)=>Number(ended(a))-Number(ended(b))).forEach(t => {
        const row=el('div','item-row'+(ended(t)?' task-ended':'')), body=el('div','row-copy'), milestone=db.data.milestones.find(m=>m.id===t.milestone_id);row.dataset.task=t.id;
        body.append(el('h4','',t.title),el('p','muted',`${recurrenceLabel(t)} · ${timeLabel(t.scheduled_time)}${milestone ? ' · '+milestone.title : ''}`),el('p','muted',`${ended(t)?'Started':'Starts'} ${C.dateLabel(t.start_date,{year:'numeric'})}${t.end_date ? (ended(t)?' · Ended ':' · Ends ')+C.dateLabel(t.end_date,{year:'numeric'}) : ''}`));
        if (t.description) body.append(el('p','muted',t.description));
        row.append(body,actions(button('Edit',()=>taskDialog(g,t)),button('Delete',()=>deleteTask(t),'danger-text')));container.append(row);
      });
      container.append(button('Add Task',()=>taskDialog(g),'plain'));
    });
    return card;
}
function openGoal(g){if(ui.busy)return;ui.detailGoal=g.id;renderGoalDetail();if(!$('detail-dialog').open)showSheet($('detail-dialog'));}
function renderGoalDetail(){if(!ui.detailGoal)return;const g=goalById(ui.detailGoal);if(!g){$('detail-dialog').close();ui.detailGoal=null;return;}$('detail-title').textContent='Goal details';$('detail-content').replaceChildren(buildGoalCard(g));}
function renderAvoidance(card,g) {
  const days=checkinDays(g), score=C.scoreDays(days);
  // The streak is the headline; difficult days count toward it, so it is a "day streak", not "days clean".
  const streak=el('div','streak');streak.append(el('span','streak-number',String(score.current)),el('span','streak-label','day streak'));card.append(streak);
  // Last 8 weeks as dots, one column per week (Monday at the top).
  const recent=days.slice(-56),grid=el('div','dot-grid');grid.setAttribute('role','img');
  if(recent.length){const lead=(new Date(C.parseDate(recent[0].checkin_date)).getUTCDay()+6)%7;for(let i=0;i<lead;i++)grid.append(el('span','dot blank'));}
  const counts={};recent.forEach(d=>{counts[d.status]=(counts[d.status]||0)+1;const dot=el('span','dot '+d.status);dot.title=C.dateLabel(d.checkin_date,{weekday:'short'})+': '+(names[d.status]||d.status);grid.append(dot);});
  grid.setAttribute('aria-label','Last '+plural(recent.length,'day')+': '+(Object.entries(counts).map(([k,n])=>n+' '+(names[k]||k).toLowerCase()).join(', ')||'no check-ins yet')+'. The full list is under Check-in history.');
  const legend=el('div','history-legend');[['clean','Clean'],['difficult_day','Hard day'],['relapse','Slipped'],['missed','Missed'],['paused','Paused']].forEach(([state,label])=>{const item=el('span'),swatch=el('span','legend-swatch '+state);item.append(swatch,document.createTextNode(label));legend.append(item);});
  card.append(grid,legend);
  const box=el('div','consistency'); box.append(el('p','progress-label',`Consistency ${score.score}/100`),progressBar(score.score,'Avoidance consistency score',g.id));
  const stats=el('div','score-stats'); stats.append(el('span','',`Best ${score.longest} days`),el('span','',`${score.successful} successful days`)); box.append(stats);
  box.append(el('p','muted small','Clean +2 · Hard day +1 · Slipped −10 · Missed −5. A hard day still means you avoided it.'));
  card.append(box);
  const count=ui.history[g.id]||14;
  sectionDetails(card,'Check-in history',g.id+':history',container=>{
    container.append(el('p','muted','Correct earlier entries here. Paused dates do not change your score or streak.'));
    days.slice(-count).reverse().forEach(d=>{
      const row=el('div','item-row'), body=el('div','row-copy');body.append(el('h4','',C.dateLabel(d.checkin_date,{weekday:'short',year:'numeric'})),el('p','muted',names[d.status]));if(d.note)body.append(el('p','muted',d.note));
      row.append(body);if(d.status!=='paused')row.append(button('Edit',()=>checkinDialog(g,d.checkin_date)));container.append(row);
    });
    if(days.length>count)container.append(button('Show 14 More Days',()=>{ui.history[g.id]=count+14;renderGoalDetail();},'plain'));
    if(g.start_date<=today())container.append(button('Choose a Date to Correct',()=>checkinDialog(g,today()),'plain'));
  });
}
function checkinStrip(g){
  // The last 14 tracked days as dots (clean, difficult, lapse, missed, paused); a text label for screen readers.
  const days=checkinDays(g).slice(-14),strip=el('div','dot-strip');strip.setAttribute('role','img');
  const counts={};days.forEach(d=>{counts[d.status]=(counts[d.status]||0)+1;const dot=el('span','dot '+d.status);dot.title=C.dateLabel(d.checkin_date)+': '+(names[d.status]||d.status);strip.append(dot);});
  strip.setAttribute('aria-label','Last '+plural(days.length,'day')+': '+Object.entries(counts).map(([k,n])=>n+' '+(names[k]||k).toLowerCase()).join(', '));
  return strip;
}
function renderFocus(){
  const checks=$('focus-checkins');checks.replaceChildren();const day=ui.view==='today'?ui.date:ui.selected;
  const avoids=db.data.goals.filter(g=>g.status==='active'&&g.goal_type==='avoidance'&&g.start_date<=day&&!C.pausedOn(day,periodRows(g.id),db.timezone));
  const checkList=el('div','list-group');
  avoids.forEach(g=>{const row=el('article','rail-row');row.dataset.goal=g.id;const record=db.data.avoidance_checkins.find(c=>c.goal_id===g.id&&c.checkin_date===day);
    const head=el('div','rail-row-head');head.append(el('h3','',g.title),button('History',()=>{ui.opened.add(g.id+':history');openGoal(g);},'plain small-plain'));
    row.append(head,el('p','muted',record?names[record.status]:day>today()?'Check in on this date.':tierInfo?.look==='restart'?'Ready when you are':'Not checked in'),checkinStrip(g));
    // Quick answers open the normal check-in form with that result chosen, so a saved note is never lost.
    if(day<=today())row.append(record?actions(button('Edit Check-In',()=>checkinDialog(g,day),'plain')):actions(...[['clean','Clean'],['difficult_day','Hard Day'],['relapse','Slipped']].map(([st,label])=>button(label,()=>checkinDialog(g,day,st),'chip'))));
    checkList.append(row);});
  if(avoids.length)checks.append(checkList);else checks.append(el('p','muted rail-empty','No check-ins due.'));
  const list=$('focus-goals');list.replaceChildren();
  const goals=db.data.goals.filter(g=>g.status==='active'&&g.goal_type==='pursuit');
  const goalList=el('div','list-group');
  goals.slice(0,3).forEach(g=>{const row=el('article','rail-row');row.dataset.goal=g.id;const ms=goalMilestones(g.id),next=ms.find(m=>m.status!=='completed'),p=C.progress(ms);
    const head=el('div','rail-row-head');const title=el('h3','');title.append(el('span','goal-dot '+goalColor(g.id)),document.createTextNode(g.title));head.append(title,button('Open',()=>{ui.opened.add(g.id+':milestones');openGoal(g);},'plain small-plain'));
    row.append(head,el('p','muted',next?`Next: ${next.title}`:p.total?'All milestones done':'No milestones yet'));
    if(p.total){const prog=el('div','rail-progress');prog.append(progressBar(p.percent,'Milestone completion',g.id),el('span','muted',`${p.completed} of ${p.total}`));row.append(prog);}
    goalList.append(row);});
  if(goals.length)list.append(goalList);else list.append(emptyState('No active goals.','',button('New Goal',()=>goalDialog(),'plain')));
}
// ---------- How Today looks, by how the person has been doing lately (the rules are in planner-tier.js) ----------
// steady: lots of green and real numbers. building: a small chart and how close the next finish line is.
// restart / new: a calm page with one thing to tap; the full plan and earlier tasks are one tap away, never deleted.
// Only Today (Day view, today's date) changes. Calendar, Goals, Progress, Overdue and history always show everything.
let tierInfo=null;
const TIER_CHOICE='flowly-tier-choice';
function tierChoice(){try{const v=localStorage.getItem(TIER_CHOICE);return ['steady','building','restart'].includes(v)?v:'auto';}catch{return 'auto';}}
function currentTier(){
  if(typeof PlannerTier==='undefined'||!db.user||!db.data)return null;
  let info;try{info=PlannerTier.classify(db.data,today(),db.timezone);}catch{return null;}
  const choice=tierChoice();let tier=choice;
  if(choice==='auto'){
    // Worked out once a day, so the page does not change its look in the middle of a visit.
    const key='flowly-tier:'+db.user.id;let stored=null;try{stored=JSON.parse(localStorage.getItem(key)||'null');}catch{}
    const settled=PlannerTier.settle(stored,info.tier,today());tier=settled.tier;
    if(settled.store){try{localStorage.setItem(key,JSON.stringify(settled.store));}catch{}}
  }
  return {...info,computed:info.tier,tier,look:PlannerTier.look(tier)};
}
function tierHeading(card,title,copy){
  card.append(el('p','tier-date',C.dateLabel(today(),{weekday:'long',month:'long',day:'numeric'})),el('h2','tier-title',title));
  if(copy)card.append(el('p','tier-copy',copy));
}
// What a day asked for and what was answered: tasks that were not skipped, plus check-ins. A hard day or a slip is an answer.
// Augment past days with recorded outcomes only. Pre-generated pending days
// must never make an inactive goal appear due.
function inactiveHistory(date){
  if(date>=today())return {tasks:[],checkins:[]};
  const tasks=countedOccurrences(date,date).filter(o=>o.status!=='pending'&&!taskVisible(o));
  const checkins=db.data.avoidance_checkins.filter(c=>{
    if(c.checkin_date!==date)return false;
    const goal=goalById(c.goal_id);
    return goal?.goal_type==='avoidance'&&goal.status!=='active'&&goal.start_date<=date&&!C.pausedOn(date,periodRows(goal.id),db.timezone);
  });
  return {tasks,checkins};
}
function dayTally(date){
  const past=inactiveHistory(date);
  const rows=orderedOccurrences(date).concat(past.tasks).filter(o=>o.status!=='skipped');
  const due=db.data.goals.filter(g=>g.goal_type==='avoidance'&&g.status==='active'&&g.start_date<=date&&!C.pausedOn(date,periodRows(g.id),db.timezone));
  const answered=due.filter(g=>db.data.avoidance_checkins.some(c=>c.goal_id===g.id&&c.checkin_date===date&&c.status!=='missed')).length;
  return{done:rows.filter(o=>o.status==='completed').length+answered+past.checkins.filter(c=>c.status!=='missed').length,total:rows.length+due.length+past.checkins.length};
}
// Today's flower: petals fill as the day is answered, and it is only full when nothing is left to answer.
function tierFlower(card,info){
  if(typeof PlannerPictures==='undefined')return;
  const day=today();let{done,total}=dayTally(day);
  // Nothing was asked of the day, so nothing is coloured in either.
  if(!total)total=1;
  const lit=PlannerPictures.lit(done,total),last=ui.flower?.date===day?ui.flower.lit:undefined;
  ui.flower={date:day,lit};
  const flower=PlannerPictures.flower({done,total,size:132,from:last!==undefined&&last!==lit?last:undefined,celebrate:total>0&&done===total&&last!==undefined&&last<lit});
  const holder=el('div','tier-flower');holder.append(flower);card.append(holder);
}
function tierWeek(info){const days=info.days.slice(-7);return{days,done:days.reduce((n,d)=>n+d.done,0),kept:days.reduce((n,d)=>n+d.kept,0)};}
const weekdayShort=date=>C.dateLabel(date,{weekday:'short',month:undefined,day:undefined});
function renderTier(){
  const card=$('tier-card'),view=$('planning-view');if(!card||!view)return;
  const info=tierInfo;
  // The sidebar's "tasks left" number is part of the pressure the calm look removes.
  if(document.documentElement?.dataset){if(info?.look==='restart')document.documentElement.dataset.calm='true';else delete document.documentElement.dataset.calm;}
  const onToday=Boolean(info)&&ui.page==='today'&&ui.view==='today'&&ui.date===today();
  card.replaceChildren();card.hidden=!onToday;
  if(!onToday){view.removeAttribute('data-look');view.removeAttribute('data-plan');return;}
  view.setAttribute('data-look',info.look);card.className='tier-card tier-'+info.look;
  if(info.look==='restart')view.setAttribute('data-plan',ui.calmOpen?'open':'closed');else view.removeAttribute('data-plan');
  if(info.look==='steady')tierSteady(card,info);else if(info.look==='building')tierBuilding(card,info);else tierRestart(card,info);
  tierFlower(card,info);
}
function tierSteady(card,info){
  const left=orderedOccurrences(today()).filter(o=>['pending','missed'].includes(o.status)).length,due=checkinsDue(today());
  const todo=[left?plural(left,'task'):'',due?plural(due,'check-in'):''].filter(Boolean).join(' and ');
  tierHeading(card,info.streak>=3?`${info.streak} days in a row.`:'Going pretty well.',todo?`${todo} left today.`:'Nothing left today. Close the tab.');
}
function tierBuilding(card,info){
  const week=tierWeek(info);
  tierHeading(card,'Patchy, but moving.',week.done+week.kept?[week.done?`${plural(week.done,'task')} done`:'',week.kept?`${plural(week.kept,'check-in')} kept`:''].filter(Boolean).join(' and ')+' in the last 7 days.':'Nothing ticked in the last 7 days. One is enough to start.');
  // A small chart: what was done on each of the last seven days.
  const values=week.days.map(d=>d.done+d.kept),max=Math.max(1,...values),chart=el('div','tier-chart');
  chart.setAttribute('role','img');chart.setAttribute('aria-label','Done per day, last 7 days: '+week.days.map((d,i)=>weekdayShort(d.date)+' '+values[i]).join(', '));
  week.days.forEach((d,i)=>{const col=el('span','tier-col'+(d.date===today()?' is-today':'')),bar=el('span','tier-bar'+(values[i]?'':' is-empty'));bar.style.height=Math.max(6,Math.round(values[i]/max*100))+'%';const track=el('span','tier-bar-track');track.append(bar);col.append(track,el('span','tier-col-day',weekdayShort(d.date)));chart.append(col);});
  card.append(chart);
  // The nearest finish line, from real numbers: a goal's milestones, else this week's tasks, else a streak.
  const near=db.data.goals.filter(g=>g.status==='active'&&g.goal_type==='pursuit').map(g=>({g,p:C.progress(goalMilestones(g.id))})).filter(x=>x.p.total&&x.p.completed<x.p.total).sort((a,b)=>b.p.percent-a.p.percent)[0];
  const next=el('div','tier-next');
  if(near){const togo=near.p.total-near.p.completed;next.append(el('p','tier-next-copy',`${plural(togo,'milestone')} to go on ${near.g.title}. ${near.p.percent>=50?'Halfway or better.':near.p.percent>0?'You’re '+near.p.percent+'% of the way.':'None done yet.'}`),progressBar(near.p.percent,'Milestone completion','tier:'+near.g.id));}
  else{
    const start=C.weekStart(today()),rows=db.data.task_occurrences.filter(o=>o.scheduled_date>=start&&o.scheduled_date<=C.addDays(start,6)&&o.status!=='skipped'&&taskVisible(o)),done=rows.filter(o=>o.status==='completed').length;
    const avoid=db.data.goals.find(g=>g.status==='active'&&g.goal_type==='avoidance'&&g.start_date<=today());
    if(rows.length){const pct=Math.round(done/rows.length*100);next.append(el('p','tier-next-copy',done===rows.length?`All ${plural(rows.length,'task')} this week are done.`:`${done} of ${plural(rows.length,'task')} done this week.`),progressBar(pct,'This week’s tasks','tier:week'));}
    else if(avoid){const s=C.scoreDays(checkinDays(avoid));next.append(el('p','tier-next-copy',s.current?`${plural(s.current,'day')} in a row on ${avoid.title}. Check in today to keep it.`:`Check in on ${avoid.title} today to start a new run.`));}
  }
  if(next.children.length)card.append(next);
}
function tierRestart(card,info){
  const day=today();
  const due=db.data.goals.filter(g=>g.goal_type==='avoidance'&&g.status==='active'&&g.start_date<=day&&!C.pausedOn(day,periodRows(g.id),db.timezone));
  const waiting=due.filter(g=>!db.data.avoidance_checkins.some(c=>c.goal_id===g.id&&c.checkin_date===day));
  const rows=orderedOccurrences(day),pending=rows.filter(o=>['pending','missed'].includes(o.status)),doneToday=rows.filter(o=>o.status==='completed').length;
  // Something already done today is the better opening line.
  const title=doneToday?`${plural(doneToday,'task')} done today.`:info.tier==='new'?'Welcome. One thing first.':'That happens. Here’s today.';
  const overdue=overdueRows(),older=olderOverdueCount(),act=el('div','tier-action');
  if(waiting.length){
    // One tap. The other honest answers sit right beside it, and nothing is assumed.
    const g=waiting[0];tierHeading(card,title,'How did today go? Pick the true one.');
    const alt=actions(button('It was hard',()=>change(()=>db.checkin(g,day,'difficult_day',''),'Checked in. A hard day still counts.'),'plain'),button('I slipped',()=>checkinDialog(g,day,'relapse'),'plain'));alt.classList.add('tier-alt');
    act.append(el('p','tier-for',g.title),button('I stayed on track today',()=>change(()=>db.checkin(g,day,'clean',''),'Checked in. Clean day.'),'tier-primary'),alt);
  }else if(pending.length){
    const o=pending[0],t=taskById(o.task_id);tierHeading(card,title,'One small thing is enough for today.');
    act.append(el('p','tier-for',t.title),button('Mark It Done',()=>change(()=>db.update('task_occurrences',o.id,{status:'completed',completed_at:new Date().toISOString()},o),'Done. That’s a start.'),'tier-primary'));
  }else if(doneToday||due.length){
    // Something was done today: say what, from the saved records.
    const facts=[];if(doneToday)facts.push(`${plural(doneToday,'task')} done today`);
    if(due.length){const s=C.scoreDays(checkinDays(due[0]));facts.push(s.current>1?`checked in, ${s.current} days in a row`:'checked in');}
    // A logged slip is thanked for its honesty, not congratulated.
    const slipped=due.some(g=>db.data.avoidance_checkins.some(c=>c.goal_id===g.id&&c.checkin_date===day&&c.status==='relapse'));
    const line=facts.join(' · ');
    tierHeading(card,slipped?'Logged. That took honesty.':'That’s today handled.',line.charAt(0).toUpperCase()+line.slice(1)+'. See you tomorrow.');
  }else{
    const startable=overdue.find(o=>{const t=taskById(o.task_id);return t&&!C.pausedOn(day,periodRows(t.goal_id),db.timezone);});
    if(startable){
      // Starting is not finishing: this only puts the task on today's list.
      const t=taskById(startable.task_id);tierHeading(card,title,'Pick up one thing. The rest can wait.');
      act.append(el('p','tier-for',t.title),button('Start With This',()=>change(()=>db.update('task_occurrences',startable.id,{scheduled_date:day,status:'pending',completed_at:null},startable),`“${t.title}” is on today’s list.`),'tier-primary'));
    }else{tierHeading(card,title,'Nothing set for today.');act.append(button('Add One Thing',newTask,'tier-primary'));const orion=askOrionButton();if(orion)act.append(orion);}
  }
  if(act.children.length)card.append(act);
  const foot=el('div','tier-foot'),backlog=overdue.length+older;
  if(backlog)foot.append(button(`Earlier Tasks (${backlog})`,()=>setPage('overdue'),'plain tier-link'));
  const toggle=button(ui.calmOpen?'Hide Today’s Full Plan':'Show Today’s Full Plan'+(rows.length?` (${rows.length})`:''),()=>{ui.calmOpen=!ui.calmOpen;renderTier();$('tier-card').querySelector('.tier-toggle')?.focus();},'plain tier-link tier-toggle');
  toggle.setAttribute('aria-expanded',String(Boolean(ui.calmOpen)));toggle.setAttribute('aria-controls','day-agenda');foot.append(toggle);card.append(foot);
}
// Settings > Appearance: preview each look, or leave it on Automatic.
function renderTierChoice(){const box=$('tier-choice');if(!box)return;segmented(box,'data-tier-choice',tierChoice(),choice=>{try{if(choice==='auto')localStorage.removeItem(TIER_CHOICE);else localStorage.setItem(TIER_CHOICE,choice);}catch{}renderTierChoice();if(initialized)render();});}
// ---------- Points and rank (the rules are in planner-rank.js) ----------
// Worked out from the saved planner every time it is drawn, so they are always right. When the total goes up, the points
// just earned fly into the counter in the top bar; reaching a new rank is announced.
function rankInfo(){if(typeof PlannerRank==='undefined'||!db.data)return null;const t=PlannerRank.total(db.data);return {...t,...PlannerRank.rank(t.points)};}
// One icon per rank. Fixed interface geometry (no user content), drawn in the rank's colour (currentColor).
const RANK_ICONS={
  starter:'<path d="M12 21v-8"/><path d="M12 13c0-4.2 3-6.5 7.5-6.5 0 4.2-3 6.5-7.5 6.5Z" fill="currentColor" fill-opacity=".22"/><path d="M12 15.5c0-3.4-2.4-5.5-6.5-5.5 0 3.4 2.4 5.5 6.5 5.5Z" fill="currentColor" fill-opacity=".22"/><path d="M8 21h8"/>',
  mover:'<path d="M3 12h7" opacity=".55"/><path d="M5 8h4M5 16h4" opacity=".35"/><path d="m11 6 6 6-6 6"/><path d="m15.5 6 6 6-6 6" opacity=".55"/>',
  builder:'<rect x="3.5" y="13" width="7.5" height="7.5" rx="1.6" fill="currentColor" fill-opacity=".22"/><rect x="13" y="13" width="7.5" height="7.5" rx="1.6"/><rect x="8.25" y="3.5" width="7.5" height="7.5" rx="1.6" fill="currentColor" fill-opacity=".22"/>',
  achiever:'<path d="m2.5 20.5 7-11 3.5 5.2 2.6-3.6 5.9 9.4Z" fill="currentColor" fill-opacity=".22"/><path d="M14.5 11V3.5l5 2-5 2"/>',
  pro:'<path d="M12 2.8c.9 3.4 5.4 5.6 5.4 10.6a5.4 5.4 0 0 1-10.8 0c0-2.4 1.2-4.1 2.6-5.4.3 1.7 1.1 2.8 2.2 3.2.6-3.1-.3-5.7.6-8.4Z" fill="currentColor" fill-opacity=".22"/><path d="M12 20.6c-1.6 0-2.6-1.2-2.6-2.7 0-1.7 1.4-2.6 2.6-4.3 1.2 1.7 2.6 2.6 2.6 4.3 0 1.5-1 2.7-2.6 2.7Z"/>',
  master:'<path d="M3.5 17.5h17l1-10.5-5.6 4.4L12 4.2l-3.9 7.2L2.5 7Z" fill="currentColor" fill-opacity=".22"/><path d="M4 21h16"/><circle cx="12" cy="13.5" r="1.3" fill="currentColor"/>',
  legend:'<path d="M7 3.5h10l4.5 5.5L12 20.5 2.5 9Z" fill="currentColor" fill-opacity=".22"/><path d="M2.5 9h19M9 3.5l3 5.5 3-5.5M12 9v11.5"/><path d="M20 1.5v3M18.5 3h3" opacity=".7"/>',
};
function rankIcon(key,className='rank-icon'){const wrap=el('span',className);wrap.setAttribute('aria-hidden','true');wrap.innerHTML='<svg viewBox="0 0 24 24">'+(RANK_ICONS[key]||RANK_ICONS.starter)+'</svg>';return wrap;}
// The profile picture carries a small badge of the rank (sidebar and the phone's Profile tab).
function rankBadges(info){
  [$('user-initial'),...Array.from(document.querySelectorAll('.tab-avatar'))].filter(Boolean).forEach(avatar=>{
    const old=avatar.querySelector('.rank-badge');
    if(old&&info&&old.dataset.rank===info.key)return;
    if(old){if(old.remove)old.remove();else if(avatar.children)avatar.children=avatar.children.filter(c=>c!==old);}
    if(!info)return;
    const badge=rankIcon(info.key,'rank-badge');badge.dataset.rank=info.key;avatar.append(badge);
  });
}
function renderRank(){
  const chip=$('rank-chip');if(!chip)return;
  const info=rankInfo();chip.hidden=!info;rankBadges(info);if(!info)return;
  const before=ui.points,rankBefore=ui.rankIndex;ui.points=info.points;ui.rankIndex=info.index;
  chip.dataset.rank=info.key;
  chip.replaceChildren(rankIcon(info.key,'rank-chip-icon'),el('span','rank-chip-points',String(info.points)));
  const label=`${info.name}, ${plural(info.points,'point')}.`+(info.next?` ${info.toNext} to ${info.next.name}.`:' Top rank.');
  chip.setAttribute('aria-label',label+' Open Progress.');chip.title=label;chip.onclick=()=>setPage('progress');
  if(before===undefined||before===null||info.points<=before)return;
  if(typeof PlannerFx!=='undefined'&&PlannerFx.points)PlannerFx.points(info.points-before,chip);
  if(rankBefore!==undefined&&rankBefore!==null&&info.index>rankBefore)rankUp(info);
}
// A new rank: confetti in the new rank's colours, and a card with its icon that grows in. It goes away by itself, on a
// click, with Escape, or when navigating away. Announced to screen readers as a status message.
let rankUpTimer=null,rankConfettiTimer=null;
function rankUp(info){
  clearTimeout(rankUpTimer);
  clearTimeout(rankConfettiTimer);
  let box=$('rank-up');
  if(!box){box=el('div','rank-up');box.id='rank-up';box.setAttribute('role','status');box.setAttribute('aria-live','polite');document.body.append(box);}
  box.dataset.rank=info.key;box.hidden=false;
  const badge=el('div','rank-up-badge');badge.append(rankIcon(info.key,'rank-up-icon'));
  const copy=el('div','rank-up-copy');copy.append(el('p','rank-up-eyebrow','New rank'),el('p','rank-up-name',info.name),el('p','rank-up-detail',info.next?`${plural(info.points,'point')}. Next: ${info.next.name} at ${info.next.at}.`:`${plural(info.points,'point')}. You’ve reached the top rank.`));
  box.replaceChildren(badge,copy,button('',()=>hideRankUp(),'rank-up-close'));
  box.lastChild.setAttribute('aria-label','Close');box.lastChild.append(icon('x'));
  box.onclick=e=>{if(e.target===box)hideRankUp();};
  // After the points have flown into the counter (about a second), the celebration starts.
  const wait=reducedMotion()?0:950;
  if(typeof PlannerFx!=='undefined'&&PlannerFx.confetti){const chip=$('rank-chip');rankConfettiTimer=setTimeout(()=>{try{PlannerFx.confetti(chip,box);}catch{}},wait);}
  motion(box,[{opacity:0,transform:'translate(-50%,-46%) scale(.86)'},{opacity:1,transform:'translate(-50%,-50%) scale(1.03)',offset:.7},{opacity:1,transform:'translate(-50%,-50%) scale(1)'}],{duration:520,delay:wait,fill:'backwards'});
  motion(badge,[{transform:'scale(.4) rotate(-25deg)'},{transform:'scale(1.15) rotate(6deg)',offset:.65},{transform:'scale(1) rotate(0)'}],{duration:700,delay:wait+120,fill:'backwards'});
  rankUpTimer=setTimeout(hideRankUp,wait+5200);
}
function hideRankUp(){
  clearTimeout(rankUpTimer);clearTimeout(rankConfettiTimer);rankUpTimer=null;
  const box=$('rank-up');if(!box||box.hidden)return;
  motion(box,[{opacity:1},{opacity:0}],{duration:200}).then(()=>{if(rankUpTimer===null)box.hidden=true;});
}
if(typeof document!=='undefined'&&document.addEventListener)document.addEventListener('keydown',e=>{if(e.key==='Escape')hideRankUp();});
function rankCard(){
  const info=rankInfo();if(!info)return null;
  const card=el('section','rank-card');card.setAttribute('aria-label','Your rank: '+info.name);card.dataset.rank=info.key;
  const titles=el('div','rank-titles');titles.append(el('div','rank-name',info.name),el('div','rank-points',plural(info.points,'point')));
  const head=el('div','rank-head');head.append(rankIcon(info.key,'rank-medal'),titles);card.append(head);
  if(info.next){if(typeof PlannerPictures==='undefined')card.append(progressBar(Math.round(info.progress*100),'Progress to the next rank','rank'));card.append(el('p','muted rank-next',`${info.toNext} more to reach ${info.next.name}.`));}
  else card.append(el('p','muted rank-next','You’ve reached the top rank.'));
  const P=PlannerRank.POINTS;
  if(typeof PlannerPictures!=='undefined')card.append(PlannerPictures.ranks({progress:info.next?info.progress:1,label:'All ranks',steps:PlannerRank.RANKS.map(([name,at],i)=>({key:PlannerRank.KEYS[i],name,at,state:i<info.index?'done':i===info.index?'current':'locked',icon:rankIcon(PlannerRank.KEYS[i],'rank-step-icon')}))}));
  else{
  const ladder=el('ol','rank-ladder');PlannerRank.RANKS.forEach(([name,at],i)=>{const step=el('li','rank-step'+(i<info.index?' is-done':i===info.index?' is-current':' is-locked'));step.dataset.rank=PlannerRank.KEYS[i];step.append(rankIcon(PlannerRank.KEYS[i],'rank-step-icon'),el('span','rank-step-name',name),el('span','rank-step-at',String(at)));if(i===info.index)step.setAttribute('aria-current','true');ladder.append(step);});card.append(ladder);}
  const how=el('details','rank-how');how.append(el('summary','','How Points Work'),el('p','muted small',`Task done +${P.task} · Check-in kept +${P.checkin_clean} (hard day +${P.checkin_hard}) · Milestone +${P.milestone} · Goal finished +${P.goal}. Undoing something takes its points back.`));
  card.append(how);return card;
}
// Progress over time. Definitions (so the numbers are predictable):
// - tasks are grouped by scheduled date in the saved timezone; only days up to today count;
// - completion rate = completed / (completed + skipped + missed), days a goal was paused are left out;
// - check-ins count clean and difficult days (both are kept days);
// - the change is in percentage points against the previous period of the same length ("—" when it had nothing scheduled).
function progressRange(range){
  const end=today();
  if(range==='year'){const buckets=Array.from({length:12},(_,i)=>{const d=new Date(C.parseDate(end));d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-11+i);const key=d.toISOString().slice(0,7);return{key,label:d.toLocaleDateString('en-US',{month:'short',timeZone:'UTC'}),match:day=>day.slice(0,7)===key};});return{start:buckets[0].key+'-01',end,buckets};}
  const n=range==='month'?30:7,start=C.addDays(end,-(n-1));
  return{start,end,buckets:Array.from({length:n},(_,i)=>{const day=C.addDays(start,i);return{key:day,label:range==='week'?C.dateLabel(day,{weekday:'short',month:undefined,day:undefined}):String(Number(day.slice(-2))),match:d=>d===day};})};
}
function countedOccurrences(start,end,goalId){
  const taskGoal=new Map(db.data.tasks.map(t=>[t.id,t.goal_id]));
  return db.data.task_occurrences.filter(o=>{const gid=taskGoal.get(o.task_id);if(!gid||(goalId&&gid!==goalId))return false;return o.scheduled_date>=start&&o.scheduled_date<=end&&o.scheduled_date<=today()&&!C.pausedOn(o.scheduled_date,periodRows(gid),db.timezone);});
}
function completionRate(rows){const done=rows.filter(o=>o.status==='completed').length,total=rows.filter(o=>['completed','skipped','missed'].includes(o.status)).length;return total?{rate:Math.round(done/total*100),done,total}:null;}
// The last seven days as flowers. Each one opens its day.
function weekOfFlowers(){
  if(typeof PlannerPictures==='undefined')return null;
  const box=el('section','flower-week'),row=el('div','flower-days');box.append(el('h2','group-title','Last 7 days'),row);
  for(let i=6;i>=0;i--){
    const day=C.addDays(today(),-i),{done,total}=dayTally(day),open=button('',()=>navigate(()=>{ui.page='today';ui.view='today';ui.date=day;ui.selected=day;}),'flower-day'+(i?'':' is-today'));
    open.append(total?PlannerPictures.flower({done,total,size:56}):el('span','flower-free'),el('span','flower-name',weekdayShort(day)),el('span','flower-count',total?`${done} of ${total}`:'Free'));
    open.setAttribute('aria-label',`${C.dateLabel(day,{weekday:'long'})}: ${total?`${done} of ${total} done`:'nothing planned'}. Open this day.`);
    row.append(open);
  }
  return box;
}
function renderProgress(){
  const list=$('progress-list');list.replaceChildren();
  ui.progressRange=ui.progressRange||'week';
  const tabs=el('div','segmented progress-range');tabs.setAttribute('role','radiogroup');tabs.setAttribute('aria-label','Period');
  [['week','Week'],['month','Month'],['year','Year']].forEach(([v,label])=>{const b=button(label,()=>{});b.setAttribute('role','radio');b.dataset.range=v;tabs.append(b);});
  segmented(tabs,'data-range',ui.progressRange,v=>{ui.progressRange=v;renderProgress();const again=Array.from($('progress-list').querySelectorAll('[data-range]')).find(b=>b.dataset.range===v);again?.focus();});
  const rank=rankCard();if(rank)list.append(rank);
  const flowers=weekOfFlowers();if(flowers)list.append(flowers);
  list.append(tabs);
  const {start,end,buckets}=progressRange(ui.progressRange);
  const rows=countedOccurrences(start,end),doneRows=rows.filter(o=>o.status==='completed');
  const milestones=db.data.milestones.filter(m=>m.completed_at&&(()=>{const d=C.localDate(m.completed_at,db.timezone);return d>=start&&d<=end;})()).length;
  const avoidIds=new Set(db.data.goals.filter(g=>g.goal_type==='avoidance').map(g=>g.id));
  const kept=db.data.avoidance_checkins.filter(c=>avoidIds.has(c.goal_id)&&c.checkin_date>=start&&c.checkin_date<=end&&['clean','difficult_day'].includes(c.status)).length;
  const overview=el('div','progress-overview');
  [[doneRows.length,'Tasks done'],[milestones,'Milestones reached'],[kept,'Check-ins kept']].forEach(([value,label])=>{const card=el('div','stat-card');card.append(el('strong','',String(value)),el('p','',label));overview.append(card);});
  list.append(overview);
  // Bar chart: tasks completed per day (or per month for Year).
  const counts=buckets.map(b=>doneRows.filter(o=>b.match(o.scheduled_date)).length);
  const peak=Math.max(0,...counts);
  const chart=el('section','chart');
  chart.setAttribute('aria-label','Tasks done per '+(ui.progressRange==='year'?'month':'day'));
  const period={week:'Last 7 days',month:'Last 30 days',year:'Last 12 months'}[ui.progressRange];
  const head=el('div','chart-head'),summary=el('span','muted chart-max',period);
  head.append(el('h2','group-title','Tasks done'),summary);
  chart.append(head);
  const bars=el('div','chart-bars'+(ui.progressRange==='month'?' dense':''));
  if(!peak)bars.append(el('p','chart-empty-note','No tasks completed in this period.'));
  let hovered=null,focused=null;
  const describe=()=>{summary.textContent=hovered||focused||period;};
  buckets.forEach((b,i)=>{
    const col=el('div','chart-col'),bar=el('span','chart-bar');
    bar.style.height=(peak?counts[i]/peak*100:0)+'%';
    bar.dataset.count=String(counts[i]);
    bar.tabIndex=0;
    bar.setAttribute('role','img');
    const label=(ui.progressRange==='year'?b.label:C.dateLabel(b.key,{weekday:'short'}))+': '+plural(counts[i],'task')+' done';
    bar.setAttribute('aria-label',label);
    col.addEventListener('pointerenter',()=>{hovered=label;describe();});
    col.addEventListener('pointerleave',()=>{hovered=null;describe();});
    bar.addEventListener('focus',()=>{focused=label;describe();});
    bar.addEventListener('blur',()=>{focused=null;describe();});
    const tick=el('span','chart-tick',ui.progressRange==='month'&&i%5!==0&&i!==buckets.length-1?'':b.label);
    col.append(bar,tick);
    bars.append(col);
  });
  chart.append(bars);
  const table=el('details','chart-table');table.append(el('summary','','Show as Table'));const t=el('table');const thead=el('tr');thead.append(el('th','',ui.progressRange==='year'?'Month':'Day'),el('th','','Tasks done'));t.append(thead);buckets.forEach((b,i)=>{const tr=el('tr');tr.append(el('td','',ui.progressRange==='year'?b.label:C.dateLabel(b.key,{weekday:'short'})),el('td','',String(counts[i])));t.append(tr);});table.append(t);chart.append(table);
  list.append(chart);
  // By goal: completion rate this period and the change from the previous one.
const spanDays=C.daysBetween(start,end)+1,prevEnd=C.addDays(start,-1),prevStart=C.addDays(start,-spanDays);
  const goals=db.data.goals.filter(g=>g.status!=='abandoned'&&g.goal_type==='pursuit');
  const byGoal=el('section','by-goal');byGoal.append(el('h2','group-title','By goal'));const group=el('div','list-group');
  goals.forEach(g=>{const now=completionRate(countedOccurrences(start,end,g.id)),before=completionRate(countedOccurrences(prevStart,prevEnd,g.id));const row=el('div','agenda-row');const copy=el('div','row-copy');const title=el('h3','');title.append(el('span','goal-dot '+goalColor(g.id)),document.createTextNode(' '+g.title));copy.append(title,el('p','muted',now?`${now.rate}% of ${plural(now.total,'task')} done`:'Nothing scheduled in this period'));row.append(copy);
    if(now){const diff=before?now.rate-before.rate:null;row.append(el('span','trend'+(diff===null?'':diff>=0?' up':' down'),diff===null?'—':`${diff>=0?'+':'−'}${Math.abs(diff)} pts`));}group.append(row);});
  if(goals.length){byGoal.append(group);list.append(byGoal);}
  const all=db.data.goals.filter(g=>g.status!=='abandoned');
  if(!all.length)list.append(emptyState('Progress shows up after you complete a task or check in.','',button('New Goal',()=>goalDialog(),'plain')));
  // Each goal's milestones and consistency, as before.
  all.forEach(g=>{const section=el('article','progress-goal'),head=el('div','section-header');section.dataset.goal=g.id;head.append(el('h2','',g.title),button('View Goal',()=>openGoal(g),'plain'));section.append(head);
    if(g.goal_type==='pursuit'){const p=C.progress(goalMilestones(g.id));section.append(el('p','muted',p.total?`${p.completed} of ${p.total} milestones completed · ${p.percent}%`:'Add milestones to track this goal’s progress.'));if(p.total)section.append(progressBar(p.percent,'Milestone completion',g.id));}
    else{const days=checkinDays(g),p=C.scoreDays(days);section.append(el('p','muted',`Consistency ${p.score}/100 · ${p.current}-day streak · Best ${p.longest} days`),progressBar(p.score,'Avoidance consistency score',g.id));
      const strip=el('div','history-strip');days.slice(-28).forEach(d=>{const cell=el('span','history-day '+d.status);cell.title=C.dateLabel(d.checkin_date)+': '+(names[d.status]||d.status);cell.setAttribute('role','img');cell.setAttribute('aria-label',cell.title);strip.append(cell);});section.append(strip);
      const legend=el('div','history-legend');[['clean','Clean'],['difficult_day','Hard day'],['relapse','Slipped'],['missed','Missed'],['paused','Paused']].forEach(([state,label])=>{const item=el('span'),swatch=el('span','legend-swatch '+state);item.append(swatch,document.createTextNode(label));legend.append(item);});section.append(legend,el('p','small muted','Last 28 tracked days'));
    }list.append(section);
  });
}
let dialogNext=null;
// One line to type in. During a live call the form opens instead, because the call controls move into it.
function newTask(){
  if(typeof PlannerQuick!=='undefined'&&!document.querySelector('#orion.is-live'))return PlannerQuick.open();
  return quickTask();
}
function quickTask(){
  if(ui.busy||!initialized)return;const goals=db.data.goals.filter(g=>g.status==='active');
  if(!goals.length){goalDialog();return;}
  let last=null;try{last=localStorage.getItem('gp-last-goal');}catch{}
  const g=goals.find(x=>x.id===last)||goals[0];
  taskDialog(g,null,{pickGoal:goals.length>1});
}
// The dialog can be as wide as the screen. Enter vertically so that even
// during the first frame its close and live-call buttons stay on screen.
function showSheet(dialog){
  dialog.showModal();
  if(typeof PlannerMotion!=='undefined')PlannerMotion.spring(dialog,{y:20,scale:.99},390);
}
async function closeDialog(dialog){
  if(dialog.dataset.closing==='true')return;dialog.dataset.closing='true';
  await motion(dialog,[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(10px)'}],{duration:150});
  dialog.close();dialog.dataset.closing='false';
}
function confirmChoice(title,copy,label='Confirm',destructive=false){
  if(ui.busy)return Promise.resolve(false);
  return new Promise(resolve=>{const dialog=$('confirm-dialog');$('confirm-title').textContent=title;$('confirm-copy').textContent=copy;$('accept-confirm').textContent=label;$('accept-confirm').className='primary'+(destructive?' destructive':'');let settled=false;
    const finish=async value=>{if(settled)return;settled=true;await closeDialog(dialog);resolve(value);};
    $('cancel-confirm').onclick=()=>finish(false);$('accept-confirm').onclick=()=>finish(true);dialog.oncancel=e=>{e.preventDefault();finish(false);};dialog.showModal();if(typeof PlannerMotion!=='undefined')PlannerMotion.spring(dialog,{y:12,scale:.97},360);$('cancel-confirm').focus();
  });
}
function celebrate(g){clearTimeout(celebrationTimer);const box=$('celebration');const text=$('celebration-text');if(text)text.textContent=typeof g==='string'?g:g?`Goal complete: ${g.title}.`:'Goal complete.';box.hidden=false;if(typeof PlannerMotion!=='undefined')PlannerMotion.ripple(box);motion(box,[{opacity:0,translate:'0 14px',scale:.94},{opacity:1,translate:'0 0',scale:1}],{duration:340});celebrationTimer=setTimeout(()=>{box.hidden=true;},4000);}

function recurrenceLabel(t) {
  if(t.recurrence_type==='once')return 'One time';if(t.recurrence_type==='daily')return 'Daily';if(t.recurrence_type==='every_n_days')return `Every ${t.interval_days} days`;
  return 'Weekly: '+[...(t.days_of_week||[])].sort((a,b)=>a-b).map(d=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ');
}
function field(name,label,{type='text',value='',required=false,options=null,min=null,max=null,parent=null}={}) {
  const wrap=el('div','field'), id='field-'+name, lab=el('label','',label);lab.htmlFor=id;
  const input=el(options?'select':type==='textarea'?'textarea':'input');input.name=name;input.id=id;
  if(options)options.forEach(([v,text])=>{const o=el('option','',text);o.value=v;input.append(o);});else if(type==='textarea')input.rows=3;else input.type=type;
  input.value=value??'';input.required=required;if(min!==null)input.min=min;if(max!==null)input.max=max;
  if(type==='text')input.maxLength=300;if(type==='textarea')input.maxLength=5000;
  wrap.append(lab,input);(parent||$('editor-fields')).append(wrap);return input;
}
function openEditor(title,build,save) {
  if(ui.busy)return;dialogNext=null;$('editor-title').textContent=title;$('editor-fields').replaceChildren();$('editor-error').textContent='';$('save-editor').textContent='Save';dialogSave=save;build();showSheet($('editor-dialog'));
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
function taskDialog(g,t=null,{pickGoal=false}={}){
  openEditor(t?'Edit task':'New task',()=>{
    const fresh=!t;
    const title=field('title','Title',{value:t?.title,required:true});
    // New tasks: the essentials first; everything else under "More options" (still inside the form).
    let goalSelect=null;
    if(fresh&&pickGoal){const goals=db.data.goals.filter(x=>x.status==='active');goalSelect=field('goal_id','Goal',{required:true,options:goals.map(x=>[x.id,x.title]),value:g.id});}
    if(fresh){field('start_date','Date',{type:'date',value:today(),required:true});field('scheduled_time','Time (leave empty for all day)',{type:'time'});}
    let more=null;
    if(fresh){more=el('details','more-options');more.append(el('summary','','More options'));$('editor-fields').append(more);}
    const at=more?{parent:more}:{};
    field('description','Description (optional)',{type:'textarea',value:t?.description,...at});
    const milestoneOptions=goal=>[['','No milestone'],...goalMilestones(goal.id).map(m=>[m.id,m.title])];
    const milestone=field('milestone_id','Milestone',{value:t?.milestone_id,options:milestoneOptions(g),...at});
    // Changing the goal refreshes its milestones.
    if(goalSelect)goalSelect.onchange=()=>{const goal=goalById(goalSelect.value)||g;milestone.replaceChildren();milestoneOptions(goal).forEach(([v,text])=>{const o=el('option','',text);o.value=v;milestone.append(o);});milestone.value='';};
    const hasEnded=Boolean(t?.end_date&&t.end_date<today());
    if(hasEnded){$('editor-fields').append(el('p','muted','This schedule has ended and is kept for its history. Add a new task to plan more days.'));return;}
    const repeat=field('recurrence_type','Repeats',{value:t?.recurrence_type||'once',options:[['once','One time'],['daily','Daily'],['every_n_days','Every N days'],['weekly','Selected weekdays']],...at});
    const interval=field('interval_days','Repeat every how many days?',{type:'number',value:t?.interval_days||2,min:1,max:36600,...at});interval.step='1';
    const weekdayBox=el('fieldset','weekday-picker');weekdayBox.append(el('legend','','Weekdays'));['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach((n,i)=>{const lab=el('label'),cb=el('input');cb.type='checkbox';cb.name='weekday';cb.value=i;cb.checked=Boolean(t?.days_of_week?.includes(i));lab.append(cb,document.createTextNode(n));weekdayBox.append(lab);});(more||$('editor-fields')).append(weekdayBox);
    let endField;const toggle=()=>{interval.parentElement.hidden=repeat.value!=='every_n_days';weekdayBox.hidden=repeat.value!=='weekly';if(endField)endField.parentElement.hidden=repeat.value==='once';};repeat.onchange=toggle;
    endField=field('end_date','End date (optional)',{type:'date',value:t?.end_date,...at});
    if(!fresh)field('scheduled_time','Time (leave empty for all day)',{type:'time',value:t?.scheduled_time?.slice(0,5)});
    toggle();
    if(t){field('applies_from','Schedule changes apply from',{type:'date',value:today(),required:true,min:today()});$('editor-fields').append(el('p','muted',`${t.start_date<=today()?'Started':'Starts'} ${C.dateLabel(t.start_date,{year:'numeric'})}. Past days and anything you completed, skipped or moved by hand stay as they are. To move one date only, use Pick a Date in the task’s menu.`));}
    title.focus?.();
  },async v=>{
    const payload={title:validTitle(v.title),description:(v.description||'').trim()||null,milestone_id:v.milestone_id||null};
    if(t){
      let plan={kind:'none'};
      if(!(t.end_date&&t.end_date<today())){
        const next={recurrence_type:v.recurrence_type,interval_days:v.recurrence_type==='every_n_days'?Number(v.interval_days):null,days_of_week:v.recurrence_type==='weekly'?new FormData($('editor-form')).getAll('weekday').map(Number):null,end_date:v.end_date||null,scheduled_time:v.scheduled_time||null};
        plan=C.scheduleChange(t,next,v.applies_from||today(),db.data.task_occurrences,today());
      }
      if(plan.kind!=='none'&&!await confirmChoice('Change this schedule?',scheduleChangeText(t,plan,payload.title),'Change Schedule'))throw new Error('Schedule change cancelled. Nothing was saved.');
      if(plan.newTask)Object.assign(plan.newTask,payload);
      await db.update('tasks',t.id,payload);
      if(plan.kind!=='none')await db.changeSchedule(t,plan);
      ui.opened.add(g.id+':tasks');
    }else{
      const goal=(pickGoal&&goalById(v.goal_id))||g;
      if(pickGoal&&goal.status!=='active')throw new Error('That goal is no longer active. Choose another goal.');
      C.parseDate(v.start_date);if(v.end_date&&v.end_date<v.start_date)throw new Error('End date must be on or after the start date.');
      const task={...payload,goal_id:goal.id,recurrence_type:v.recurrence_type,start_date:v.start_date,end_date:v.recurrence_type==='once'?null:(v.end_date||null),scheduled_time:v.scheduled_time||null,interval_days:v.recurrence_type==='every_n_days'?Number(v.interval_days):null,days_of_week:v.recurrence_type==='weekly'?new FormData($('editor-form')).getAll('weekday').map(Number):null};
      C.recurrence(task,v.start_date);await db.insert('tasks',task);
      try{localStorage.setItem('gp-last-goal',goal.id);}catch{}
      ui.opened.add(goal.id+':tasks');
    }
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
    const choice=field('status','Result',{options:[['clean','Clean day: avoided it'],['difficult_day','Hard day: tough, but still avoided it'],['relapse','Slipped: it happened'],['missed','Missed check-in (past dates only)']]});
    const note=field('note','Reflection / trigger (optional)',{type:'textarea'});
    const fill=()=>{const record=db.data.avoidance_checkins.find(c=>c.goal_id===g.id&&c.checkin_date===input.value);choice.value=record?.status||initial||'clean';note.value=record?.note||'';};input.onchange=fill;fill();
  },v=>db.checkin(g,v.checkin_date,v.status,v.note));
}
function rescheduleDialog(o,t){
  openEditor('Reschedule · '+t.title,()=>{field('scheduled_date','New date',{type:'date',value:o.scheduled_date,required:true});field('scheduled_time','Time (leave empty for all day)',{type:'time',value:o.scheduled_time?.slice(0,5)});field('note','Note (optional)',{type:'textarea',value:o.note});$('editor-fields').append(el('p','muted','Only this occurrence moves. Its repeating schedule and history stay intact.'));},async v=>{
    C.parseDate(v.scheduled_date);const g=goalById(t.goal_id);if(C.pausedOn(v.scheduled_date,periodRows(g.id),db.timezone))throw new Error('Choose a date outside the goal’s paused days.');
    const patch={scheduled_date:v.scheduled_date,status:v.scheduled_date<today()?'missed':'pending',completed_at:null};
    if((v.scheduled_time||'')!==(o.scheduled_time||'').slice(0,5))patch.scheduled_time=v.scheduled_time||null;
    if(v.note.trim()!==(o.note||'').trim())patch.note=v.note.trim()||null;
    await db.update('task_occurrences',o.id,patch,o);
  });
}
async function transitionGoal(g,next){
  const text=next==='paused'?`Pause “${g.title}”? Tasks and check-in scoring stop during the pause. The pause date is excluded until you resume.`:next==='active'?`Resume “${g.title}” from today? Paused days stay excluded.`:next==='completed'?`Finish “${g.title}”? Future tasks and check-in scoring stop. Your history stays saved.`:`Archive “${g.title}”? Its history stays saved, and you can reactivate it later.`;
  if(await confirmChoice(next==='completed'?'Finish this goal?':'Change goal status?',text,next==='completed'?'Finish Goal':'Confirm')){const ok=await change(()=>db.transition(g.id,next),'Goal status updated.');if(ok&&next==='completed')celebrate(g);}
}
async function deleteGoal(g){if(await confirmChoice('Delete this goal?',`Permanently delete “${g.title}” and all its milestones, tasks, occurrence history, check-ins and pause history? There is no Undo. Archive keeps the history instead.`,'Delete Goal',true))await change(()=>db.remove('goals',g.id),'Goal deleted.');}
async function deleteMilestone(m){if(await confirmChoice('Delete this milestone?',`Delete “${m.title}”? Its tasks remain under the goal, without this milestone. There is no Undo.`,'Delete Milestone',true))await change(()=>db.remove('milestones',m.id),'Milestone deleted.');}
async function deleteTask(t){if(await confirmChoice('Delete this task?',`Permanently delete “${t.title}” and every occurrence, including completed and skipped history? There is no Undo.`,'Delete Task',true))await change(()=>db.remove('tasks',t.id),'Task deleted.');}

$('editor-form').addEventListener('submit',async event=>{
  event.preventDefault();if(dialogBusy)return;if(dialogNext){const next=dialogNext,v=values();dialogNext=null;$('editor-dialog').close();next(v);return;}dialogBusy=true;$('editor-error').textContent='';$('save-editor').disabled=true;$('save-editor').textContent='Saving…';
  let saved=false;
  // New goals, tasks, milestones and check-ins made in this form arrive with the same dot as Orion's changes.
  let fx=null;try{fx=typeof PlannerFx!=='undefined'&&PlannerFx.watch?PlannerFx.watch():null;}catch{fx=null;}
  try{await dialogSave(values());saved=true;await closeDialog($('editor-dialog'));setBusy(true);await refresh();if(fx){try{fx.play();}catch{}}status('Saved.');}
  catch(e){if(saved)status('Saved, but refreshing failed. Click Refresh. '+e.message,true);else $('editor-error').textContent=e.message;}
  finally{dialogBusy=false;$('save-editor').disabled=false;$('save-editor').textContent='Save';setBusy(false);if(!$('editor-dialog').open&&$('detail-dialog').open)$('close-detail').focus();}
});
$('close-editor').onclick=closeEditor;$('cancel-editor').onclick=closeEditor;$('editor-dialog').addEventListener('cancel',e=>{e.preventDefault();if(!dialogBusy)closeEditor();});
$('new-goal').onclick=()=>goalDialog();$('goal-filter').onchange=e=>{ui.filter=e.target.value;const before=typeof PlannerMotion!=='undefined'?PlannerMotion.capture():null;renderGoals();if(before)PlannerMotion.reflow(before);};
$('more-overdue').onclick=()=>{ui.overdue+=15;renderOverdue();};
$('overdue-review').onclick=()=>setPage('overdue');$('overdue-back').onclick=()=>leaveHashPage(()=>setPage('today'));
$('overdue-reschedule').onclick=()=>bulkOverdue('spread');$('overdue-reschedule-all').onclick=()=>bulkOverdue('spread');$('overdue-today-all').onclick=()=>bulkOverdue('today');$('overdue-skip-all').onclick=()=>bulkOverdue('skip');
$('refresh-button').onclick=()=>initialized?navigate(()=>{}):start();
$('view-tabs').querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>navigate(()=>{ui.view=b.dataset.view;ui.page=ui.view==='today'?'today':'calendar';ui.selected=ui.date;}));
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>setPage(b.dataset.page));
$('quick-task').onclick=newTask;$('view-all-goals').onclick=()=>setPage('goals');
$('close-detail').onclick=()=>{if(!ui.busy)closeDialog($('detail-dialog'));};
$('detail-dialog').addEventListener('cancel',e=>{e.preventDefault();if(!ui.busy)closeDialog($('detail-dialog'));});
$('detail-dialog').addEventListener('close',()=>{ui.detailGoal=null;});
$('previous-date').onclick=()=>navigate(()=>{ui.date=ui.view==='month'?C.shiftMonth(ui.date,-1):C.addDays(ui.date,ui.view==='week'?-7:-1);ui.selected=ui.date;});
$('next-date').onclick=()=>navigate(()=>{ui.date=ui.view==='month'?C.shiftMonth(ui.date,1):C.addDays(ui.date,ui.view==='week'?7:1);ui.selected=ui.date;});
$('jump-today').onclick=async()=>{await navigate(()=>{ui.date=today();ui.selected=ui.date;});if($('jump-today').hidden)$('next-date').focus?.();};
$('logout-button').onclick=async()=>{try{const {error}=await client.auth.signOut();if(error)throw error;location.replace(LOGIN_PAGE);}catch(e){status('Could not log out: '+e.message,true);}};
client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){$('planner').hidden=true;location.replace(LOGIN_PAGE);}});
async function start(){
  if(ui.busy)return;setBusy(true);$('startup-error').hidden=true;status('Opening your planner…');
  try{if(!await db.initialize()){location.replace(LOGIN_PAGE);return;}ui.date=ui.date||today();ui.selected=ui.selected||ui.date;const email=db.user.email||(db.user.is_anonymous&&db.user.new_email)||'',isGuest=Boolean(db.user.is_anonymous)&&!email;$('welcome-message').textContent=isGuest?'Profile and settings':email;$('settings-email').textContent=isGuest?'Guest account: not saved to an email yet.':email;$('settings-timezone').textContent=db.timezone;const displayName=db.user.user_metadata?.full_name||(isGuest?'Guest':email.split('@')[0])||'You';$('account-name').textContent=displayName;$('user-initial').textContent=displayName.slice(0,1).toUpperCase();if(typeof mobileAvatar!=='undefined')mobileAvatar.textContent=displayName.slice(0,1).toUpperCase();$('profile-button')?.setAttribute('aria-label',`Profile and settings: ${displayName}`);await refresh();$('planner').hidden=false;initialized=true;lastDay=today();status('');if(typeof window!=='undefined'&&typeof CustomEvent==='function')window.dispatchEvent(new CustomEvent('planner-ready',{detail:{user:db.user}}));if(typeof location!=='undefined'&&location.hash&&typeof setTimeout==='function')setTimeout(()=>routeFromHash(),0);}
  catch(e){$('startup-message').textContent=e.message;$('startup-error').hidden=false;$('planner').hidden=true;status('Could not open the planner.',true);}
  finally{setBusy(false);}
}
$('retry-button').onclick=start;
if(typeof window!=='undefined'&&window.addEventListener){window.addEventListener('offline',()=>status('You’re offline. Changes can’t be saved until you reconnect.',true));window.addEventListener('online',()=>status('Back online.'));}
let lastDay=null;
setInterval(()=>{if(!initialized||ui.busy||dialogBusy||$('editor-dialog').open||$('detail-dialog').open||$('confirm-dialog').open||document.hidden)return;const d=today();if(lastDay&&d!==lastDay)navigate(()=>{ui.date=d;ui.selected=d;});lastDay=d;},60000);
// Motion preference is device-local only. Account and planner data remain in Supabase.
try{$('reduce-motion').checked=localStorage.getItem('gp-reduce-motion')==='true';}catch{}
function applyMotionPreference(){document.documentElement.classList.toggle('reduce-motion',$('reduce-motion').checked);if(typeof PlannerMotion!=='undefined')PlannerMotion.sync();}
applyMotionPreference();$('reduce-motion').onchange=()=>{try{localStorage.setItem('gp-reduce-motion',String($('reduce-motion').checked));}catch{}applyMotionPreference();};
const mobileSettings=button('',()=>setPage('settings'));mobileSettings.dataset.page='settings';mobileSettings.setAttribute('aria-label','Profile and settings');mobileSettings.className='mobile-settings';const mobileAvatar=el('span','avatar tab-avatar',$('user-initial').textContent);mobileAvatar.setAttribute('aria-hidden','true');mobileSettings.append(mobileAvatar,el('span','nav-text','Profile'));document.querySelector('.main-nav').append(mobileSettings);
hydrateIcons();
function renderThemeChoice(){if(typeof window==='undefined'||!window.PlannerTheme)return;segmented($('theme-choice'),'data-theme-choice',window.PlannerTheme.get(),choice=>{window.PlannerTheme.set(choice);renderThemeChoice();renderSettings();});}
// Back from Assistant Changes returns to the Recent Assistant Changes section of Settings.
function backToHistorySection(fromHash=false){setPage('settings',{fromHash});ui.settingsSection='history';renderSettings();document.querySelector('.show-all-button')?.focus();}
// In-app back links use the browser's Back when we added the entry, so Forward still works afterwards.
function leaveHashPage(fallback){if(typeof history!=='undefined'&&history.state&&history.state.flowly&&history.length>1)history.back();else fallback();}
$('history-back').onclick=()=>leaveHashPage(()=>backToHistorySection());
if(typeof window!=='undefined'&&window.addEventListener)window.addEventListener('hashchange',()=>routeFromHash());
// The address decides the page: a page address opens that page; leaving one returns to where it belongs.
function routeFromHash(){if(!initialized||typeof location==='undefined')return;if(ui.busy){pendingRoute=true;return;}const dest=Object.keys(PAGE_HASH).find(p=>PAGE_HASH[p]===location.hash);if(dest){if(ui.page!==dest)setPage(dest,{fromHash:true});return;}if(ui.page==='history')backToHistorySection(true);else if(ui.page==='overdue')setPage('today',{fromHash:true});}
if(typeof matchMedia==='function'){const wideQuery=matchMedia('(min-width: 1024px)');wideQuery.addEventListener?.('change',()=>{if(!wideSettings())ui.settingsSection=null;renderSettings();});}
$('settings-back').onclick=()=>{ui.settingsSection=null;renderSettings();document.querySelector('.settings-link')?.focus();};
renderThemeChoice();
// ?tier=steady|building|restart previews a look on this device; ?tier=auto goes back to automatic.
try{const t=new URLSearchParams(location.search).get('tier');if(t){if(['steady','building','restart'].includes(t))localStorage.setItem(TIER_CHOICE,t);else localStorage.removeItem(TIER_CHOICE);}}catch{}
renderTierChoice();
document.addEventListener('click',event=>{document.querySelectorAll('.action-menu[open]').forEach(menu=>{if(!menu.contains(event.target))menu.open=false;});});
document.addEventListener('keydown',event=>{if(event.key==='Escape')document.querySelectorAll('.action-menu[open]').forEach(menu=>menu.open=false);});
// Later scripts subscribe to planner-ready, including Orion's account controls.
// A fast session can finish before those scripts have parsed.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
