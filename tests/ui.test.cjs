// DOM simulation: executes real app.js without a browser or production credentials.
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const {setup}=require('./mock-api.cjs');
class Element {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.listeners={};this.dataset={};this.className='';this.value='';this.style={};this._text='';this.parentElement=null;this.hidden=false;this.disabled=false;}
  append(...nodes){for(let n of nodes){if(typeof n==='string'){const e=new Element('#text');e.textContent=n;n=e;}n.parentElement=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children.forEach(n=>n.parentElement=null);this.children=[];this._text='';this.append(...nodes);}
  get textContent(){return this._text+this.children.map(n=>n.textContent).join('');} set textContent(v){this._text=String(v??'');this.children=[];}
  setAttribute(k,v){this.attributes[k]=String(v);if(k==='id')this.id=v;} getAttribute(k){return this.attributes[k];}
  get classList(){return{add:(c)=>{this.className+=' '+c;}};}
  get isConnected(){return Boolean(this.parentElement)||this.tagName==='BODY';}
  addEventListener(name,fn){(this.listeners[name]||=[]).push(fn);}
  async fire(name,extra={}){const event={target:this,currentTarget:this,preventDefault(){},...extra};if(this['on'+name])await this['on'+name](event);for(const fn of this.listeners[name]||[])await fn(event);}
  async click(){if(!this.disabled)await this.fire('click');}
  showModal(){this.open=true;} close(){this.open=false;}
  descendants(){return this.children.flatMap(c=>[c,...c.descendants()]);}
  querySelectorAll(selector){return this.descendants().filter(n=>selector==='[data-view]'?Boolean(n.dataset.view):selector.startsWith('.')?n.className.split(' ').includes(selector.slice(1)):selector.startsWith('#')?n.id===selector.slice(1):selector==='button'?n.tagName==='BUTTON':n.tagName===selector.toUpperCase());}
  querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
async function createUI(){
  const fixture=setup(),{client,date,uid}=fixture;
  client.tables.goals.push({id:'g2',user_id:uid,status:'active',goal_type:'avoidance',title:'Avoid scrolling',start_date:date,created_at:new Date().toISOString()});
  client.auth.onAuthStateChange=()=>{};client.auth.signOut=async()=>({error:null});
  const body=new Element('body'), ids={};
  const idNames=['welcome-message','page-status','refresh-button','logout-button','startup-error','startup-message','retry-button','planner','schedule-heading','schedule-subtitle','calendar-grid','day-agenda','previous-date','jump-today','next-date','overdue-panel','overdue-list','more-overdue','goal-filter','goals-list','new-goal','timezone-label','editor-dialog','editor-form','editor-title','close-editor','editor-fields','editor-error','cancel-editor','save-editor'];
  for(const id of idNames){const e=new Element(id==='editor-form'?'form':id.includes('button')||['new-goal','save-editor','close-editor','cancel-editor'].includes(id)?'button':'div');e.id=id;ids[id]=e;body.append(e);}
  // Reparent form content so FormData sees it.
  for(const id of ['editor-fields','save-editor']){body.children=body.children.filter(e=>e!==ids[id]);ids['editor-form'].append(ids[id]);}
  const tabs=['today','week','month'].map(view=>{const b=new Element('button');b.dataset.view=view;body.append(b);return b;});
  const document={body,hidden:false,getElementById:id=>ids[id]||body.descendants().find(e=>e.id===id),createElement:t=>new Element(t),createTextNode:t=>{const e=new Element('#text');e.textContent=t;return e;},querySelectorAll:s=>body.querySelectorAll(s)};
  class MockFormData{
    constructor(form){this.fields=form.descendants().filter(n=>n.name&&['INPUT','SELECT','TEXTAREA'].includes(n.tagName)&&(!n.disabled)&&(n.type!=='checkbox'||n.checked));}
    *[Symbol.iterator](){for(const n of this.fields)yield[n.name,String(n.value)];}getAll(name){return this.fields.filter(n=>n.name===name).map(n=>String(n.value));}
  }
  const context=vm.createContext({document,console,Intl,Date,Map,Set,Array,Object,Number,String,Boolean,Math,Error,Promise,FormData:MockFormData,setInterval:()=>0,supabase:{createClient:()=>client},SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',location:{replace(){}},confirm:()=>true});
  for(const file of ['planner-core.js','planner-data.js','app.js'])vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8'),context,{filename:file});
  for(let i=0;i<100;i++){if(vm.runInContext('initialized',context))break;await new Promise(r=>setTimeout(r,1));}
  assert.equal(vm.runInContext('initialized',context),true,ids['startup-message'].textContent);
  return{...fixture,context,document,ids,tabs,body};
}
test('app initializes and renders enabled Today, goal and check-in controls',async()=>{const u=await createUI();assert.equal(u.ids.planner.hidden,false);assert.match(u.ids['day-agenda'].textContent,/Avoid scrolling/);const buttons=u.body.querySelectorAll('button');assert.ok(buttons.length>10);assert.equal(buttons.some(b=>b.disabled),false);});
test('month navigation renders 42 dates and selects a day',async()=>{const u=await createUI();await u.tabs[2].click();const cells=u.ids['calendar-grid'].querySelectorAll('.calendar-day');assert.equal(cells.length,42);await cells[5].click();assert.ok(u.ids['day-agenda'].querySelector('.agenda-heading'));});
test('goal edit keeps quotes and markup as literal text and saves',async()=>{const u=await createUI();u.client.tables.goals[0].title='Read "C" <basics>';await vm.runInContext('refresh()',u.context);vm.runInContext("goalDialog(goalById('g1'))",u.context);assert.equal(u.document.getElementById('field-title').value,'Read "C" <basics>');u.document.getElementById('field-title').value='Revised "title"';await u.ids['editor-form'].fire('submit');assert.equal(u.client.tables.goals[0].title,'Revised "title"');assert.equal(u.ids['editor-dialog'].open,false);});
test('create an avoidance check-in through real dialog code updates score',async()=>{const u=await createUI();vm.runInContext("checkinDialog(goalById('g2'),today(),'clean')",u.context);u.document.getElementById('field-note').value='A calm day';await u.ids['editor-form'].fire('submit');assert.equal(u.client.tables.avoidance_checkins.at(-1).status,'clean');assert.match(u.ids['goals-list'].textContent,/Consistency 52\/100/);});
test('rescheduling through dialog retains sequence number on refresh',async()=>{const u=await createUI();const original=u.client.tables.task_occurrences.find(o=>o.scheduled_date===u.date);vm.runInContext(`rescheduleDialog(db.data.task_occurrences.find(o=>o.id===${JSON.stringify(original.id)}),taskById('t1'))`,u.context);const newDate=require('../planner-core.js').addDays(u.date,3);u.document.getElementById('field-scheduled_date').value=newDate;await u.ids['editor-form'].fire('submit');const current=u.client.tables.task_occurrences.find(o=>o.id===original.id);assert.equal(current.scheduled_date,newDate);assert.equal(current.sequence_number,original.sequence_number);assert.equal(u.client.tables.task_occurrences.filter(o=>o.task_id==='t1'&&o.sequence_number===original.sequence_number).length,1);});
