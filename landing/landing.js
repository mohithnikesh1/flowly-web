import {accountWeek} from './week.js';
import {scenes, weekAt} from './tour.js';

const page=document.documentElement;
if(page.hasAttribute('data-account')){
  accountWeek();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)accountWeek()});
}else{
  const root=document.getElementById('landing');
  const $=selector=>root.querySelector(selector);
  const all=selector=>[...root.querySelectorAll(selector)];
  const menu=$('#menu');
  function toggleMenu(open){
    $('#sections').classList.toggle('open',open);
    menu.setAttribute('aria-expanded',String(open));
  }
  menu.onclick=()=>toggleMenu(menu.getAttribute('aria-expanded')!=='true');
  document.addEventListener('click',e=>{if(!menu.contains(e.target))toggleMenu(false)});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&$('#sections').classList.contains('open')){toggleMenu(false);menu.focus()}
  });

  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const tour=$('#tour'), control=$('#playback');
  const choices=all('.demo-tools [aria-pressed]');
  const prompts=[$('#spoken').textContent,'Add coffee with Jo on Wednesday at 11.', 'Help me prep for Friday’s presentation.'];
  const fly=$('.fly'), label=$('.fly span'), grid=$('.agenda-grid');
  const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const cells=days.map((_,i)=>{
    const cell=document.createElement('div');
    cell.innerHTML='<b>'+(14+i)+'</b><div></div>';
    grid.append(cell);
    return cell;
  });
  let current=0, elapsed=0, lastTime, frame, paused=false, visible=true;
  let lastStep, lastDay, path;

  function showDay(step,day){
    if(step===lastStep && day===lastDay)return;
    lastStep=step;
    lastDay=day;
    const tasks=weekAt(step);
    $('.mini-summary').textContent=tasks.length+' tasks this week · 1 done';
    $('.mini-date').textContent=days[day]+', Dec '+(14+day)+', 2026';
    const list=$('.mini-list');
    list.replaceChildren();
    cells.forEach((cell,i)=>{
      cell.classList.toggle('selected',i===day);
      cell.lastChild.replaceChildren();
    });
    for(const task of tasks){
      const hour=Math.floor(task.hour), minutes=task.hour===hour ? '00' : '30';
      const time=(hour%12 || 12)+':'+minutes+(hour<12?' AM':' PM');
      const entry=document.createElement('span');
      entry.className='mini-event'+(task.done?' done':'');
      entry.style.setProperty('--dot',task.color);
      entry.dataset.task=task.title;
      const text=document.createElement('span');
      text.textContent=time.replace(':00','').replace(' AM','a').replace(' PM','p')+' '+task.title;
      entry.append(text);
      cells[task.day].lastChild.append(entry);
      if(task.day!==day)continue;
      const row=document.createElement('div');
      const clock=document.createElement('time');
      clock.textContent=time;
      row.append(task.title,clock);
      list.append(row);
    }
    $('.mini-filters span').textContent='0 of '+list.childElementCount+' complete';
  }

  // Measure only on layout changes. Keep Orion above the task it is carrying.
  function layout(){
    const box=tour.getBoundingClientRect(), week=grid.getBoundingClientRect();
    const home={x:box.width*.888, y:$('.request').offsetHeight/2, scale:1};
    const point=day=>({
      x:week.left-box.left+week.width*(day+.5)/7,
      y:week.top-box.top+week.height*.52-24, scale:.64
    });
    path=[{...home,at:0},{...home,at:500}];
    if(current===0){
      const pickup=point(1);
      path.push({...pickup,at:1470},{...pickup,at:1860},
        {...point(2),y:pickup.y-42,at:2630});
    }
    const scene=scenes[current];
    for(const {at,day} of scene.stops){
      path.push({...point(day),at:at-260},{...point(day),at:at+180});
    }
    path.push({...home,at:scene.duration-720});
    draw();
  }
  function draw(){
    const scene=scenes[current];
    const next=scene.stops.findIndex(stop=>elapsed<stop.at);
    const landed=next<0 ? scene.stops.length : next;
    showDay(scene.start+landed,landed ? scene.stops[landed-1].day : scene.day);
    const stop=scene.stops[next];
    const liftDuration=current===0 ? 1690 : 960;
    const carrying=!!stop && elapsed>=stop.at-liftDuration;
    cells[1].classList.toggle('lifting',current===0 && carrying);
    if(label.hidden===carrying)label.hidden=!carrying;
    if(carrying && label.textContent!==stop.task.title){
      label.textContent=stop.task.title;
      label.style.setProperty('--dot',stop.task.color);
    }
    const i=path.findIndex(p=>p.at>elapsed);
    const a=path[i-1] || path[0], b=path[i] || path[0];
    const t=i<0 ? 0 : (elapsed-a.at)/(b.at-a.at);
    const blend=t*t*(3-2*t);
    const mix=key=>a[key]+(b[key]-a[key])*blend;
    fly.style.transform='translate3d('+mix('x')+'px,'+mix('y')+'px,0)';
    fly.style.setProperty('--scale',mix('scale'));
    if(carrying){
      const left=stop.at-elapsed;
      const scale=Math.min(1,left/125,(liftDuration-left)/150);
      label.style.transform='translateX(-50%) scale('+scale+')';
    }
  }
  function tick(time){
    if(lastTime!==undefined)elapsed+=time-lastTime;
    lastTime=time;
    if(elapsed>=scenes[current].duration){
      play((current+1)%scenes.length);
      return;
    }
    draw();
    frame=requestAnimationFrame(tick);
  }
  function updatePlayback(){
    cancelAnimationFrame(frame);
    lastTime=undefined;
    control.textContent=paused?'▶':'Ⅱ';
    control.setAttribute('aria-label',paused?'Play animation':'Pause animation');
    if(!paused && visible && !document.hidden && !reduced.matches)frame=requestAnimationFrame(tick);
  }
  function play(index){
    current=index;
    elapsed=reduced.matches ? scenes[index].duration : 0;
    choices.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
    $('#spoken').textContent=prompts[index];
    layout();
    updatePlayback();
  }
  control.onclick=()=>{paused=!paused;updatePlayback()};
  choices.forEach((choice,i)=>choice.onclick=()=>{paused=false;play(i)});
  document.addEventListener('visibilitychange',updatePlayback);
  reduced.addEventListener('change',()=>play(current));
  new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;
    updatePlayback();
  }).observe(tour);
  const observer=new ResizeObserver(layout);
  observer.observe(tour);
  observer.observe(grid);
  play(0);
}
