// Pure decision logic for planner-drag.js. Move to tests/drag.test.cjs (the require path then resolves as is).
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const file=process.env.DRAG_JS||path.join(__dirname,'..','planner-drag.js');
const {logic:L}=require(file);
test('only pending and missed rows can be picked up, and not while busy or in a dialog',()=>{
  assert.equal(L.canDrag({status:'pending'}),true);
  assert.equal(L.canDrag({status:'missed'}),true);
  for(const s of['completed','skipped',undefined])assert.equal(L.canDrag({status:s}),false);
  assert.equal(L.canDrag({status:'pending',busy:true}),false);
  assert.equal(L.canDrag({status:'pending',dialogOpen:true}),false);
  assert.equal(L.canDrag({status:'pending',hasTargets:false}),false);
  assert.equal(L.canDrag(null),false);
});
test('day state: same day and paused days are unavailable',()=>{
  assert.equal(L.dayState({date:'2026-12-15',from:'2026-12-14',paused:false}),'valid');
  assert.equal(L.dayState({date:'2026-12-14',from:'2026-12-14',paused:false}),'same');
  assert.equal(L.dayState({date:'2026-12-16',from:'2026-12-14',paused:true}),'paused');
  assert.equal(L.dayState({from:'2026-12-14'}),'invalid');
  assert.equal(L.outcome('valid'),'save');assert.equal(L.outcome('paused'),'paused');
  assert.equal(L.outcome('same'),'back');assert.equal(L.outcome('invalid'),'back');
});
test('a move saves a pending row with no completion time; undo restores the exact old values',()=>{
  assert.deepEqual(L.movePatch('2026-12-20'),{scheduled_date:'2026-12-20',status:'pending',completed_at:null});
  const missed={id:'o1',scheduled_date:'2026-12-10',status:'missed',completed_at:null,extra:1};
  const prev=L.snapshot(missed);
  assert.deepEqual(prev,{scheduled_date:'2026-12-10',status:'missed',completed_at:null});
  assert.deepEqual(L.undoPatch(prev),prev);
  const odd=L.snapshot({scheduled_date:'2026-12-10',status:'pending'});
  assert.equal(odd.completed_at,null);
  const t='2026-12-10T09:00:00Z';
  assert.equal(L.undoPatch({scheduled_date:'d',status:'pending',completed_at:t}).completed_at,t);
});
test('thresholds, hold timing and tilt',()=>{
  assert.equal(L.HOLD_MS,350);
  assert.equal(L.exceeds(6,0,6),false);assert.equal(L.exceeds(7,0,6),true);assert.equal(L.exceeds(5,5,6),true);
  assert.equal(L.slopFor('mouse'),6);assert.equal(L.slopFor('touch'),8);assert.equal(L.slopFor('pen'),8);
  assert.equal(L.usesHold('mouse'),false);assert.equal(L.usesHold('touch'),true);assert.equal(L.usesHold('pen'),true);
  assert.equal(L.tilt(0),0);assert.equal(L.tilt(99999),6);assert.equal(L.tilt(-99999),-6);assert.ok(L.tilt(250)>0&&L.tilt(250)<=6);
});
test('auto-scroll is gentle and only near the edges',()=>{
  assert.equal(L.edgeSpeed(400,800),0);
  assert.ok(L.edgeSpeed(10,800)<0);assert.ok(L.edgeSpeed(790,800)>0);
  assert.ok(Math.abs(L.edgeSpeed(0,800))<=12);assert.ok(Math.abs(L.edgeSpeed(800,800))<=12);
  assert.ok(Math.abs(L.edgeSpeed(60,800))<Math.abs(L.edgeSpeed(10,800)));
  assert.equal(L.edgeSpeed(80,800,0),0);
  assert.equal(L.edgeSpeed(30,800,60),0); // on the fixed strip itself
  assert.equal(L.edgeSpeed(100,800,60)<0,true); // below a fixed strip, the top zone starts under it
});
test('the message names the task and day with curly quotes',()=>{
  assert.equal(L.moveText('Stretch','Friday'),'Moved “Stretch” to Friday.');
});
