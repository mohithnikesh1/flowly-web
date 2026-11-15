// DOM simulation: executes real app.js without a browser or production credentials.
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const {setup}=require('./mock-api.cjs');
class Element {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.listeners={};this.dataset={};this.className='';this.value='';this.style={};this._text='';this.parentElement=null;this.hidden=false;this.disabled=false;}
  append(...nodes){for(let n of nodes){if(typeof n==='string'){const e=new Element('#text');e.textContent=n;n=e;}n.parentElement=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children.forEach(n=>n.parentElement=null);this.children=[];this._text='';this.append(...nodes);}
  get textContent(){return this._text+this.children.map(n=>n.textContent).join('');} set textContent(v){this._text=String(v??'');this.children=[];}
  setAttribute(k,v){this.attributes[k]=String(v);if(k==='id')this.id=v;} getAttribute(k){return this.attributes[k];}
  get classList(){return{add:(c)=>{if(!this.className.split(' ').includes(c))this.className+=' '+c;},toggle:(c,on)=>{this.className=this.className.split(' ').filter(x=>x!==c).concat(on?[c]:[]).join(' ');}};}
  removeAttribute(k){delete this.attributes[k];}
  focus(){this.focused=true;}
  contains(n){return n===this||this.descendants().includes(n);}
  get isConnected(){return Boolean(this.parentElement)||this.tagName==='BODY';}
  addEventListener(name,fn){(this.listeners[name]||=[]).push(fn);}
  async fire(name,extra={}){const event={target:this,currentTarget:this,preventDefault(){},...extra};if(this['on'+name])await this['on'+name](event);for(const fn of this.listeners[name]||[])await fn(event);}
  async click(){if(!this.disabled)await this.fire('click');}
  showModal(){this.open=true;} close(){this.open=false;for(const fn of this.listeners.close||[])fn();}
  descendants(){return this.children.flatMap(c=>[c,...c.descendants()]);}
  querySelectorAll(selector){return this.descendants().filter(n=>selector==='[data-view]'?Boolean(n.dataset.view):selector==='[data-page]'?Boolean(n.dataset.page):selector==='[data-icon]'?Boolean(n.dataset.icon):selector.startsWith('.')?n.className.split(' ').includes(selector.slice(1)):selector.startsWith('#')?n.id===selector.slice(1):selector==='button'?n.tagName==='BUTTON':n.tagName===selector.toUpperCase());}
  querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
async function createUI(preview=false,guest=false){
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
  const tabs=['today','week','month'].map(view=>{const b=new Element('button');b.dataset.view=view;body.append(b);return b;});
  const nav=new Element('nav');nav.className='main-nav';body.append(nav);
  for(const page of ['today','calendar','goals','progress','settings']){const b=new Element('button');b.dataset.page=page;nav.append(b);}
  const document={body,documentElement:new Element('html'),hidden:false,addEventListener(){},querySelector:s=>body.querySelector(s),getElementById:id=>ids[id]||body.descendants().find(e=>e.id===id),createElement:t=>new Element(t),createTextNode:t=>{const e=new Element('#text');e.textContent=t;return e;},querySelectorAll:s=>body.querySelectorAll(s)};
  class MockFormData{
    constructor(form){this.fields=form.descendants().filter(n=>n.name&&['INPUT','SELECT','TEXTAREA'].includes(n.tagName)&&(!n.disabled)&&(n.type!=='checkbox'||n.checked));}
    *[Symbol.iterator](){for(const n of this.fields)yield[n.name,String(n.value)];}getAll(name){return this.fields.filter(n=>n.name===name).map(n=>String(n.value));}
  }
  const context=vm.createContext({document,console,Intl,Date,Map,Set,Array,Object,Number,String,Boolean,Math,Error,Promise,FormData:MockFormData,setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,supabase:{createClient:()=>client},SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',location:{replace(){}},confirm:()=>true});
  for(const file of ['planner-core.js',preview?'preview-data.js':'planner-data.js','app.js'])vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8'),context,{filename:file});
  for(let i=0;i<100;i++){if(vm.runInContext('initialized',context))break;await new Promise(r=>setTimeout(r,1));}
  assert.equal(vm.runInContext('initialized',context),true,ids['startup-message'].textContent);
  return{...fixture,context,document,ids,tabs,body};
}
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
  const row=u.ids['day-agenda'].descendants().find(n=>n.dataset.occurrence===occ.id);
  await row.querySelector('.check-button').click();
  assert.equal(u.client.tables.task_occurrences.find(o=>o.id===occ.id).status,'completed');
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
  u.client.tables.task_occurrences.push({...current,id:'late',sequence_number:999,scheduled_time:'23:45:00'});await vm.runInContext('refresh()',u.context);
  assert.equal(u.ids['day-agenda'].querySelectorAll('.timeline-hour').length,24);
  assert.equal(u.ids['day-agenda'].descendants().filter(n=>n.dataset.occurrence===current.id).length,1);
  assert.equal(u.ids['day-agenda'].descendants().filter(n=>n.dataset.occurrence==='late').length,1);
});
test('quick add chooses an active goal then opens its task form',async()=>{
  const u=await createUI();await u.ids['quick-task'].click();assert.equal(u.ids['editor-title'].textContent,'Add a task');
  u.document.getElementById('field-goal_id').value='g2';await u.ids['editor-form'].fire('submit');
  assert.equal(u.ids['editor-title'].textContent,'New task');assert.ok(u.document.getElementById('field-recurrence_type'));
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
  const u=await createUI(true);assert.match(u.ids['account-name'].textContent,/Mohith/);
  const rows=u.ids['day-agenda'].querySelectorAll('.agenda-row');assert.equal(rows.length,4);
  await rows[0].querySelector('.check-button').click();assert.equal(u.ids['day-summary'].textContent,'1 of 4 complete');
  await u.ids['day-agenda'].querySelector('.completed-section').querySelector('.check-button').click();
  assert.equal(u.ids['day-summary'].textContent,'0 of 4 complete');
  assert.equal(vm.runInContext('LOGIN_PAGE',u.context),'preview-login.html');
});

test('a guest account (no email) opens the planner and is shown as Guest',async()=>{const u=await createUI(false,true);assert.equal(u.ids.planner.hidden,false);assert.equal(u.ids['account-name'].textContent,'Guest');assert.match(u.ids['settings-email'].textContent,/Guest account/);});
