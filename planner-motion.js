/* Optional motion layer. No network calls, no database access. */
(function(root){
  'use strict';
  const active=new Set(), channels=new WeakMap();
  document.documentElement.classList.add('motion-enhanced');
  const preference=()=>{try{return localStorage.getItem('gp-reduce-motion')==='true';}catch{return false;}};
  const media=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
  const enabled=()=>!preference()&&!media?.matches&&!document.documentElement.classList.contains('reduce-motion');
  function animate(node,frames,options={}){
    if(!node?.animate||!enabled())return Promise.resolve();
    const channel=options.channel||'transform',map=channels.get(node)||new Map();channels.set(node,map);
    map.get(channel)?.cancel();
    const {channel:unused,...timing}=options;
    const animation=node.animate(frames,{duration:420,easing:'linear',...timing});active.add(animation);map.set(channel,animation);
    return animation.finished.catch(()=>{}).finally(()=>{active.delete(animation);if(map.get(channel)===animation)map.delete(channel);});
  }
  // Lightly damped spring, sampled once into native animation keyframes.
  function curve(t){if(t===1)return 1;return 1-Math.exp(-7.5*t)*(Math.cos(9*t)+.4*Math.sin(9*t));}
  function spring(node,{x=0,y=0,scale=.985}={},duration=460){
    const frames=Array.from({length:41},(_,i)=>{const t=i/40,p=curve(t),r=1-p;return{offset:t,transform:`translate(${x*r}px,${y*r}px) scale(${1+(scale-1)*r})`,opacity:Math.min(1,.65+t*3)};});
    return animate(node,frames,{duration});
  }
  function capture(){
    const boxes=new Map();if(!enabled())return boxes;
    document.querySelectorAll('[data-motion-key]').forEach(node=>{const r=node.getBoundingClientRect();if(r.width&&r.height)boxes.set(node.dataset.motionKey,{left:r.left,top:r.top,width:r.width,height:r.height});});return boxes;
  }
  function reflow(before){
    if(!enabled()||!before?.size)return;
    document.querySelectorAll('[data-motion-key]').forEach(node=>{
      const old=before.get(node.dataset.motionKey),r=node.getBoundingClientRect();if(!old||!r.width||!r.height)return;
      const x=old.left-r.left,y=old.top-r.top;if(Math.abs(x)+Math.abs(y)<1)return;
      // Ignore distant offscreen moves; avoid sweeping content across the whole page.
      if(Math.abs(y)>innerHeight*1.2){spring(node,{y:10,scale:1},280);return;}
      spring(node,{x,y,scale:1},520);
    });
  }
  const indicators=new Map();
  function highlight(group,selected){
    if(!group||!selected||!selected.getBoundingClientRect)return;
    let state=indicators.get(group);
    if(!state){const node=document.createElement('span');node.className='selection-glider';node.setAttribute('aria-hidden','true');group.prepend(node);state={node,rect:null};indicators.set(group,state);}
    const box=group.getBoundingClientRect(),r=selected.getBoundingClientRect();if(!r.width||!r.height)return;
    const rect={x:r.left-box.left+group.scrollLeft,y:r.top-box.top+group.scrollTop,w:r.width,h:r.height};
    const old=state.node.getBoundingClientRect(),hasOld=Boolean(state.rect);Object.assign(state.node.style,{left:rect.x+'px',top:rect.y+'px',width:rect.w+'px',height:rect.h+'px'});state.rect=rect;group.classList.add('has-glider');
    if(hasOld&&old.width&&enabled()){
      const dx=old.left-r.left,dy=old.top-r.top,sx=old.width/r.width,sy=old.height/r.height;
      if(Math.abs(dx)+Math.abs(dy)+Math.abs(sx-1)>.1)animate(state.node,Array.from({length:41},(_,i)=>{const t=i/40,v=1-curve(t);return{offset:t,transform:`translate(${dx*v}px,${dy*v}px) scale(${1+(sx-1)*v},${1+(sy-1)*v})`};}),{duration:460});
    }
  }
  let dateRect=null;
  function highlights(){
    if(typeof requestAnimationFrame!=='function')return;
    requestAnimationFrame(()=>{
      document.querySelectorAll('.main-nav,.sidebar-bottom').forEach(group=>highlight(group,group.querySelector('[aria-current="page"]')));
      const strip=document.querySelector('.week-strip'),selected=strip?.querySelector('.is-selected');
      if(strip&&selected){highlight(strip,selected);const state=indicators.get(strip);if(state&&dateRect&&enabled()){
        const r=selected.getBoundingClientRect(),dx=dateRect.left-r.left;
        if(Math.abs(dx)>1&&Math.abs(dx)<strip.clientWidth)spring(state.node,{x:dx,scale:1},460);
      }dateRect=selected.getBoundingClientRect();}else dateRect=null;
      for(const [group,state] of indicators){if(!group.isConnected){state.node.remove();indicators.delete(group);}else{const cur=group.querySelector('[aria-current="page"],.is-selected');state.node.hidden=!cur||!cur.getClientRects||!cur.getClientRects().length;}}
    });
  }
  function expand(details){
    const summary=details.querySelector('summary'),content=details.querySelector('.nested-content');if(!summary||!content)return;
    let running=null,wanted=details.open;
    summary.addEventListener('click',event=>{
      if(!enabled())return;event.preventDefault();wanted=!wanted;const from=details.getBoundingClientRect().height;
      running?.cancel();details.open=true;
      const target=wanted?details.getBoundingClientRect().height:summary.getBoundingClientRect().height+1;
      details.style.overflow='hidden';
      if(!details.animate){details.open=wanted;details.style.overflow='';return;}
      const animation=details.animate([{height:from+'px'},{height:target+'px'}],{duration:340,easing:'cubic-bezier(.22,1,.36,1)'});running=animation;active.add(animation);
      animation.finished.then(()=>{if(running===animation){details.open=wanted;details.style.overflow='';running=null;}}).catch(()=>{if(running===animation){details.open=wanted;details.style.overflow='';running=null;}}).finally(()=>active.delete(animation));
    });
  }
  function ripple(node){if(!enabled()||!node)return;const ring=document.createElement('span');ring.className='goal-ripple';ring.setAttribute('aria-hidden','true');node.append(ring);animate(ring,[{opacity:.65,transform:'scale(.92)'},{opacity:0,transform:'scale(1.14)'}],{duration:700,easing:'ease-out'}).then(()=>ring.remove());}
  function sync(){if(!enabled()){active.forEach(a=>a.cancel());active.clear();}root.dispatchEvent(new Event('planner-motion-change'));highlights();}
  media?.addEventListener?.('change',sync);
  root.addEventListener('resize',highlights,{passive:true});
  root.addEventListener('storage',e=>{if(e.key==='gp-reduce-motion'){document.documentElement.classList.toggle('reduce-motion',preference());const input=document.getElementById('reduce-motion');if(input)input.checked=preference();sync();}});
  root.PlannerMotion={enabled,animate,spring,capture,reflow,highlights,expand,ripple,sync};
})(window);
