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
  // Opening the assistant, changing a sidebar or loading a font can resize a
  // group without resizing the window. Its marker must stay inside the group.
  const sizes=typeof ResizeObserver==='function'?new ResizeObserver(highlights):null;
  function highlight(group,selected){
    if(!group||!selected||!selected.getBoundingClientRect)return;
    let state=indicators.get(group);
    if(!state){const node=document.createElement('span');node.className='selection-glider';node.setAttribute('aria-hidden','true');group.prepend(node);state={node,rect:null};indicators.set(group,state);sizes?.observe(group);}
    const box=group.getBoundingClientRect(),r=selected.getBoundingClientRect();if(!r.width||!r.height)return;
    const rect={x:r.left-box.left+group.scrollLeft,y:r.top-box.top+group.scrollTop,w:r.width,h:r.height};
    const previous=state.rect;
    const old=state.node.getBoundingClientRect();
    Object.assign(state.node.style,{left:rect.x+'px',top:rect.y+'px',width:rect.w+'px',height:rect.h+'px'});
    state.rect=rect;group.classList.add('has-glider');
    const changed=state.selected && state.selected!==selected;
    state.selected=selected;
    if(!changed && previous && (previous.w!==rect.w || previous.h!==rect.h))channels.get(state.node)?.get('transform')?.cancel();
    if(changed&&old.width&&enabled()){
      const dx=old.left-r.left,dy=old.top-r.top,sx=old.width/r.width,sy=old.height/r.height;
      if(Math.abs(dx)+Math.abs(dy)+Math.abs(sx-1)>.1)animate(state.node,Array.from({length:41},(_,i)=>{const t=i/40,v=1-curve(t);return{offset:t,transform:`translate(${dx*v}px,${dy*v}px) scale(${1+(sx-1)*v},${1+(sy-1)*v})`};}),{duration:460});
    }
  }
  let dateRect=null, pending=false;
  function highlights(){
    if(typeof requestAnimationFrame!=='function'||pending)return;
    pending=true;
    requestAnimationFrame(()=>{
      pending=false;
      document.querySelectorAll('.main-nav,.sidebar-bottom').forEach(group=>highlight(group,group.querySelector('[aria-current="page"]')));
      const strip=document.querySelector('.week-strip'),selected=strip?.querySelector('.is-selected');
      if(strip&&selected){
        highlight(strip,selected);
        const state=indicators.get(strip),next=state?.rect;
        // The week row is rebuilt on navigation. Animate a different day,
        // never the movement of the whole row when the layout changes.
        if(next && dateRect && next.w===dateRect.w && enabled()){
          const dx=dateRect.x-next.x;
          if(Math.abs(dx)>1&&Math.abs(dx)<strip.clientWidth)spring(state.node,{x:dx,scale:1},460);
        }
        dateRect=next;
      }else dateRect=null;
      for(const [group,state] of indicators){if(!group.isConnected){sizes?.unobserve(group);state.node.remove();indicators.delete(group);}else{const cur=group.querySelector('[aria-current="page"],.is-selected');state.node.hidden=!cur||!cur.getClientRects||!cur.getClientRects().length;}}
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
  // The illustration stays usable without canvas. The stars occupy different
  // orbital planes and settle into a still pose after the greeting.
  function orionSky(sky){
    if(!sky || typeof ResizeObserver!=='function' || typeof IntersectionObserver!=='function')return;
    const canvas=sky.querySelector('canvas'),ctx=canvas?.getContext('2d');
    if(!ctx)return;
    const stars=Array.from({length:88},(_,i)=>({
      a:i*2.39996, size:i%13===0?2.3:i%4===0?1.45:.84,
      color:['#cf8323','#ffa828','#9870df','#2cb499','#ed945c'][i%5],
      radius:.24+.215*((i*71)%89)/89, tilt:(i%3)*.27-.42
    }));
    let frame=0,previous=0,elapsed=0,until=0,visible=false,px=0,py=0,x=0,y=0;
    function draw(now){
      frame=0;
      if(!visible||document.hidden)return;
      const dt=previous?Math.min(.05,(now-previous)/1000):0;
      const moving=enabled()&&until>now;
      previous=now;
      if(moving)elapsed+=dt;
      const ease=moving?1-Math.exp(-dt*9):1;
      x+=((moving?px:0)-x)*ease;
      y+=((moving?py:0)-y)*ease;
      const wave=moving?Math.min(1,(until-now)/700)*Math.sin(2.3*elapsed):0;
      sky.style.setProperty('--dx',(x*10).toFixed(2)+'px');
      sky.style.setProperty('--dy',(y*7+wave*4).toFixed(2)+'px');
      sky.style.setProperty('--roll',(x*9+wave*3).toFixed(2)+'deg');
      const w=sky.clientWidth,h=sky.clientHeight;
      if(!w||!h)return;
      const scale=Math.min(devicePixelRatio,2);
      if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
        canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
      }
      ctx.setTransform(scale,0,0,scale,w*scale/2,h*scale/2);
      ctx.clearRect(-w/2,-h/2,w,h);
      for(const s of stars){
        const angle=s.a+elapsed*(.115+s.size*.055),r=s.radius*Math.min(w,h*2.3);
        const a=Math.cos(angle)*r,b=Math.sin(angle)*r*.39;
        const u=a*Math.cos(s.tilt)-b*Math.sin(s.tilt)+x*(5+s.size*7);
        const v=a*Math.sin(s.tilt)+b*Math.cos(s.tilt)+y*(4+s.size*5);
        ctx.globalAlpha=(.58+.28*Math.sin(s.a+elapsed*2.1))*Math.min(1,Math.max(0,(h/2-Math.abs(v))/12));
        ctx.beginPath();ctx.arc(u,v,s.size,0,2*Math.PI);ctx.fillStyle=s.color;ctx.fill();
      }
      if(moving)frame=requestAnimationFrame(draw);
    }
    function wake(duration=0){
      if(!visible||document.hidden)return;
      if(duration)until=performance.now()+duration;
      if(!frame)frame=requestAnimationFrame(draw);
    }
    const view=new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting;
      if(visible)wake(4600);
    });
    const size=new ResizeObserver(()=>wake());
    const resume=()=>wake(1900);
    view.observe(sky);size.observe(sky);
    root.addEventListener('planner-motion-change',resume);
    document.addEventListener('visibilitychange',resume);
    function follow(e){
      if(!enabled())return;
      const r=sky.getBoundingClientRect();
      px=(e.clientX-r.left)*2/r.width-1;py=(e.clientY-r.top)*2/r.height-1;wake(1600);
    }
    const settle=()=>{px=py=0;wake(1400);};
    sky.addEventListener('pointermove',follow,{passive:true});
    sky.addEventListener('pointerdown',follow,{passive:true});
    for(const event of ['pointerleave','pointerup','pointercancel'])sky.addEventListener(event,settle);
    return ()=>{
      visible=false;
      view.disconnect();size.disconnect();cancelAnimationFrame(frame);
      root.removeEventListener('planner-motion-change',resume);
      document.removeEventListener('visibilitychange',resume);
    };
  }
  root.PlannerMotion={enabled,animate,spring,capture,reflow,highlights,expand,ripple,sync,orionSky};
})(window);
