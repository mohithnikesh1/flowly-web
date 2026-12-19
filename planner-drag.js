/* Pick up a task and drop it on another day. Local only: no network calls, no storage.
   Saving goes through change() in app.js. The menu on each row stays the keyboard path. */
(function(root){
  'use strict';
  const MOVABLE=['pending','missed'];
  const MOUSE_SLOP=6, TOUCH_SLOP=8, HOLD_MS=350, FLIGHT_MS=260, EDGE_ZONE=72, EDGE_MAX=12;
  const DAY_SEL='.week-strip button[data-date], .calendar-day[data-date], .pd-strip-day[data-pd-date]';
  const SKIP_SEL='button, a, input, select, textarea, summary, label, .action-menu, [contenteditable="true"]';

  /* ---- Pure decisions (tested without a browser) ---- */
  function canDrag(s){
    if(!s||typeof s!=='object')return false;
    return MOVABLE.includes(s.status)&&!s.busy&&!s.dialogOpen&&s.hasTargets!==false;
  }
  // 'valid' | 'same' | 'paused' | 'invalid'
  function dayState(s){
    if(!s||!s.date)return 'invalid';
    if(s.date===s.from)return 'same';
    if(s.paused)return 'paused';
    return 'valid';
  }
  function movePatch(date){return{scheduled_date:date,status:'pending',completed_at:null};}
  function snapshot(occ){return{scheduled_date:occ.scheduled_date,status:occ.status,completed_at:occ.completed_at==null?null:occ.completed_at};}
  function undoPatch(prev){return{scheduled_date:prev.scheduled_date,status:prev.status,completed_at:prev.completed_at==null?null:prev.completed_at};}
  function exceeds(dx,dy,limit){return Math.hypot(dx,dy)>limit;}
  function slopFor(pointerType){return pointerType==='mouse'?MOUSE_SLOP:TOUCH_SLOP;}
  function usesHold(pointerType){return pointerType==='touch'||pointerType==='pen';}
  function tilt(vx,max=6){const v=Number(vx)||0;return Math.max(-max,Math.min(max,v/250));}
  // Gentle: speed grows as the pointer nears the edge. Negative scrolls up.
  function edgeSpeed(y,height,topInset=0,zone=EDGE_ZONE,max=EDGE_MAX){
    if(topInset>0&&y<topInset)return 0;   // over the fixed strip itself: never scroll
    const top=topInset+zone,bottom=height-zone;
    if(y<top){const f=Math.min(1,(top-y)/zone);return-Math.round(max*f*f*10)/10;}
    if(y>bottom){const f=Math.min(1,(y-bottom)/zone);return Math.round(max*f*f*10)/10;}
    return 0;
  }
  // What a release does: save, say why not, or spring back.
  function outcome(state){return state==='valid'?'save':state==='paused'?'paused':'back';}
  function moveText(title,dayName){return `Moved “${title}” to ${dayName}.`;}
  const logic={MOVABLE,MOUSE_SLOP,TOUCH_SLOP,HOLD_MS,canDrag,dayState,movePatch,snapshot,undoPatch,exceeds,slopFor,usesHold,tilt,edgeSpeed,outcome,moveText};

  // Loading this file twice must not attach twice.
  if(root.PlannerDrag&&root.PlannerDrag.attached)return;
  const api={start,logic,attached:false};
  root.PlannerDrag=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(!root.document)return;
  const doc=root.document;

  /* ---- Browser side ---- */
  let started=false,planner=null,st=null,strip=null,suppressUntil=0,raf=0;
  // const/let bindings in app.js are not on window; read them by name from the shared script scope.
  const A={
    ui:()=>typeof ui!=='undefined'?ui:null,
    db:()=>typeof db!=='undefined'?db:null,
    C:()=>typeof C!=='undefined'?C:null,
    change:()=>typeof change==='function'?change:null,
    status:()=>typeof status==='function'?status:null,
    taskById:()=>typeof taskById==='function'?taskById:null,
    goalById:()=>typeof goalById==='function'?goalById:null,
    periodRows:()=>typeof periodRows==='function'?periodRows:null
  };
  const motionOn=()=>{
    try{
      if(root.PlannerMotion&&!root.PlannerMotion.enabled())return false;
      if(doc.getElementById('reduce-motion')?.checked)return false;
      if(typeof root.matchMedia==='function'&&root.matchMedia('(prefers-reduced-motion: reduce)').matches)return false;
    }catch{}
    return true;
  };
  const dialogOpen=()=>Boolean(doc.querySelector('dialog[open]'));
  const dateOf=el=>el.dataset.date||el.dataset.pdDate;
  const say=(text,error,action)=>{const s=A.status();if(s)s(text,Boolean(error),action||null);};

  function findOcc(id){const d=A.db();return d?d.data.task_occurrences.find(o=>String(o.id)===String(id)):null;}
  function pausedFor(occ,date){
    const t=A.taskById(),g=A.goalById(),p=A.periodRows(),c=A.C(),d=A.db();
    if(!t||!g||!p||!c||!d)return false;
    try{const task=t(occ.task_id),goal=g(task.goal_id);return Boolean(c.pausedOn(date,p(goal.id),d.timezone));}catch{return false;}
  }
  function stateOf(date){
    if(!st)return 'invalid';
    if(!(date in st.cache))st.cache[date]=dayState({date,from:st.from,paused:pausedFor(st.occ,date)});
    return st.cache[date];
  }
  function startState(row){
    const u=A.ui(),occ=findOcc(row.dataset.occurrence);
    return{occ,ok:Boolean(occ)&&canDrag({status:occ.status,busy:Boolean(u&&u.busy),dialogOpen:dialogOpen(),hasTargets:Array.from(doc.querySelectorAll('.week-strip button[data-date], .calendar-day[data-date]')).some(n=>n.getClientRects().length)})};
  }

  function onDown(e){
    if(st){if(st.phase!=='ending')cancel();return;}   // a second finger or button cancels
    if(e.pointerType==='mouse'&&e.button!==0)return;
    if(e.isPrimary===false)return;
    const target=e.target;if(!target||!target.closest)return;
    const row=target.closest('[data-occurrence]');if(!row||!planner.contains(row))return;
    if(target.closest(SKIP_SEL))return;
    const s=startState(row);if(!s.ok)return;
    st={phase:'pending',row,occ:{...s.occ},id:s.occ.id,from:s.occ.scheduled_date,pointerId:e.pointerId,type:e.pointerType,
        sx:e.clientX,sy:e.clientY,x:e.clientX,y:e.clientY,cache:{},vx:0,lastX:e.clientX,lastT:0,tilt:0,timer:0,hold:usesHold(e.pointerType)};
    if(st.hold)st.timer=setTimeout(()=>{if(st&&st.phase==='pending')activate();},HOLD_MS);
  }
  function onMove(e){
    if(!st||e.pointerId!==st.pointerId)return;
    st.x=e.clientX;st.y=e.clientY;
    if(st.phase!=='pending')return;
    if(exceeds(st.x-st.sx,st.y-st.sy,slopFor(st.type))){
      if(st.hold){clearTimeout(st.timer);st=null;}   // the finger moved first: this is a scroll
      else activate();
    }
  }
  function onUp(e){
    if(!st||e.pointerId!==st.pointerId)return;
    if(st.phase==='pending'){clearTimeout(st.timer);st=null;return;}
    if(st.phase!=='drag')return;
    st.x=e.clientX;st.y=e.clientY;release();
  }
  function onCancel(e){if(st&&e.pointerId===st.pointerId&&st.phase==='drag')cancel();else if(st&&e.pointerId===st.pointerId&&st.phase==='pending'){clearTimeout(st.timer);st=null;}}
  function onKey(e){if(e.key==='Escape'&&st&&st.phase!=='ending'){const was=st.phase;cancel();if(was==='drag'){e.preventDefault();e.stopPropagation();}}}
  function onLost(e){if(st&&st.phase==='drag'&&e.pointerId===st.pointerId)cancel();}
  function blockTouchMove(e){if(st&&st.phase!=='pending'&&e.cancelable)e.preventDefault();}
  function onClick(e){
    if(suppressUntil&&performance.now()<suppressUntil){e.stopPropagation();e.preventDefault();suppressUntil=0;}
  }
  function onContext(e){if(st){e.preventDefault();if(st.type==='mouse'&&st.phase==='drag')cancel();}}
  function onSelect(e){if(st)e.preventDefault();}

  function activate(){
    if(!st||st.phase!=='pending')return;
    clearTimeout(st.timer);
    const u=A.ui(),row=st.row;
    if(!row.isConnected||!canDrag({status:st.occ.status,busy:Boolean(u&&u.busy),dialogOpen:dialogOpen()})){st=null;return;}
    st.phase='drag';
    const r=row.getBoundingClientRect();
    st.scale=1;st.rect=r;st.offX=22;st.offY=st.hold?64:-14;st.motion=motionOn();
    const copy=row.cloneNode(true);
    copy.dataset.occurrence='pd-copy';copy.removeAttribute('data-motion-key');copy.classList.add('pd-lift');
    copy.setAttribute('aria-hidden','true');copy.inert=true;
    copy.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));
    copy.style.transformOrigin=st.offX+'px '+st.offY+'px';
    row.parentNode.append(copy);st.copy=copy;
    row.classList.add('pd-source');
    doc.documentElement.classList.add('pd-dragging');
    try{doc.getSelection()?.removeAllRanges();}catch{}
    try{planner.setPointerCapture(st.pointerId);}catch{}
    doc.addEventListener('touchmove',blockTouchMove,{passive:false});
    st.lastT=performance.now();st.lastX=st.x;
    paint();place();
    schedule();
  }
  function schedule(){if(typeof root.requestAnimationFrame==='function')raf=root.requestAnimationFrame(frame);}
  function pos(){return`translate3d(${Math.round((st.x-st.offX)*10)/10}px,${Math.round((st.y-st.offY)*10)/10}px,0)`;}
  function place(){
    if(!st||!st.copy)return;
    // The card is a small label beside the pointer (above a finger), so the days stay readable.
    const goal=st.over?.94:1;st.scale+=(goal-st.scale)*(st.motion?.28:1);
    const lift=st.motion?` scale(${st.scale.toFixed(3)}) rotate(${st.tilt.toFixed(2)}deg)`:'';
    st.copy.style.transform=pos()+lift;
  }
  function weekDates(){
    const c=A.C(),u=A.ui();if(!c||!u)return[];
    const d=u.date||c.today(A.db()?.timezone);return Array.from({length:7},(_,i)=>c.addDays(c.weekStart(d),i));
  }
  // A sticky top bar covers the first pixels of the page; the strip counts as gone once it hides behind it.
  function barBottom(){
    const bar=doc.querySelector('.topbar');if(!bar)return 0;
    const pos=root.getComputedStyle(bar).position;
    return pos==='sticky'||pos==='fixed'?Math.max(0,bar.getBoundingClientRect().bottom):0;
  }
  function realStripGone(){
    const u=A.ui();if(!u||u.view!=='today'||u.page!=='today')return false;
    const s=doc.querySelector('#calendar-grid .week-strip');if(!s)return false;
    const r=s.getBoundingClientRect();return r.bottom<=barBottom()+6||r.top>=root.innerHeight-6;
  }
  function ensureStrip(show){
    if(show&&!strip){
      strip=doc.createElement('div');strip.className='pd-strip';strip.setAttribute('aria-hidden','true');
      const c=A.C(),u=A.ui(),names=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
      weekDates().forEach((d,i)=>{
        const n=doc.createElement('div');n.className='pd-strip-day';n.dataset.pdDate=d;
        if(u&&d===u.date)n.classList.add('is-current');
        if(c&&d===c.today(A.db()?.timezone))n.classList.add('is-today');
        const w=doc.createElement('span'),num=doc.createElement('span');w.className='pd-strip-week';num.className='pd-strip-num';
        w.textContent=names[i];num.textContent=String(Number(d.slice(-2)));n.append(w,num);strip.append(n);
      });
      strip.style.top=`calc(${Math.round(barBottom())+8}px + env(safe-area-inset-top, 0px))`;
      doc.body.append(strip);paint();
    }
    if(strip)strip.classList.toggle('is-on',Boolean(show));
  }
  function paint(){
    if(!st)return;
    doc.querySelectorAll(DAY_SEL).forEach(el=>{
      const s=stateOf(dateOf(el));el.classList.toggle('pd-day',s==='valid');el.classList.toggle('pd-off',s!=='valid');
    });
  }
  function hit(x,y){
    const list=doc.elementsFromPoint?doc.elementsFromPoint(x,y):[];
    for(const n of list){const d=n.closest&&n.closest(DAY_SEL);if(d)return d;}
    return null;
  }
  function setOver(el){
    if(st.over===el)return;
    if(st.over)st.over.classList.remove('pd-over');
    st.over=el;if(el)el.classList.add('pd-over');
  }
  function frame(t){
    raf=0;
    if(!st||st.phase!=='drag')return;
    if(!st.row.isConnected||!st.copy.isConnected){abort();return;}
    const dt=Math.max(1,t-st.lastT);st.vx=st.vx*.8+((st.x-st.lastX)/dt*1000)*.2;st.lastX=st.x;st.lastT=t;
    st.tilt=st.motion?tilt(st.vx):0;
    const u=A.ui(),gone=realStripGone();
    if(u&&u.view==='today')ensureStrip(gone);
    const inset=strip&&strip.classList.contains('is-on')?strip.getBoundingClientRect().bottom:0;
    const speed=edgeSpeed(st.y,root.innerHeight,inset);
    if(speed)root.scrollBy(0,speed);
    const el=hit(st.x,st.y);
    setOver(el&&stateOf(dateOf(el))==='valid'?el:null);
    place();schedule();
  }

  function release(){
    suppressUntil=performance.now()+80;   // only the click that belongs to this release
    const el=hit(st.x,st.y),date=el?dateOf(el):null,state=date?stateOf(date):'invalid',what=outcome(state);
    if(what==='save')commit(el,date);
    else{if(what==='paused')say('That day falls inside a paused period for this goal. Pick another date.',true);springBack();}
  }
  function finish(){
    if(raf&&root.cancelAnimationFrame)root.cancelAnimationFrame(raf);raf=0;
    doc.removeEventListener('touchmove',blockTouchMove);
    doc.querySelectorAll('.pd-day,.pd-off,.pd-over').forEach(n=>n.classList.remove('pd-day','pd-off','pd-over'));
    doc.documentElement.classList.remove('pd-dragging');
    if(st){st.row.classList.remove('pd-source');try{planner.releasePointerCapture(st.pointerId);}catch{}if(st.copy)st.copy.remove();}
    if(strip){strip.remove();strip=null;}
  }
  function abort(){finish();st=null;}
  function cancel(){
    if(!st)return;
    if(st.phase==='pending'){clearTimeout(st.timer);st=null;return;}
    if(st.phase==='drag')springBack();
  }
  function animateCopy(frames,ms,easing){
    const c=st.copy;
    if(!st.motion||!c.animate)return Promise.resolve();
    try{return c.animate(frames,{duration:ms,easing,fill:'forwards'}).finished.catch(()=>{});}catch{return Promise.resolve();}
  }
  function springBack(){
    const s=st;s.phase='ending';
    if(raf&&root.cancelAnimationFrame){root.cancelAnimationFrame(raf);raf=0;}
    const r=s.row.isConnected?s.row.getBoundingClientRect():s.rect;
    const from=s.copy.style.transform,to=`translate3d(${r.left}px,${r.top}px,0)`;
    setOver(null);
    animateCopy([{transform:from},{transform:to}],320,'cubic-bezier(.34,1.45,.64,1)').then(()=>{finish();if(st===s)st=null;});
  }
  function commit(target,date){
    const s=st;s.phase='ending';
    if(raf&&root.cancelAnimationFrame){root.cancelAnimationFrame(raf);raf=0;}
    const tr=target.getBoundingClientRect(),cr=s.copy.getBoundingClientRect();
    const dx=(tr.left+tr.width/2)-(cr.left+cr.width/2),dy=(tr.top+tr.height/2)-(cr.top+cr.height/2);
    const from=s.copy.style.transform;
    const m=/translate3d\(([-\d.]+)px,([-\d.]+)px/.exec(from)||[0,0,0];
    const to=`translate3d(${Number(m[1])+dx}px,${Number(m[2])+dy}px,0) scale(.3)`;
    animateCopy([{transform:from,opacity:s.copy.style.opacity||1},{transform:to,opacity:0}],FLIGHT_MS,'cubic-bezier(.4,0,.2,1)').then(async()=>{
      const occ=s.occ;finish();
      try{await save(occ,date);}finally{if(st===s)st=null;}
    });
  }
  async function save(occ,date){
    const ch=A.change(),u=A.ui(),d=A.db(),c=A.C(),t=A.taskById();
    const id=occ.id,cur=findOcc(id);
    if(!ch||!d||!cur||!MOVABLE.includes(cur.status)||(u&&u.busy)||dialogOpen()||cur.scheduled_date===date){
      if(cur&&MOVABLE.includes(cur.status)&&cur.scheduled_date!==date)say('Couldn’t move that task right now. Try again.',true);
      return;
    }
    const prev=snapshot(occ);
    let title='Task';try{title=t(cur.task_id).title;}catch{}
    const dayName=c?c.dateLabel(date,{weekday:'long'}):date;
    const message=moveText(title,dayName);
    const moved=movePatch(date);
    const ok=await ch(()=>d.update('task_occurrences',id,moved,prev),message);
    if(ok)say(message,false,{label:'Undo',run:()=>ch(()=>d.update('task_occurrences',id,undoPatch(prev),moved),'Move undone.')});
  }

  function start(){
    if(started||!doc)return api;
    planner=doc.getElementById('planner');
    if(!planner){if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',start,{once:true});return api;}
    started=true;api.attached=true;
    planner.addEventListener('pointerdown',onDown,{passive:true});
    planner.addEventListener('lostpointercapture',onLost,{passive:true});
    planner.addEventListener('contextmenu',onContext);
    doc.addEventListener('pointermove',onMove,{passive:true});
    doc.addEventListener('pointerup',onUp,{passive:true});
    doc.addEventListener('pointercancel',onCancel,{passive:true});
    doc.addEventListener('keydown',onKey,true);
    doc.addEventListener('selectstart',onSelect);
    doc.addEventListener('click',onClick,true);
    root.addEventListener('blur',()=>cancel());
    return api;
  }
  start();
})(typeof window!=='undefined'?window:globalThis);
