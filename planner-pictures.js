/* Three small drawings of real data: Bloom flower, goal path, rank trail.
   Each function RETURNS a DOM element and reads no app state; everything comes in as arguments.
   Needs planner-pictures.css. Text only through textContent. No canvas, no loops. */
(function(root){
  'use strict';
  const doc=typeof document!=='undefined'?document:null;
  const SVGNS='http://www.w3.org/2000/svg';
  const num=v=>Number.isFinite(+v)?+v:0;

  /* ---------- pure logic ---------- */

  // Lit petals out of 8. Full only when everything is done; at least 1 once anything is done.
  function lit(done,total){
    total=num(total);if(total<=0)return 0;
    const d=Math.min(Math.max(num(done),0),total);
    if(d>=total)return 8;
    const n=Math.floor(8*d/total);
    return d>0?Math.max(1,n):0;
  }

  // Valleys measured on landing/art/flower.png, degrees clockwise from the top.
  const VALLEYS=[349,34,80,125,169,214,260,306];
  const PETALS=VALLEYS.map((from,i)=>{const to=VALLEYS[(i+1)%8];return{from,width:((to-from)%360+360)%360};});

  // Decides which stops keep a visible name. Returns an ordered list of
  //   {type:'stop',index,named:true}  and  {type:'gap',from,count}  (runs of collapsed stops).
  function collapse(states,{compact=false}={}){
    const n=states.length;if(!n)return[];
    let cur=states.indexOf('current');
    if(cur<0){const next=states.indexOf('next');cur=next>=0?next:n-1;}
    const named=new Set();
    if(compact)named.add(cur);
    else if(n<=4)for(let i=0;i<n;i++)named.add(i);
    else{named.add(0);named.add(cur);named.add(n-1);}
    const out=[];let run=0,start=0;
    for(let i=0;i<n;i++){
      if(named.has(i)){
        if(run){out.push({type:'gap',from:start,count:run});run=0;}
        out.push({type:'stop',index:i,named:true});
      }else{if(!run)start=i;run++;}
    }
    if(run)out.push({type:'gap',from:start,count:run});
    return out;
  }

  // Which ranks the narrow trail shows: previous, current, next.
  function narrowRanks(count,current){
    const c=Math.min(Math.max(current,0),count-1),out=[];
    for(let i=c-1;i<=c+1;i++)if(i>=0&&i<count)out.push(i);
    return out;
  }

  // Readable text colour on a goal colour (hex only; anything else gets white).
  function onColor(color){
    const m=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color||'').trim());if(!m)return'#fff';
    let h=m[1];if(h.length===3)h=h.replace(/./g,'$&$&');
    const c=[0,2,4].map(i=>{const v=parseInt(h.slice(i,i+2),16)/255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4);});
    return .2126*c[0]+.7152*c[1]+.0722*c[2]>.4?'#1e1f21':'#fff';
  }

  /* ---------- DOM helpers ---------- */
  const h=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
  const svg=(tag,attrs)=>{const n=doc.createElementNS(SVGNS,tag);for(const k in attrs)n.setAttribute(k,attrs[k]);return n;};
  const motionOn=()=>{
    if(root.PlannerMotion&&root.PlannerMotion.enabled)return root.PlannerMotion.enabled();
    return!(typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches);
  };
  const play=(node,frames,opts)=>{
    if(root.PlannerMotion&&root.PlannerMotion.animate)return root.PlannerMotion.animate(node,frames,opts);
    if(!node.animate)return Promise.resolve();
    const {channel,...timing}=opts;return node.animate(frames,timing).finished.catch(()=>{});
  };
  // Run once the picture is attached and at least half visible (phones often scroll it into view later).
  function whenSeen(node,fn){
    if(typeof IntersectionObserver==='function'){
      const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){io.disconnect();fn();}},{threshold:.5});io.observe(node);
    }else if(typeof requestAnimationFrame==='function')requestAnimationFrame(fn);else fn();
  }

  /* ---------- 1. Bloom flower ---------- */
  function flower({done=0,total=0,size=64,label,from,celebrate=false}={}){
    const n=lit(done,total),free=num(total)<=0;
    const node=h('span','pp-flower');
    node.style.setProperty('--pp-size',size+'px');
    node.dataset.lit=String(free?8:n);
    if(free)node.classList.add('is-free');
    if(label){node.setAttribute('role','img');node.setAttribute('aria-label',label);}else node.setAttribute('aria-hidden','true');
    const turn=h('span','pp-turn');node.append(turn);
    turn.append(h('span','pp-base'));
    const petals=PETALS.map((p,i)=>{
      const s=h('span','pp-petal'+(free||i<n?' is-lit':''));
      s.style.setProperty('--a',(p.from-.6)+'deg');s.style.setProperty('--w',(p.width+1.2)+'deg');
      turn.append(s);return s;
    });
    turn.append(h('span','pp-face'));
    if(free)return node;

    const prev=from==null||from===''?null:Math.max(0,Math.min(8,Math.floor(num(from))));
    const grows=prev!=null&&prev<n,fades=prev!=null&&prev>n,spin=!!celebrate&&n===8;
    if((grows||fades||spin)&&motionOn()){
      const fresh=grows?petals.slice(prev,n):[],gone=fades?petals.slice(n,prev):[];
      fresh.forEach(p=>p.classList.add('is-hold'));
      gone.forEach(p=>p.classList.add('is-lit'));
      whenSeen(node,()=>{
        fresh.forEach((p,k)=>{play(p,[{opacity:0,transform:'scale(.7)'},{opacity:1,transform:'scale(1)'}],{channel:'pp-in',duration:420,delay:k*60,easing:'cubic-bezier(.22,.78,.22,1)',fill:'backwards'}).then(()=>p.classList.remove('is-hold'));});
        gone.forEach(p=>{play(p,[{opacity:1},{opacity:0}],{channel:'pp-out',duration:180,easing:'ease-out',fill:'forwards'}).then(()=>{p.classList.remove('is-lit');});});
        if(spin)play(turn,[{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{channel:'pp-spin',duration:900,delay:fresh.length?fresh.length*60+300:0,easing:'cubic-bezier(.4,0,.2,1)'});
      });
    }
    return node;
  }

  /* ---------- 2. Goal path ---------- */
  const STATES={done:'done',current:'current'};
  const stateWord={done:'done',current:'current',next:'next'};
  const stateOf=s=>STATES[s&&s.state]||'next';
  const STAGE_PLAIN=104,STAGE_COMPACT=80,DOT_UNIT=1.3,NAMED_UNIT=5;

  function path({stops=[],color,label,compact=false}={}){
    const list=stops.map(s=>({title:String(s&&s.title!=null?s.title:''),state:stateOf(s),date:s&&s.date?String(s.date):''}));
    const node=h('div','pp-path'+(compact?' is-compact':''));
    if(color){node.style.setProperty('--pp-color',color);node.style.setProperty('--pp-on',onColor(color));}
    const stageH=compact?STAGE_COMPACT:STAGE_PLAIN;
    node.style.setProperty('--pp-stage',stageH+'px');
    const states=list.map(s=>s.state);
    const plan=collapse(states,{compact});
    let cur=states.indexOf('current');if(cur<0){const nx=states.indexOf('next');cur=nx>=0?nx:list.length-1;}

    if(!list.length)return node;
    const ol=h('ol','pp-stops');
    if(label)ol.setAttribute('aria-label',label);
    // visual units along the line
    let total=0;
    plan.forEach(p=>{p.units=p.type==='stop'?NAMED_UNIT:Math.min(p.count,3)*DOT_UNIT;total+=p.units;});
    // centres in units, then stretched so the first mark sits at 0% and the last at 100%
    const yAt=()=>19;
    const pts=[];let at=0;
    plan.forEach(p=>{
      if(p.type==='stop')pts.push({u:at+p.units/2,index:p.index,plan:p});
      else{
        const d=Math.min(p.count,3);
        for(let k=0;k<d;k++)pts.push({u:at+DOT_UNIT*(k+.5),index:p.from+Math.floor(k*p.count/d),dot:true});
        p.u=at+p.units/2;
      }
      at+=p.units;
    });
    const u0=pts[0].u,span=pts[pts.length-1].u-u0;
    const fx=u=>span>0?(u-u0)/span:0;
    pts.forEach(q=>{q.x=fx(q.u)*100;q.y=yAt(fx(q.u));});
    plan.forEach(p=>{if(p.type==='gap'){p.cx=fx(p.u)*100;p.cy=yAt(fx(p.u));}});
    const named=plan.filter(p=>p.type==='stop').length;
    // room each named label may use, as a share of the track
    const namedPts=pts.filter(q=>!q.dot);
    namedPts.forEach((q,k)=>{
      const prev=namedPts[k-1],next=namedPts[k+1];
      const dp=prev?(q.x-prev.x)/100:1,dn=next?(next.x-q.x)/100:1,d=Math.min(dp,dn);
      const edge=!prev||!next;
      q.fw=edge?Math.min(.62*(prev?dp:dn),.9):Math.min(.84*d,.9);
      if(named===1)q.fw=.8;
    });
    const walkedTo=pts.findIndex(q=>!q.dot&&q.index===cur);

    // line (decorative; the list below carries the meaning)
    const sv=svg('svg',{class:'pp-line',viewBox:'0 0 100 '+stageH,preserveAspectRatio:'none','aria-hidden':'true',focusable:'false'});
    const seg=(a,b)=>{let d='M'+a[0].x.toFixed(2)+' '+a[0].y.toFixed(2);for(let i=1;i<a.length;i++){const p=a[i-1],q=a[i],m=(p.x+q.x)/2;d+=' C'+m.toFixed(2)+' '+p.y.toFixed(2)+' '+m.toFixed(2)+' '+q.y.toFixed(2)+' '+q.x.toFixed(2)+' '+q.y.toFixed(2);}return d;};
    if(pts.length>1){
      const w=Math.max(walkedTo,0);
      const allDone=list.length&&list.every(s=>s.state==='done');
      const upto=allDone?pts.length-1:w;
      if(upto<pts.length-1)sv.append(svg('path',{class:'pp-rest',d:seg(pts.slice(upto)),'vector-effect':'non-scaling-stroke'}));
      if(upto>0)sv.append(svg('path',{class:'pp-walked',d:seg(pts.slice(0,upto+1)),'vector-effect':'non-scaling-stroke'}));
    }
    const track=h('div','pp-track');track.append(sv);

    // one <li> per stop so the list is complete for screen readers
    const items=list.map((s,i)=>{
      const li=h('li','pp-stop is-'+s.state);
      const words=stateWord[s.state];
      const sr=h('span','pp-sr',s.title+', '+words+(s.date?', '+s.date:''));
      li.append(sr);li.dataset.index=String(i);
      return li;
    });
    const placed=new Set();
    pts.forEach((q,k)=>{
      if(q.dot){
        const dot=h('span','pp-dot'+(q.index<cur||list[q.index].state==='done'?' is-done':''));
        dot.setAttribute('aria-hidden','true');
        dot.style.left=q.x+'%';dot.style.top=q.y+'px';track.append(dot);return;
      }
      const s=list[q.index],li=items[q.index];placed.add(q.index);
      li.classList.add('is-named');
      li.style.left=q.x+'%';li.style.top=q.y+'px';
      if(named>1&&q===namedPts[0])li.classList.add('is-first');
      else if(named>1&&q===namedPts[namedPts.length-1])li.classList.add('is-last');
      else if(named>1)li.classList.add('is-mid');
      li.style.setProperty('--pp-fw',q.fw.toFixed(3));
      const mark=h('span','pp-mark');mark.setAttribute('aria-hidden','true');
      if(s.state==='done')mark.append(svg('svg',{viewBox:'0 0 12 12','aria-hidden':'true',focusable:'false'}));
      if(s.state==='done')mark.firstChild.append(svg('path',{d:'M2.6 6.3l2.3 2.3 4.5-5','fill':'none','stroke':'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round'}));
      const name=h('span','pp-name',s.title);name.title=s.title;name.setAttribute('aria-hidden','true');
      const lab=h('span','pp-label');lab.setAttribute('aria-hidden','true');lab.append(name);
      if(s.date&&s.state==='current')lab.append(h('span','pp-date',s.date));
      li.append(mark,lab);
      track.append(li);
    });
    items.forEach(li=>{if(!li.parentNode){li.classList.add('is-hidden');track.append(li);}});
    plan.filter(p=>p.type==='gap').forEach(p=>{
      const t=h('span','pp-more','+'+p.count);t.setAttribute('aria-hidden','true');
      t.style.left=p.cx+'%';t.style.top=(p.cy-21)+'px';track.append(t);
    });
    // the list must be the ol: move the track into it
    ol.append(...items);
    track.append(ol);
    node.append(track);
    return node;
  }

  /* ---------- 3. Rank trail ---------- */
  function ranks({steps=[],progress=0,points,label}={}){
    const node=h('div','pp-ranks');
    node.setAttribute('role','group');if(label)node.setAttribute('aria-label',label);
    if(!steps.length)return node;
    let cur=steps.findIndex(s=>s.state==='current');
    if(cur<0){cur=-1;steps.forEach((s,i)=>{if(s.state==='done')cur=i;});if(cur<0)cur=0;}
    const p=Math.min(Math.max(num(progress),0),1);
    const near=new Set(narrowRanks(steps.length,cur));
    const firstNear=Math.min(...near);
    const ol=h('ol','pp-trail');
    steps.forEach((s,i)=>{
      const state=s.state==='done'||s.state==='current'?s.state:'locked';
      const li=h('li','pp-rank is-'+state+(near.has(i)?' is-near':' is-far')+(i===firstNear?' is-near-first':''));
      if(s.key)li.dataset.rank=s.key;
      // segment leading into this rank: full when reached, partly filled for the next one
      const seg=i<=cur?1:i===cur+1?p:0;
      li.style.setProperty('--pp-seg',(seg*100).toFixed(1)+'%');
      if(i===0)li.classList.add('is-start');
      const dot=h('span','pp-rank-dot');dot.setAttribute('aria-hidden','true');
      if(s.icon&&s.icon.nodeType)dot.append(s.icon);
      li.append(dot,h('span','pp-rank-name',s.name||''),h('span','pp-rank-at',s.at!=null?String(s.at):''));
      li.append(h('span','pp-sr',', '+(state==='done'?'reached':state==='current'?'current rank':'locked')));
      if(i===cur)li.setAttribute('aria-current','true');
      ol.append(li);
    });
    node.append(ol);
    const nx=steps[cur+1];
    if(points!=null&&Number.isFinite(+points)){
      const txt=num(points).toLocaleString('en-US')+' points'+(nx&&nx.at!=null?' · '+Math.max(0,num(nx.at)-num(points)).toLocaleString('en-US')+' to '+nx.name:'');
      node.append(h('p','pp-ranks-note',txt));
    }
    const det=h('details','pp-all');
    det.append(h('summary','','See All Ranks'));
    const all=h('ol','pp-all-list');
    steps.forEach((s,i)=>{
      const state=s.state==='done'||s.state==='current'?s.state:'locked';
      const li=h('li','is-'+state);if(s.key)li.dataset.rank=s.key;
      li.append(h('span','pp-all-name',s.name||''),h('span','pp-all-at',(s.at!=null?s.at+' points':'')+' · '+(state==='done'?'reached':state==='current'?'current':'locked')));
      if(i===cur)li.setAttribute('aria-current','true');
      all.append(li);
    });
    det.append(all);node.append(det);
    return node;
  }

  root.PlannerPictures={flower,path,ranks,lit,collapse,narrowRanks,onColor,PETALS};
})(typeof window!=='undefined'?window:globalThis);
