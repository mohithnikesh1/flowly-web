const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../planner-core.js');
const PlannerData = require('../planner-data.js');
const {Query,setup}=require('./mock-api.cjs');
test('repeated generation preserves completed, skipped and rescheduled occurrences',async()=>{
  const{db,client,date,uid}=setup();
  client.tables.task_occurrences.push({id:'o1',task_id:'t1',user_id:uid,sequence_number:0,scheduled_date:C.addDays(date,8),status:'pending'},{id:'o2',task_id:'t1',user_id:uid,sequence_number:1,scheduled_date:C.addDays(date,-1),status:'completed',completed_at:'2026-01-01T00:00:00Z'},{id:'o3',task_id:'t1',user_id:uid,sequence_number:2,scheduled_date:date,status:'skipped'});
  await db.refresh(C.addDays(date,60));const first=structuredClone(client.tables.task_occurrences);await db.refresh(C.addDays(date,60));
  assert.deepEqual(client.tables.task_occurrences,first);assert.equal(first.length,63);assert.equal(first[0].scheduled_date,C.addDays(date,8));assert.equal(first[1].status,'completed');assert.equal(first[2].status,'skipped');
});
test('parallel generators use conflict-ignore, not overwriting existing rows',async()=>{
  const{db,client,date}=setup();await db.read();const second=new PlannerData(client);second.user=db.user;second.timezone=db.timezone;await second.read();
  await Promise.all([db.reconcile(C.addDays(date,60)),second.reconcile(C.addDays(date,60))]);
  assert.equal(client.tables.task_occurrences.length,63);assert.equal(new Set(client.tables.task_occurrences.map(o=>o.sequence_number)).size,63);
});
test('missed backfill excludes paused dates and leaves existing check-ins unchanged',async()=>{
  const{db,client,date,uid}=setup();client.tables.goals[0].goal_type='avoidance';client.tables.goals[0].start_date=C.addDays(date,-4);
  client.tables.goal_pause_periods.push({id:'p',user_id:uid,goal_id:'g1',paused_at:C.addDays(date,-2)+'T10:00:00Z',resumed_at:date+'T10:00:00Z'});
  client.tables.avoidance_checkins.push({id:'c',user_id:uid,goal_id:'g1',checkin_date:C.addDays(date,-4),status:'clean',note:'Keep this'});
  await db.refresh(C.addDays(date,60));assert.equal(client.tables.avoidance_checkins.length,2);assert.equal(client.tables.avoidance_checkins[0].note,'Keep this');assert.equal(client.tables.avoidance_checkins[1].checkin_date,C.addDays(date,-3));
  const sequences=client.tables.task_occurrences.map(o=>o.sequence_number);assert.equal(sequences.includes(0),false);assert.equal(sequences.includes(1),false);assert.equal(sequences.includes(2),true);
});
test('current paused goal does not generate more tasks',async()=>{const{db,client,date}=setup();client.tables.goals[0].status='paused';await db.refresh(C.addDays(date,60));assert.equal(client.tables.task_occurrences.length,0);});
test('pending update condition preserves a completion that wins a race',async()=>{
  const{db,client,date,uid}=setup();client.tables.task_occurrences.push({id:'o',user_id:uid,task_id:'t1',sequence_number:0,scheduled_date:C.addDays(date,-2),status:'pending'});
  client.beforeUpdate=(table,rows)=>{if(table==='task_occurrences')rows[0].status='completed';};await db.refresh(C.addDays(date,2));assert.equal(client.tables.task_occurrences[0].status,'completed');
});
test('pagination reads beyond the default 1000-row response limit',async()=>{const{db,client,uid}=setup();client.tables.milestones=Array.from({length:1205},(_,i)=>({id:String(i).padStart(5,'0'),user_id:uid}));assert.equal((await db.all('milestones')).length,1205);});
test('profile errors stop initialization instead of falling back to UTC',async()=>{const{db,client}=setup();client.fail='profiles';await assert.rejects(db.initialize(),/Simulated database error/);});
test('existing profile timezone is preserved',async()=>{const{db,client}=setup();client.tables.profiles[0].timezone='Asia/Dubai';await db.initialize();assert.equal(db.timezone,'Asia/Dubai');});
test('check-in rejects future, paused and before-start dates',async()=>{const{db,client,date,uid}=setup();const g={id:'g1',start_date:C.addDays(date,-3)};await db.read();await assert.rejects(db.checkin(g,C.addDays(date,1),'clean',''),/between/);await assert.rejects(db.checkin(g,C.addDays(date,-4),'clean',''),/between/);await assert.rejects(db.checkin(g,date,'missed',''),/not over/);db.data.goal_pause_periods.push({id:'p',user_id:uid,goal_id:'g1',paused_at:C.addDays(date,-1)+'T00:00Z',resumed_at:null});await assert.rejects(db.checkin(g,date,'clean',''),/paused/);});
test('user-scope filters keep repository reads separate under simulated ownership',async()=>{const{db,client}=setup();client.tables.goals.push({id:'g2',user_id:'user2',title:'Other user'});await db.read();assert.equal(db.data.goals.length,1);assert.equal(db.data.goals[0].id,'g1');});

