// Animation lifecycle checks. Simulated DOM/WebGL; not visual browser QA.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function setup({webgl=true,reduced=false}={}){
  const storage=new Map(),frames=new Map(),events={},nodes=[],animations=[];let frameId=0,draws=0;
  const classes=()=>{const set=new Set();return{contains:c=>set.has(c),add:c=>set.add(c),remove:c=>set.delete(c),toggle:(c,v)=>v?set.add(c):set.delete(c)};};
  function node(){return{classList:classes(),dataset:{},style:{},listeners:{},checked:false,hidden:false,parentElement:null,
    setAttribute(){},querySelector:()=>null,addEventListener(n,fn){this.listeners[n]=fn;},getBoundingClientRect(){return{left:10,top:20,width:800,height:160};},
    animate(keyframes,options){let resolve,reject;const a={keyframes,options,cancelled:false,finished:new Promise((res,rej)=>{resolve=res;reject=rej;}),cancel(){this.cancelled=true;reject(Error('cancelled'));},finish(){resolve();}};animations.push(a);return a;}};}
  const host=node();host.closest=()=>host;
  const gl=new Proxy({getShaderParameter:()=>true,getProgramParameter:()=>true,createProgram:()=>({}),createShader:()=>({}),createBuffer:()=>({}),getAttribLocation:()=>0,getUniformLocation:n=>n,drawArrays:()=>draws++},{get:(o,k)=>k in o?o[k]:/^[A-Z_]+$/.test(k)?1:()=>{}});
  const canvas=node();canvas.parentElement=host;canvas.getContext=()=>webgl?gl:null;
  const input=node(),reduce=node(),toggle=node();
  const media={matches:reduced,addEventListener(n,fn){this.listener=fn;}};
  const document={documentElement:node(),hidden:false,getElementById:id=>id==='ambient-effects'?input:id==='reduce-motion'?reduce:null,querySelector:()=>null,
    querySelectorAll:s=>s==='canvas[data-ambient]'?[canvas]:s==='[data-ambient-toggle]'?[toggle]:s==='[data-motion-key]'?nodes:[],addEventListener(n,fn){events[n]=fn;}};
  const c=vm.createContext({document,console,Map,Set,WeakMap,Float32Array,Math,Promise,Event,innerHeight:900,matchMedia:s=>s.includes('reduced')?media:{matches:false},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},requestAnimationFrame:fn=>{frames.set(++frameId,fn);return frameId;},cancelAnimationFrame:id=>frames.delete(id),ResizeObserver:class{observe(){}},IntersectionObserver:class{constructor(fn){this.fn=fn;}observe(){this.fn([{isIntersecting:true}]);}},addEventListener(n,fn){events[n]=fn;},dispatchEvent(e){events[e.type]?.(e);}});c.window=c;
  const load=f=>vm.runInContext(fs.readFileSync(path.join(__dirname,'..',f),'utf8'),c,{filename:f});
  return{c,load,node,host,canvas,input,reduce,toggle,media,storage,document,events,nodes,animations,frames,get draws(){return draws;},tick(now){const current=[...frames.values()];frames.clear();current.forEach(fn=>fn(now));}};
}
test('a new motion on the same node cancels its previous animation',async()=>{
  const u=setup();u.load('planner-motion.js');const n=u.node(),a=u.c.PlannerMotion.spring(n),b=u.c.PlannerMotion.spring(n,{x:20});
  assert.equal(u.animations[0].cancelled,true);u.animations[1].finish();await Promise.all([a,b]);
});
test('reduced motion cancels active animation and suppresses subsequent springs',async()=>{
  const u=setup();u.load('planner-motion.js');const p=u.c.PlannerMotion.spring(u.node());u.document.documentElement.classList.add('reduce-motion');u.c.PlannerMotion.sync();
  await p;assert.equal(u.animations[0].cancelled,true);await u.c.PlannerMotion.spring(u.node());assert.equal(u.animations.length,1);
});
test('reflow starts at the old visible row position and ends at its new position',async()=>{
  const u=setup();u.load('planner-motion.js');const n=u.node();n.dataset.motionKey='task:1';u.nodes.push(n);const before=u.c.PlannerMotion.capture();
  n.getBoundingClientRect=()=>({left:10,top:120,width:800,height:80});u.c.PlannerMotion.reflow(before);
  assert.match(u.animations[0].keyframes[0].transform,/translate\(0px,-100px\)/);assert.match(u.animations[0].keyframes.at(-1).transform,/translate\(0px,0px\) scale\(1\)/);u.animations[0].finish();
});
test('unavailable WebGL keeps the static fallback and starts no render loop',()=>{
  const u=setup({webgl:false});u.load('ambient.js');assert.equal(u.frames.size,0);assert.equal(u.host.classList.contains('ambient-ready'),false);
  u.toggle.listeners.click();assert.equal(u.host.classList.contains('ambient-off'),true);
});
test('ambient render stops when disabled or hidden and resumes when visible',()=>{
  const u=setup();u.load('ambient.js');u.tick(100);assert.equal(u.draws,1);u.toggle.listeners.click();assert.equal(u.frames.size,0);
  u.toggle.listeners.click();assert.equal(u.frames.size,1);u.document.hidden=true;u.events.visibilitychange();assert.equal(u.frames.size,0);
  u.document.hidden=false;u.events.visibilitychange();assert.equal(u.frames.size,1);
});
test('OS reduced motion prevents ambient drawing',()=>{
  const u=setup({reduced:true});u.load('ambient.js');assert.equal(u.frames.size,0);assert.equal(u.host.classList.contains('ambient-off'),true);
});
test('local reduce checkbox stops ambient even when storage is unavailable',()=>{
  const u=setup();u.c.localStorage={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};u.load('ambient.js');
  u.reduce.checked=true;u.events['planner-motion-change']();assert.equal(u.frames.size,0);assert.equal(u.host.classList.contains('ambient-off'),true);
  u.reduce.checked=false;u.events['planner-motion-change']();assert.equal(u.frames.size,1);
});
test('context loss stops ambient and context restoration resumes it',()=>{
  const u=setup();u.load('ambient.js');u.canvas.listeners.webglcontextlost({preventDefault(){}});assert.equal(u.frames.size,0);assert.equal(u.host.classList.contains('ambient-ready'),false);
  u.canvas.listeners.webglcontextrestored();assert.equal(u.frames.size,1);assert.equal(u.host.classList.contains('ambient-ready'),true);
});
