// DOM simulation: executes real app.js without a browser or production credentials.
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const {setup}=require('./mock-api.cjs');
class Element {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.listeners={};this.dataset={};this.className='';this.value='';this.style={setProperty(name,value){this[name]=String(value);}};this._text='';this.parentElement=null;this.hidden=false;this.disabled=false;}
  append(...nodes){for(let n of nodes){if(typeof n==='string'){const e=new Element('#text');e.textContent=n;n=e;}n.parentElement=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children.forEach(n=>n.parentElement=null);this.children=[];this._text='';this.append(...nodes);}
  get textContent(){return this._text+this.children.map(n=>n.textContent).join('');} set textContent(v){this._text=String(v??'');this.children=[];}
  setAttribute(k,v){this.attributes[k]=String(v);if(k==='id')this.id=v;} getAttribute(k){return this.attributes[k];}
  get classList(){return{add:(c)=>{if(!this.className.split(' ').includes(c))this.className+=' '+c;},toggle:(c,on)=>{this.className=this.className.split(' ').filter(x=>x!==c).concat(on?[c]:[]).join(' ');}};}
  removeAttribute(k){delete this.attributes[k];}
  focus(){this.focused=true;}
  contains(n){return n===this||this.descendants().includes(n);}
  get isConnected(){return Boolean(this.parentElement)||this.tagName==='BODY';}
  get lastChild(){return this.children.at(-1)??null;}
  addEventListener(name,fn){(this.listeners[name]||=[]).push(fn);}
  async fire(name,extra={}){const event={target:this,currentTarget:this,preventDefault(){},...extra};if(this['on'+name])await this['on'+name](event);for(const fn of this.listeners[name]||[])await fn(event);}
  async click(){if(!this.disabled)await this.fire('click');}
  showModal(){this.open=true;} close(){this.open=false;for(const fn of this.listeners.close||[])fn();}
  descendants(){return this.children.flatMap(c=>[c,...c.descendants()]);}
  querySelectorAll(selector){return this.descendants().filter(n=>selector==='[data-view]'?Boolean(n.dataset.view):selector==='[data-page]'?Boolean(n.dataset.page):selector==='[data-icon]'?Boolean(n.dataset.icon):selector.startsWith('.')?n.className.split(' ').includes(selector.slice(1)):selector.startsWith('#')?n.id===selector.slice(1):selector==='button'?n.tagName==='BUTTON':n.tagName===selector.toUpperCase());}
  querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
async function createUI(preview=false,guest=false,tier=null,loading=false){
  const fixture=setup(),{client,date,uid}=fixture;
  // A guest (anonymous "Try it" account) has no email.
  if(guest)client.auth.getSession=async()=>({data:{session:{user:{id:uid,email:null,is_anonymous:true}}},error:null});client.tables.tasks[0].title='Review circuit notes';
  client.tables.goals.push({id:'g2',user_id:uid,status:'active',goal_type:'avoidance',title:'Avoid scrolling',start_date:date,created_at:new Date().toISOString()});
  client.auth.onAuthStateChange=()=>{};client.auth.signOut=async()=>({error:null});
  const body=new Element('body'), ids={};if(preview)body.dataset.preview='true';
  const html=fs.readFileSync(require('node:path').join(__dirname,'..','app.html'),'utf8');
  const idNames=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  for(const id of idNames){const e=new Element(id==='editor-form'?'form':id.includes('button')||['new-goal','save-editor','close-editor','cancel-editor'].includes(id)?'button':'div');e.id=id;ids[id]=e;body.append(e);}
  // Reparent form content so FormData sees it.
  for(const id of ['editor-fields','save-editor']){body.children=body.children.filter(e=>e!==ids[id]);ids['editor-form'].append(ids[id]);}
  // Day/Week/Month buttons live inside #view-tabs (the AI review has its own [data-view] buttons elsewhere).
  const tabs=['today','week','month'].map(view=>{const b=new Element('button');b.dataset.view=view;ids['view-tabs'].append(b);return b;});
  const nav=new Element('nav');nav.className='main-nav';body.append(nav);
  for(const page of ['today','calendar','goals','progress','settings']){const b=new Element('button');b.dataset.page=page;nav.append(b);}
  const document={body,documentElement:new Element('html'),hidden:false,addEventListener(){},querySelector:s=>body.querySelector(s),getElementById:id=>ids[id]||body.descendants().find(e=>e.id===id),createElement:t=>new Element(t),createTextNode:t=>{const e=new Element('#text');e.textContent=t;return e;},querySelectorAll:s=>body.querySelectorAll(s)};
  let domReady;
  if (loading) {
    document.readyState='loading';
    document.addEventListener=(name,fn,options)=>{
      if(name==='DOMContentLoaded') {
        assert.equal(options?.once,true);
        domReady=fn;
      }
    };
  }
  class MockFormData{
    constructor(form){this.fields=form.descendants().filter(n=>n.name&&['INPUT','SELECT','TEXTAREA'].includes(n.tagName)&&(!n.disabled)&&(n.type!=='checkbox'||n.checked));}
    *[Symbol.iterator](){for(const n of this.fields)yield[n.name,String(n.value)];}getAll(name){return this.fields.filter(n=>n.name===name).map(n=>String(n.value));}
  }
  const context=vm.createContext({document,console,Intl,Date,Map,Set,Array,Object,Number,String,Boolean,Math,Error,Promise,FormData:MockFormData,setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,supabase:{createClient:()=>client},SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',location:{replace(){}},confirm:()=>true,...(tier?{localStorage:{store:tier==='auto'?{}:{'flowly-tier-choice':tier},getItem(k){return this.store[k]??null;},setItem(k,v){this.store[k]=String(v);},removeItem(k){delete this.store[k];}}}:{})});
  for(const file of ['planner-core.js',...(tier?['planner-tier.js','planner-rank.js']:[]),preview?'preview-data.js':'planner-data.js','app.js'])vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8'),context,{filename:file});
  if(loading){
    // Simulate the following scripts registering before the parser finishes.
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(vm.runInContext('initialized',context),false);
    assert.equal(typeof domReady,'function');
    const events=[];
    context.CustomEvent=class {constructor(type,options){this.type=type; this.detail=options.detail;}};
    context.window={dispatchEvent:event=>events.push(event)};
    document.readyState='interactive';
    await domReady();
    assert.deepEqual(events.filter(e=>e.type==='planner-ready').map(e=>e.detail.user.id),[uid]);
  }
  for(let i=0;i<100;i++){if(vm.runInContext('initialized',context))break;await new Promise(r=>setTimeout(r,1));}
  assert.equal(vm.runInContext('initialized',context),true,ids['startup-message'].textContent);
  return{...fixture,context,document,ids,tabs,body};
}
test('a fast login waits for the Orion and account scripts before notifying them',async()=>{
  const u=await createUI(false,false,null,true);
  assert.equal(u.ids.planner.hidden,false);
});
test('app initializes and renders enabled Today, goal and check-in controls',async()=>{const u=await createUI();assert.equal(u.ids.planner.hidden,false);assert.match(u.ids['focus-checkins'].textContent,/Avoid scrolling/);const buttons=u.body.querySelectorAll('button');assert.ok(buttons.length>10);assert.equal(buttons.some(b=>b.disabled),false);});
test('month navigation renders 42 dates and selects a day',async()=>{const u=await createUI();await u.tabs[2].click();const cells=u.ids['calendar-grid'].querySelectorAll('.calendar-day');assert.equal(cells.length,42);await cells[5].click();assert.ok(u.ids['day-agenda'].querySelector('.agenda-heading'));});
test('goal edit keeps quotes and markup as literal text and saves',async()=>{const u=await createUI();u.client.tables.goals[0].title='Read "C" <basics>';await vm.runInContext('refresh()',u.context);vm.runInContext("goalDialog(goalById('g1'))",u.context);assert.equal(u.document.getElementById('field-title').value,'Read "C" <basics>');u.document.getElementById('field-title').value='Revised "title"';await u.ids['editor-form'].fire('submit');assert.equal(u.client.tables.goals[0].title,'Revised "title"');assert.equal(u.ids['editor-dialog'].open,false);});
test('create an avoidance check-in through real dialog code updates score',async()=>{const u=await createUI();vm.runInContext("checkinDialog(goalById('g2'),today(),'clean')",u.context);u.document.getElementById('field-note').value='A calm day';await u.ids['editor-form'].fire('submit');assert.equal(u.client.tables.avoidance_checkins.at(-1).status,'clean');assert.match(u.ids['goals-list'].textContent,/Consistency 52\/100/);});
test('rescheduling through dialog retains sequence number on refresh',async()=>{const u=await createUI();const original=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);vm.runInContext(`rescheduleDialog(db.data.task_occurrences.find(o=>o.id===${JSON.stringify(original.id)}),taskById('t1'))`,u.context);const newDate=require('../planner-core.js').addDays(u.date,3);u.document.getElementById('field-scheduled_date').value=newDate;await u.ids['editor-form'].fire('submit');const current=u.client.tables.task_occurrences.find(o=>o.id===original.id);assert.equal(current.scheduled_date,newDate);assert.equal(current.sequence_number,original.sequence_number);assert.equal(u.client.tables.task_occurrences.filter(o=>o.task_id==='t1'&&o.sequence_number===original.sequence_number).length,1);});

test('sidebar changes visible workspace and goal drawer retains milestone controls',async()=>{
  const u=await createUI();vm.runInContext("setPage('goals')",u.context);
  assert.equal(u.ids['planning-view'].hidden,true);assert.equal(u.ids['goals-view'].hidden,false);
  vm.runInContext("openGoal(goalById('g1'))",u.context);
  assert.equal(u.ids['detail-dialog'].open,true);assert.match(u.ids['detail-content'].textContent,/Milestones/);assert.match(u.ids['detail-content'].textContent,/Review circuit notes/);
  await u.ids['close-detail'].click();assert.equal(u.ids['detail-dialog'].open,false);assert.equal(vm.runInContext('ui.detailGoal',u.context),null);
});
test('completion saves before feedback and moves occurrence into completed group',async()=>{
  const u=await createUI(),occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  assert.equal(u.ids['day-summary'].style['--completed'], '0turn');
  const row=u.ids['day-agenda'].descendants().find(n=>n.dataset.occurrence===occ.id);
  await row.querySelector('.check-button').click();
  assert.equal(u.client.tables.task_occurrences.find(o=>o.id===occ.id).status,'completed');
  const total=u.client.tables.task_occurrences.filter(o=>o.scheduled_date===u.date).length;
  assert.equal(u.ids['day-summary'].style['--completed'], (1/total)+'turn');
  const done=u.ids['day-agenda'].querySelector('.completed-section');assert.ok(done);assert.match(done.textContent,/Completed \(1\)/);
  assert.equal(u.ids['day-summary'].textContent,'1 of 1 complete');
  await done.querySelector('.check-button').click();assert.equal(u.client.tables.task_occurrences.find(o=>o.id===occ.id).status,'pending');
});
test('failed completion preserves pending task, shows error and unlocks controls',async()=>{
  const u=await createUI(),occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  u.client.fail='task_occurrences';const row=u.ids['day-agenda'].descendants().find(n=>n.dataset.occurrence===occ.id);
  await row.querySelector('.check-button').click();
  assert.equal(u.client.tables.task_occurrences.find(o=>o.id===occ.id).status,'pending');assert.match(u.ids['page-status'].textContent,/Simulated database error/);
  assert.equal(row.querySelector('.check-button').className.includes('check-success'),false);assert.equal(u.ids['quick-task'].disabled,false);
});
test('timeline groups midnight and late tasks without duplicating occurrences',async()=>{
  const u=await createUI();const current=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);current.scheduled_time='00:30:00';
  u.client.tables.task_occurrences.push({...current,id:'late',sequence_number:999,scheduled_time:'23:45:00'});vm.runInContext("setDayLayout('timeline')",u.context);await vm.runInContext('refresh()',u.context);
  assert.equal(u.ids['day-agenda'].querySelectorAll('.timeline-hour').length,24);
  assert.equal(u.ids['day-agenda'].descendants().filter(n=>n.dataset.occurrence===current.id).length,1);
  assert.equal(u.ids['day-agenda'].descendants().filter(n=>n.dataset.occurrence==='late').length,1);
});
// New task composer (F7): one sheet. With several active goals it asks which goal (remembered); with one it doesn't ask.
test('new task with several goals asks which goal and saves to the chosen one',async()=>{
  const u=await createUI();await u.ids['quick-task'].click();assert.equal(u.ids['editor-title'].textContent,'New task');
  assert.equal(u.document.getElementById('field-goal_id').value,'g1');assert.ok(u.document.getElementById('field-recurrence_type'));
  u.document.getElementById('field-title').value='Stretch';u.document.getElementById('field-goal_id').value='g2';await u.ids['editor-form'].fire('submit');
  const task=u.client.tables.tasks.find(t=>t.title==='Stretch');assert.ok(task);assert.equal(task.goal_id,'g2');assert.equal(u.ids['editor-dialog'].open,false);
});
test('new task with one active goal does not ask for a goal',async()=>{
  const u=await createUI();u.client.tables.goals.find(g=>g.id==='g2').status='paused';await vm.runInContext('refresh()',u.context);
  await u.ids['quick-task'].click();assert.equal(u.ids['editor-title'].textContent,'New task');assert.equal(u.document.getElementById('field-goal_id'),undefined);
  u.document.getElementById('field-title').value='Read notes';await u.ids['editor-form'].fire('submit');assert.equal(u.client.tables.tasks.find(t=>t.title==='Read notes').goal_id,'g1');
});
test('new task with no active goal starts a new goal instead',async()=>{
  const u=await createUI();u.client.tables.goals.forEach(g=>{g.status='paused';});await vm.runInContext('refresh()',u.context);
  await u.ids['quick-task'].click();assert.equal(u.ids['editor-title'].textContent,'New goal');
});
test('a failed new task keeps the sheet open with the error and nothing saved',async()=>{
  const u=await createUI();const before=u.client.tables.tasks.length;await u.ids['quick-task'].click();u.document.getElementById('field-title').value='Will fail';
  u.client.fail='tasks';await u.ids['editor-form'].fire('submit');
  assert.equal(u.ids['editor-dialog'].open,true);assert.match(u.ids['editor-error'].textContent,/Simulated database error/);assert.equal(u.client.tables.tasks.length,before);
});
test('Add Task still works from a paused goal (only the quick-add picker is limited to active goals)',async()=>{
  const u=await createUI();u.client.tables.goals.find(g=>g.id==='g1').status='paused';await vm.runInContext('refresh()',u.context);
  vm.runInContext("taskDialog(goalById('g1'))",u.context);u.document.getElementById('field-title').value='Plan restart';await u.ids['editor-form'].fire('submit');
  assert.equal(u.client.tables.tasks.find(t=>t.title==='Plan restart')?.goal_id,'g1');
});
test('Progress Year counts only what its twelve month bars show',async()=>{
  const u=await createUI(),C=require('../planner-core.js');
  u.client.tables.tasks.push({id:'ty',user_id:u.uid,goal_id:'g1',status:'active',start_date:C.addDays(u.date,40),end_date:null,recurrence_type:'once',scheduled_time:null,title:'Year task'});
  [[-40,'y1'],[-200,'y2'],[-500,'y3']].forEach(([d,id],i)=>u.client.tables.task_occurrences.push({id,user_id:u.uid,task_id:'ty',scheduled_date:C.addDays(u.date,d),scheduled_time:null,status:'completed',sequence_number:300+i}));
  await vm.runInContext('refresh()',u.context);
  vm.runInContext("ui.progressRange='year';setPage('progress')",u.context);
  const bars=u.ids['progress-list'].descendants().filter(n=>n.className==='chart-bar');assert.equal(bars.length,12);
  const total=bars.reduce((sum,b)=>sum+Number((b.attributes['aria-label'].match(/: (\d+) task/)||[])[1]||0),0);
  const figure=Number(u.ids['progress-list'].descendants().find(n=>n.className==='stat-card').children[0].textContent);
  assert.equal(total,figure);assert.ok(figure>=2,'the two completions inside the year are counted');
});
// Overdue: only the last 7 days count; one row on Today; fixes for all of them at once, with Undo.
// A second daily task with 20 missed days (the first task adds 2 recent ones of its own: 9 recent, 13 older).
async function backlogUI(){const u=await createUI(),C=require('../planner-core.js');u.client.tables.tasks.push({id:'t9',user_id:u.uid,goal_id:'g1',status:'active',start_date:C.addDays(u.date,40),end_date:null,recurrence_type:'once',scheduled_time:null,title:'Backlog task'});for(let i=1;i<=20;i++)u.client.tables.task_occurrences.push({id:'b'+i,user_id:u.uid,task_id:'t9',scheduled_date:C.addDays(u.date,-i),scheduled_time:null,status:'missed',sequence_number:100+i});await vm.runInContext('refresh()',u.context);return u;}
test('only the last 7 days count as overdue; older ones are kept but not listed',async()=>{
  const u=await backlogUI();
  assert.equal(vm.runInContext('overdueRows().length',u.context),9);
  assert.equal(vm.runInContext('olderOverdueCount()',u.context),13);
  assert.equal(u.ids['overdue-panel'].hidden,false);assert.equal(u.ids['overdue-heading'].textContent,'Overdue · 9');
  assert.match(u.ids['overdue-older'].textContent,/13 older tasks/);
});
test('Reschedule All spreads overdue tasks from today, at most 3 a day, and Undo puts them back',async()=>{
  const u=await backlogUI();const ids=vm.runInContext('overdueRows().map(o=>o.id)',u.context);
  const before=ids.map(id=>({...u.client.tables.task_occurrences.find(o=>o.id===id)}));
  await vm.runInContext("bulkOverdue('spread')",u.context);
  const moved=ids.map(id=>u.client.tables.task_occurrences.find(o=>o.id===id));
  assert.ok(moved.every(o=>o.scheduled_date>=u.date&&o.status==='pending'));
  const perDay={};moved.forEach(o=>{perDay[o.scheduled_date]=(perDay[o.scheduled_date]||0)+1;});assert.ok(Object.values(perDay).every(n=>n<=3));
  assert.equal(vm.runInContext('overdueRows().length',u.context),0);assert.equal(u.ids['overdue-panel'].hidden,true);
  const undo=u.ids['page-status'].descendants().find(n=>n.tagName==='BUTTON'&&n.textContent==='Undo');assert.ok(undo,'receipt offers Undo');await undo.click();
  ids.forEach((id,i)=>{const o=u.client.tables.task_occurrences.find(x=>x.id===id);assert.equal(o.scheduled_date,before[i].scheduled_date);});
  assert.equal(vm.runInContext('overdueRows().length',u.context),9);
});
test('Skip All asks first, then skips only the recent overdue tasks',async()=>{
  const u=await backlogUI();const ids=vm.runInContext('overdueRows().map(o=>o.id)',u.context);
  const pending=vm.runInContext("bulkOverdue('skip')",u.context);for(let i=0;i<100&&!u.ids['confirm-dialog'].open;i++)await new Promise(r=>setTimeout(r,1));assert.equal(u.ids['confirm-dialog'].open,true);
  await u.ids['accept-confirm'].click();await pending;
  assert.ok(ids.every(id=>u.client.tables.task_occurrences.find(o=>o.id===id).status==='skipped'));
  assert.equal(vm.runInContext('olderOverdueCount()',u.context),13,'older tasks are untouched');
});
test('bulk actions leave a task changed elsewhere alone, and report it',async()=>{
  const u=await backlogUI();let first=true;
  u.client.beforeUpdate=(table,rows)=>{if(first&&table==='task_occurrences'){first=false;const other=rows.find(o=>o.id==='b2');other.status='completed';}};
  await vm.runInContext("bulkOverdue('today')",u.context);
  assert.equal(u.client.tables.task_occurrences.find(o=>o.id==='b2').status,'completed','the change made elsewhere is kept');
  assert.match(u.ids['page-status'].textContent,/changed elsewhere/);
});
test('a failure midway still offers Undo for what was saved, and Undo restores exactly those',async()=>{
  const u=await backlogUI();const ids=vm.runInContext('overdueRows().map(o=>o.id)',u.context);const before=new Map(ids.map(id=>[id,u.client.tables.task_occurrences.find(o=>o.id===id).scheduled_date]));
  let writes=0;u.client.beforeUpdate=()=>{if(++writes===3)u.client.fail='task_occurrences';};
  await vm.runInContext("bulkOverdue('today')",u.context);
  assert.match(u.ids['page-status'].textContent,/before an error/);
  u.client.fail=null;u.client.beforeUpdate=null;
  const undo=u.ids['page-status'].descendants().find(n=>n.tagName==='BUTTON'&&n.textContent==='Undo');assert.ok(undo,'Undo is offered for the saved part');
  await undo.click();
  ids.forEach(id=>assert.equal(u.client.tables.task_occurrences.find(o=>o.id===id).scheduled_date,before.get(id)));
});
test('Undo after a bulk move keeps a time that was edited elsewhere meanwhile',async()=>{
  const u=await backlogUI();await vm.runInContext("bulkOverdue('today')",u.context);
  u.client.tables.task_occurrences.find(o=>o.id==='b1').scheduled_time='19:30:00';
  const undo=u.ids['page-status'].descendants().find(n=>n.tagName==='BUTTON'&&n.textContent==='Undo');await undo.click();
  const row=u.client.tables.task_occurrences.find(o=>o.id==='b1');assert.equal(row.scheduled_time,'19:30:00');assert.notEqual(row.scheduled_date,u.date,'its date is put back');
});
test('the address decides the page: going from Assistant Changes to #overdue opens Overdue',async()=>{
  const u=await createUI();u.context.location.hash='#assistant-changes';vm.runInContext('routeFromHash()',u.context);
  assert.equal(vm.runInContext('ui.page',u.context),'history');
  u.context.location.hash='#overdue';vm.runInContext('routeFromHash()',u.context);
  assert.equal(vm.runInContext('ui.page',u.context),'overdue');
  u.context.location.hash='';vm.runInContext('routeFromHash()',u.context);
  assert.equal(vm.runInContext('ui.page',u.context),'today');
});
// Quick reschedule (F5) from a task's menu.
test('Move to Tomorrow moves only that day and keeps it pending',async()=>{
  const u=await createUI(),occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  const row=u.ids['day-agenda'].descendants().find(n=>n.dataset.occurrence===occ.id);
  const move=row.descendants().find(n=>n.tagName==='BUTTON'&&n.textContent==='Move to Tomorrow');assert.ok(move,'menu offers Move to Tomorrow');
  await move.click();const moved=u.client.tables.task_occurrences.find(o=>o.id===occ.id);
  assert.equal(moved.scheduled_date,require('../planner-core.js').addDays(u.date,1));assert.equal(moved.status,'pending');
});
test('canceling styled deletion confirmation leaves data and goal drawer intact',async()=>{
  const u=await createUI();vm.runInContext("openGoal(goalById('g1'))",u.context);
  const pending=vm.runInContext("deleteGoal(goalById('g1'))",u.context);assert.equal(u.ids['confirm-dialog'].open,true);
  await u.ids['cancel-confirm'].click();await pending;
  assert.ok(u.client.tables.goals.find(g=>g.id==='g1'));assert.equal(u.ids['detail-dialog'].open,true);assert.equal(u.ids['confirm-dialog'].open,false);
});
test('reduced motion suppresses animation API while keeping actions available',async()=>{
  const u=await createUI();u.ids['reduce-motion'].checked=true;await u.ids['reduce-motion'].fire('change');
  u.context.animationCalls=0;await vm.runInContext("motion({animate(){animationCalls++;return{finished:Promise.resolve()}}},[{opacity:0},{opacity:1}])",u.context);
  assert.equal(u.context.animationCalls,0);assert.match(u.document.documentElement.className,/reduce-motion/);
});

// The downloadable demo uses the real app with a disconnected in-memory adapter.
test('sample preview initializes without Supabase and supports complete/undo',async()=>{
  const u=await createUI(true);assert.equal(u.ids['account-name'].textContent,'Alex');
  const rows=u.ids['day-agenda'].querySelectorAll('.agenda-row');assert.equal(rows.length,4);
  await rows[0].querySelector('.check-button').click();assert.equal(u.ids['day-summary'].textContent,'1 of 4 complete');
  await u.ids['day-agenda'].querySelector('.completed-section').querySelector('.check-button').click();
  assert.equal(u.ids['day-summary'].textContent,'0 of 4 complete');
  assert.equal(vm.runInContext('LOGIN_PAGE',u.context),'preview-login.html');
});

test('a guest account opens the planner with one Guest label and a settings link',async()=>{
  const u=await createUI(false,true);
  assert.equal(u.ids.planner.hidden,false);
  assert.equal(u.ids['account-name'].textContent,'Guest');
  assert.equal(u.ids['welcome-message'].textContent,'Profile and settings');
  assert.match(u.ids['settings-email'].textContent,/Guest account/);
});

// ---------- Today adapts to how the person has been doing ----------
const tierCard=u=>u.ids['tier-card'],cardButton=(u,text)=>tierCard(u).querySelectorAll('button').find(b=>b.textContent.includes(text));
test('without the tier rules loaded (the preview) Today is unchanged and the card stays hidden',async()=>{const u=await createUI();assert.equal(tierCard(u).hidden,true);assert.equal(u.ids['planning-view'].getAttribute('data-look'),undefined);});
test('each look draws its own card, only on Today',async()=>{
  const steady=await createUI(false,false,'steady');assert.equal(tierCard(steady).hidden,false);assert.equal(steady.ids['planning-view'].getAttribute('data-look'),'steady');assert.match(tierCard(steady).textContent,/(days in a row|Going pretty well)\./);
  const building=await createUI(false,false,'building');assert.match(tierCard(building).textContent,/Patchy, but moving\./);assert.ok(tierCard(building).querySelector('.tier-chart'));assert.equal(tierCard(building).querySelectorAll('.tier-col').length,7);
  const calm=await createUI(false,false,'restart');assert.equal(calm.ids['planning-view'].getAttribute('data-look'),'restart');assert.equal(calm.ids['planning-view'].getAttribute('data-plan'),'closed');assert.match(tierCard(calm).textContent,/That happens\. Here’s today\./);
  // Other pages and other days are never restyled.
  vm.runInContext("setPage('goals')",calm.context);assert.equal(tierCard(calm).hidden,true);assert.equal(calm.ids['planning-view'].getAttribute('data-look'),undefined);
  vm.runInContext("setPage('calendar')",calm.context);assert.equal(tierCard(calm).hidden,true);assert.equal(calm.ids['planning-view'].getAttribute('data-plan'),undefined);
  vm.runInContext("setPage('today')",calm.context);assert.equal(tierCard(calm).hidden,false);
});
test('automatic: a brand-new account gets the gentle start, and the look is kept for the day',async()=>{
  const u=await createUI(false,false,'auto');assert.equal(vm.runInContext('tierInfo.tier',u.context),'new');assert.equal(u.ids['planning-view'].getAttribute('data-look'),'restart');assert.match(tierCard(u).textContent,/Welcome\. One thing first\./);
  assert.deepEqual(JSON.parse(vm.runInContext("localStorage.getItem('flowly-tier:user1')",u.context)),{date:u.date,tier:'new'});
});
test('fresh start: one tap saves a clean check-in, the next thing is offered, and nothing is completed by starting',async()=>{
  const u=await createUI(false,false,'restart');
  // The check-in comes first, with the honest alternatives beside it.
  assert.match(tierCard(u).textContent,/Avoid scrolling/);assert.ok(cardButton(u,'It was hard'));assert.ok(cardButton(u,'I slipped'));
  await cardButton(u,'I stayed on track today').click();
  assert.equal(u.client.tables.avoidance_checkins.at(-1).status,'clean');assert.equal(u.client.tables.avoidance_checkins.at(-1).checkin_date,u.date);
  // Then today's pending task, as one small thing.
  assert.match(tierCard(u).textContent,/Review circuit notes/);
  const occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  await cardButton(u,'Mark It Done').click();assert.equal(u.client.tables.task_occurrences.find(o=>o.id===occ.id).status,'completed');
  assert.match(tierCard(u).textContent,/That’s today handled\./);assert.match(tierCard(u).textContent,/1 task done today · checked in/);
});
test('fresh start: "I slipped" opens the normal check-in form and is thanked, not congratulated',async()=>{
  const u=await createUI(false,false,'restart');
  await cardButton(u,'I slipped').click();assert.equal(u.ids['editor-dialog'].open,true);assert.equal(u.document.getElementById('field-status').value,'relapse');
  await u.ids['editor-form'].fire('submit');assert.equal(u.client.tables.avoidance_checkins.at(-1).status,'relapse');
  u.client.tables.task_occurrences.filter(o=>o.scheduled_date===u.date).forEach(o=>{o.status='skipped';});await vm.runInContext('refresh()',u.context);
  assert.match(tierCard(u).textContent,/Logged\. That took honesty\./);assert.doesNotMatch(tierCard(u).textContent,/Well done/);
});
test('fresh start: an earlier task is only moved to today by "Start With This", and earlier tasks stay reachable',async()=>{
  const u=await createUI(false,false,'restart'),C2=require('../planner-core.js');
  u.client.tables.goals=u.client.tables.goals.filter(g=>g.id!=='g2'); // no check-in due
  u.client.tables.task_occurrences.filter(o=>o.scheduled_date===u.date).forEach(o=>{o.status='skipped';});
  await vm.runInContext('refresh()',u.context);
  const old=u.client.tables.task_occurrences.find(o=>o.scheduled_date===C2.addDays(u.date,-1));assert.equal(old.status,'missed');
  assert.ok(cardButton(u,'Earlier Tasks'));
  await cardButton(u,'Start With This').click();
  const moved=u.client.tables.task_occurrences.find(o=>o.id===old.id);assert.equal(moved.scheduled_date,u.date);assert.equal(moved.status,'pending');assert.equal(moved.completed_at,null);
  assert.ok(cardButton(u,'Mark It Done'));
  // The full plan is one tap away.
  await cardButton(u,'Show Today’s Full Plan').click();assert.equal(u.ids['planning-view'].getAttribute('data-plan'),'open');assert.equal(cardButton(u,'Hide Today’s Full Plan').getAttribute('aria-expanded'),'true');
  await cardButton(u,'Earlier Tasks').click();assert.equal(u.ids['overdue-view'].hidden,false);
});
test('quiet saves: no toasts, the effect hook runs after the redraw, and it can never fail a saved change',async()=>{
  const u=await createUI(),occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  u.context.seen=[];
  const save=`()=>db.update('task_occurrences',${JSON.stringify(occ.id)},{status:'completed',completed_at:new Date().toISOString()})`;
  // Shown by the effect: the success text is for screen readers only, and "Saving…" never appears.
  assert.equal(await vm.runInContext(`change(${save},'Applied.',null,{quiet:true,afterRender:()=>{seen.push(document.getElementById('day-summary').textContent+'|'+document.getElementById('page-status').textContent);return true;}})`,u.context),true);
  assert.deepEqual(Array.from(vm.runInContext('seen',u.context)),['1 of 1 complete|']);assert.equal(u.ids['page-status'].textContent,'Applied.');assert.equal(u.ids['page-status'].className,'muted is-quiet');
  // Nothing to show (returns false) or an effect that throws: the normal toast appears and the change still counts as saved.
  assert.equal(await vm.runInContext(`change(${save},'Applied.',null,{quiet:true,afterRender:()=>false})`,u.context),true);assert.equal(u.ids['page-status'].className,'muted');
  assert.equal(await vm.runInContext(`change(${save},'Applied.',null,{quiet:true,afterRender:()=>{throw new Error('effect broke');}})`,u.context),true);assert.equal(u.ids['page-status'].className,'muted');assert.equal(u.ids['page-status'].textContent,'Applied.');
  // A failed save shows its error as usual and never runs the hook; a busy planner refuses the change.
  u.client.fail='task_occurrences';assert.equal(await vm.runInContext(`change(${save},'Applied.',null,{quiet:true,afterRender:()=>{seen.push('ran');}})`,u.context),undefined);
  assert.equal(u.ids['page-status'].className,'error');assert.equal(vm.runInContext('seen.length',u.context),1);u.client.fail=null;
  vm.runInContext('setBusy(true)',u.context);assert.equal(await vm.runInContext(`change(${save},'Applied.',null,{quiet:true,afterRender:()=>{seen.push('ran');}})`,u.context),undefined);assert.equal(vm.runInContext('seen.length',u.context),1);vm.runInContext('setBusy(false)',u.context);
});
test('overdue: older tasks are never called "all caught up" and can be listed',async()=>{
  const u=await createUI(),C2=require('../planner-core.js');
  // One missed task from ten days ago; the recent one was skipped on purpose.
  const past=u.client.tables.task_occurrences.filter(o=>o.scheduled_date<u.date).sort((a,b)=>a.scheduled_date.localeCompare(b.scheduled_date));
  assert.equal(past.length,2);past[0].scheduled_date=C2.addDays(u.date,-10);past[0].status='missed';past[1].status='skipped';await vm.runInContext('refresh()',u.context);
  assert.match(u.ids['overdue-intro'].textContent,/Nothing from the last 7 days\. \d+ older tasks? (is|are) still open\./);assert.equal(u.ids['overdue-list'].hidden,true);
  await u.ids['overdue-older'].querySelector('button').click();assert.equal(u.ids['overdue-list'].hidden,false);assert.ok(u.ids['overdue-list'].querySelectorAll('.agenda-row').length>=1);
});
test('week strip: every day carries its date, and a fully finished day is marked',async()=>{
  const u=await createUI(),occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  const dayButtons=()=>u.ids['calendar-grid'].querySelector('.week-strip').children;
  assert.equal(dayButtons().filter(b=>/^\d{4}-\d{2}-\d{2}$/.test(b.dataset.date)).length,7);
  occ.status='completed';await vm.runInContext('refresh()',u.context);
  assert.match(dayButtons().find(b=>b.dataset.date===u.date).querySelector('.date-dot').className,/all-done/);
});

test('moving or skipping one task offers Undo, which puts back exactly what was there',async()=>{
  const u=await createUI(),C2=require('../planner-core.js');
  const id=u.client.tables.task_occurrences.find(o=>o.scheduled_date===C2.addDays(u.date,-1)).id,now=()=>u.client.tables.task_occurrences.find(o=>o.id===id);
  const before={...now()};assert.equal(before.status,'missed');
  for(const fields of [{scheduled_date:C2.addDays(u.date,3),status:'pending',completed_at:null},{status:'skipped',completed_at:null}]){
    assert.equal(await vm.runInContext(`withUndo(db.data.task_occurrences.find(o=>o.id===${JSON.stringify(id)}),${JSON.stringify(fields)},'Changed.')`,u.context),true);
    assert.equal(now().status,fields.status);
    const undo=u.ids['page-status'].querySelector('button');assert.equal(undo.textContent,'Undo');await undo.click();
    assert.equal(now().status,'missed');assert.equal(now().scheduled_date,before.scheduled_date);
  }
});

test('a stale move or Undo refreshes once and never offers to retry the stale change',async()=>{
  const u=await createUI(),date=u.date;
  const live=u.client.tables.task_occurrences.find(o=>o.scheduled_date===date);
  const id=JSON.stringify(live.id),value=()=>vm.runInContext(`db.data.task_occurrences.find(o=>o.id===${id}).status`,u.context);
  const move=()=>vm.runInContext(`withUndo(db.data.task_occurrences.find(o=>o.id===${id}),{scheduled_date:C.addDays(today(),1),status:'pending',completed_at:null},'Moved.')`,u.context);
  live.status='completed';live.completed_at=date+'T10:00:00Z';
  await move();
  assert.equal(value(),'completed');assert.equal(live.scheduled_date,date);
  assert.match(u.ids['page-status'].textContent,/changed elsewhere/);
  assert.doesNotMatch(u.ids['page-status'].textContent,/Try Again|Undo/);
  live.status='pending';live.completed_at=null;
  await vm.runInContext('refresh()',u.context);assert.equal(await move(),true);
  const moved=live.scheduled_date;
  live.status='completed';live.completed_at=date+'T11:00:00Z';
  await u.ids['page-status'].querySelector('button').click();
  assert.equal(live.scheduled_date,moved);assert.equal(value(),'completed');
  assert.equal(live.completed_at,date+'T11:00:00Z');
  assert.match(u.ids['page-status'].textContent,/changed elsewhere/);
  assert.equal(vm.runInContext('ui.busy',u.context),false);
});
test('past flowers retain finished tasks and inactive check-ins without counting pauses or future placeholders',async()=>{
  const u=await createUI(),C=require('../planner-core.js'),day=C.addDays(u.date,-1);
  const tables=u.client.tables;
  tables.goals[1].start_date=day;
  tables.avoidance_checkins.push({id:'old-answer',goal_id:'g2',user_id:u.uid,checkin_date:day,status:'difficult_day'});
  const task=tables.task_occurrences.find(o=>o.scheduled_date===day);
  Object.assign(task,{status:'completed',completed_at:day+'T12:00:00Z'});
  const tally=async()=>{await vm.runInContext('refresh()',u.context);return {...vm.runInContext(`dayTally('${day}')`,u.context)};};
  assert.deepEqual(await tally(),{done:2,total:2});
  for(const g of tables.goals){
    g.status='completed';
    tables.goal_pause_periods.push({id:'p'+g.id,goal_id:g.id,user_id:u.uid,paused_at:u.date,resumed_at:null});
  }
  assert.deepEqual(await tally(),{done:2,total:2});
  assert.deepEqual({...vm.runInContext('dayTally(today())',u.context)},{done:0,total:0});
  vm.runInContext(`ui.date='${day}';ui.selected=ui.date;render()`,u.context);
  assert.match(u.ids['day-agenda'].textContent,/History/);
  assert.match(u.ids['day-agenda'].textContent,/Review circuit notes/);
  assert.match(u.ids['day-agenda'].textContent,/Hard day/);
  assert.equal(u.ids['day-agenda'].querySelector('.check-button'),null);
  tables.goal_pause_periods.find(p=>p.goal_id==='g2').paused_at=day;
  assert.deepEqual(await tally(),{done:1,total:1});
  Object.assign(tables.task_occurrences.find(o=>o.id===task.id),{status:'pending',completed_at:null});
  // A pending placeholder is not an answer. On refresh the real reconciler
  // correctly marks this pre-pause day missed, and the pause day is excluded.
  await vm.runInContext('db.read()',u.context);
  assert.deepEqual({...vm.runInContext(`dayTally('${day}')`,u.context)},{done:0,total:0});
  assert.deepEqual(await tally(),{done:0,total:1});
  assert.equal(tables.task_occurrences.find(o=>o.id===task.id).status,'missed');
  tables.goal_pause_periods.find(p=>p.goal_id==='g1').paused_at=day;
  assert.deepEqual(await tally(),{done:0,total:0});
});
test('editing a day saved as missed keeps that answer selected',async()=>{
  const u=await createUI();
  vm.runInContext("checkinDialog(goalById('g2'),C.addDays(today(),-1))",u.context);
  const options=u.document.getElementById('field-status').children.map(o=>o.value);
  assert.deepEqual(options,['clean','difficult_day','relapse','missed']);
});

// ---------- Points and rank ----------
test('points: the counter shows the total, a completed task adds 10 and says so, undoing takes them back',async()=>{
  const u=await createUI(false,false,'building'),chip=u.ids['rank-chip'];
  assert.equal(chip.hidden,false);assert.equal(chip.textContent,'0');assert.equal(chip.dataset.rank,'starter');assert.match(chip.getAttribute('aria-label'),/^Starter, 0 points\. 100 to Mover\./);
  const occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  const row=u.ids['day-agenda'].descendants().find(n=>n.dataset.occurrence===occ.id);
  await row.querySelector('.check-button').click();
  assert.equal(chip.textContent,'10');assert.match(u.ids['page-status'].textContent,/^Completed: Review circuit notes · \+10 points/);
  await u.ids['day-agenda'].querySelector('.completed-section').querySelector('.check-button').click();
  assert.equal(chip.textContent,'0');
  // The Progress page explains the rank and the ladder.
  vm.runInContext("setPage('progress')",u.context);
  const card=u.ids['progress-list'].querySelector('.rank-card');assert.ok(card);assert.match(card.textContent,/Starter/);assert.match(card.textContent,/100 more to reach Mover\./);assert.equal(card.querySelectorAll('.rank-step').length,7);
});
test('points: reaching a new rank is announced, and without the rules loaded the counter stays hidden',async()=>{
  const u=await createUI(false,false,'building');
  // 9 tasks already done (90 points); one more reaches Mover.
  const C2=require('../planner-core.js');for(let i=0;i<9;i++)u.client.tables.task_occurrences.push({id:'old'+i,user_id:u.uid,task_id:'t1',sequence_number:1000+i,scheduled_date:C2.addDays(u.date,-30-i),status:'completed',completed_at:new Date().toISOString()});
  await vm.runInContext('refresh()',u.context);assert.equal(u.ids['rank-chip'].textContent,'90');
  const occ=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);
  await u.ids['day-agenda'].descendants().find(n=>n.dataset.occurrence===occ.id).querySelector('.check-button').click();
  assert.equal(u.ids['rank-chip'].textContent,'100');assert.equal(u.ids['rank-chip'].dataset.rank,'mover');
  const up=u.document.getElementById('rank-up');assert.ok(up);assert.equal(up.hidden,false);assert.equal(up.dataset.rank,'mover');assert.equal(up.getAttribute('role'),'status');assert.match(up.textContent,/New rank.*Mover.*100 points\. Next: Builder at 300\./);
  assert.equal(up.lastChild.getAttribute('aria-label'),'Close');
  // The profile picture carries the new rank's badge, and the Progress ladder marks it.
  assert.equal(u.ids['user-initial'].querySelector('.rank-badge').dataset.rank,'mover');
  vm.runInContext("setPage('progress')",u.context);const card=u.ids['progress-list'].querySelector('.rank-card');assert.equal(card.dataset.rank,'mover');assert.ok(card.querySelector('.rank-medal'));
  await Promise.resolve();
  assert.equal(up.hidden,true,'switching pages clears the celebration');
  const plain=await createUI();assert.equal(plain.ids['rank-chip'].hidden,true);
});
