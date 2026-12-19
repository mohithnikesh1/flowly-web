// Pure logic of planner-pictures.js, loaded in a vm without a browser.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const c=vm.createContext({console,Math,Number,String,Set});c.window=c;
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','planner-pictures.js'),'utf8'),c,{filename:'planner-pictures.js'});
const P=c.PlannerPictures;const eq=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),b);
test('lit: none, some, all',()=>{
  assert.equal(P.lit(0,4),0);assert.equal(P.lit(4,4),8);assert.equal(P.lit(2,4),4);assert.equal(P.lit(1,4),2);assert.equal(P.lit(3,4),6);
});
test('lit: at least one petal once anything is done, full only when all done',()=>{
  assert.equal(P.lit(1,20),1);assert.equal(P.lit(1,100),1);assert.equal(P.lit(19,20),7);assert.equal(P.lit(99,100),7);assert.equal(P.lit(1,1),8);
});
test('lit: empty, clamped and bad input',()=>{
  assert.equal(P.lit(0,0),0);assert.equal(P.lit(3,0),0);assert.equal(P.lit(9,4),8);assert.equal(P.lit(-2,4),0);assert.equal(P.lit(undefined,undefined),0);assert.equal(P.lit('2','4'),4);
});
test('petal arcs cover the full circle once',()=>{
  assert.equal(P.PETALS.length,8);assert.equal(Math.round(P.PETALS.reduce((s,p)=>s+p.width,0)),360);assert.equal(P.PETALS[0].from,349);
});
const S=(n,cur)=>Array.from({length:n},(_,i)=>i<cur?'done':i===cur?'current':'next');
const named=plan=>plan.filter(p=>p.type==='stop').map(p=>p.index);
const hidden=plan=>plan.filter(p=>p.type==='gap').reduce((s,p)=>s+p.count,0);
test('collapse: 1, 2 and 4 stops show every name',()=>{
  for(const n of[1,2,4]){const p=P.collapse(S(n,Math.min(1,n-1)));eq(named(p),Array.from({length:n},(_,i)=>i));assert.equal(hidden(p),0);}
});
test('collapse: 9 and 25 stops keep first, current and last',()=>{
  let p=P.collapse(S(9,4));eq(named(p),[0,4,8]);assert.equal(hidden(p),6);eq(p.filter(x=>x.type==='gap').map(x=>x.count),[3,3]);
  p=P.collapse(S(25,10));eq(named(p),[0,10,24]);assert.equal(hidden(p),22);
});
test('collapse: current at an end merges names, every stop is accounted for',()=>{
  let p=P.collapse(S(9,0));eq(named(p),[0,8]);assert.equal(hidden(p),7);
  p=P.collapse(S(9,8));eq(named(p),[0,8]);assert.equal(hidden(p),7);
  for(const n of[1,2,4,9,25])for(let cur=0;cur<n;cur++){const q=P.collapse(S(n,cur));assert.equal(named(q).length+hidden(q),n);}
});
test('collapse: compact names only the current stop; no current falls back sensibly',()=>{
  eq(named(P.collapse(S(9,4),{compact:true})),[4]);
  eq(named(P.collapse(Array(9).fill('done'))),[0,8]);
  eq(named(P.collapse(Array(9).fill('next'))),[0,8]);
  eq(P.collapse([]),[]);
});
test('narrow ranks: previous, current, next, clamped',()=>{
  eq(P.narrowRanks(7,3),[2,3,4]);eq(P.narrowRanks(7,0),[0,1]);eq(P.narrowRanks(7,6),[5,6]);
});
test('onColor picks readable text',()=>{
  assert.equal(P.onColor('#ffce44'),'#1e1f21');assert.equal(P.onColor('#1b7248'),'#fff');assert.equal(P.onColor('red'),'#fff');
});
