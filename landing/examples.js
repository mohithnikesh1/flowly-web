// Canned requests and responses for the disconnected planner. There is no live AI here.
const study = [
  {title:'List exam topics',offset:0},
  {title:'Make flashcards',offset:1},
  {title:'Take a practice quiz',offset:2}
];
const visit=[{title:'Library visit',offset:1}];
export function conversation(kind, draft, state) {
  if(kind==='today'){
    const tasks=state.pending.map(t=>'• '+t);
    if(state.due)tasks.push('• '+state.due+(state.due===1?' check-in':' check-ins'));
    return {prompt:'What’s left today?',answer:tasks.join('\n')||'You’re all caught up for today.'};
  }
  if(kind==='move')return draft ? {
    prompt:'Move “'+draft.title+'” to tomorrow.',
    answer:'I’ll keep the time the same. Does this look right?',
    heading:draft.title,button:'Apply Change'
  } : {prompt:'Can we move a task?',answer:'Your list is clear. Add a task for today, then try again.'};
  if(!draft)return {prompt:'Add a task.',answer:'Create a goal in the sample planner first.'};
  if(kind==='voice')return {prompt:'Orion, add a library visit for tomorrow.',
    answer:'Adding a library visit for tomorrow.',items:visit,heading:draft.title,button:'Apply Change'};
  return {prompt:'Help me study for my exam.',answer:'Here’s a three-day plan. Pick the steps you want to keep.',
    heading:'Adding to '+draft.title,button:'Create Selected',items:study};
}

export function connectSample(root,isReduced,play){
  const $=s=>root.querySelector(s);
  const frame=$('.lp-frame'), slot=$('#workspace-slot'), expand=$('#expand-sample');
  const reset=$('#reset-sample'),start=$('#try-sample'),message=$('#sample-message');
  const prompt=$('#demo-prompt'),answer=$('#demo-answer');
  const draftBox=$('#demo-draft'),list=$('#draft-items'),note=$('#demo-note');
  const create=$('#demo-create'),undo=$('#demo-undo'),view=$('#demo-view'),voice=$('#voice-demo');
  const choices=[...root.querySelectorAll('[data-example]')];
  const sampleRow=$('#sample-row');
  let planner,child,state,kind='move',draft,script,reviewTimer,audio,revision=0;
  let busy=false,applied=false,expanded=false,destination=null,stale=false;
  function appearance(){
    const doc=child?.contentDocument?.documentElement;
    if(!doc)return;
    doc.dataset.theme=frame.classList.contains('is-dark')?'dark':'light';
    doc.classList.toggle('sample-still',isReduced());
    doc.classList.toggle('reduce-motion',isReduced());
  }
  root.addEventListener('motionchange',appearance);
  frame.addEventListener('appearance',appearance);
  function full(value){
    expanded=value;
    frame.classList.toggle('expanded',value);
    expand.textContent=value?'Collapse':'Expand';
    expand.setAttribute('aria-expanded',String(value));
    for(const other of root.querySelectorAll('.lp-header,.skip-link,main>section:not(#preview),.lp-footer'))other.inert=value;
    expand.focus({preventScroll:true});
  }
  function escape(event){
    if(event.key==='Escape'&&expanded&&!child.contentDocument.querySelector('dialog[open]')){
      full(false);
      $('#preview').scrollIntoView({behavior:'instant'});
    }
  }
  document.addEventListener('keydown',escape);
  function revealPlanner(){
    frame.classList.add('live');
    $('.lp-hint').textContent='Sample workspace · changes reset on reload';
    start.hidden=true;reset.hidden=false;
  }
  function activate(page,date){
    revealPlanner();
    if(page && planner && !planner.show(page,date)){
      message.textContent='Finish the open edit in the sample planner first.';
    }else if(planner)message.textContent='';
    if(!expanded)$('#preview').scrollIntoView({behavior:'instant'});
    if(!page)child.focus({preventScroll:true});
  }
  start.onclick=()=>activate();
  const cover=$('.lp-reveal');
  let pressed;
  cover.onpointerdown=e=>{pressed=e.timeStamp;};
  cover.onclick=e=>{if(e.timeStamp-pressed<440)activate();};
  expand.onclick=()=>{if(!frame.classList.contains('live'))activate();full(!expanded);if(!expanded)$('#preview').scrollIntoView({behavior:'instant'})};
  $('#see-progress').onclick=()=>activate('progress');
  view.onclick=()=>destination?activate('calendar',destination):activate('today');
  function stopVoice(){
    if(audio){audio.onended=audio.onerror=null;audio.pause();audio=null;}
    $('#demo').classList.remove('speaking');
    voice.lastChild.textContent='Voice sample';
  }
  function controls(){
    for(const c of [...choices,voice,undo,reset,create])c.disabled=busy||!planner;
    if(kind==='plan'&&!list.querySelector(':checked'))create.disabled=true;
    if(stale)undo.disabled=true;
  }
  list.onchange=controls;
  function choose(key,instant=false){
    if(!planner||busy)return;
    const token=++revision;
    clearTimeout(reviewTimer);stopVoice();
    kind=key;applied=false;stale=false;destination=null;
    draft=planner.review(key);
    script=conversation(key,draft,state);
    for(const c of choices)c.setAttribute('aria-pressed',String(key===c.dataset.example));
    prompt.textContent=script.prompt;answer.textContent='•••';answer.classList.add('typing');
    draftBox.hidden=create.hidden=undo.hidden=view.hidden=true;
    note.textContent='Sample planner only. Reload to start over.';
    list.replaceChildren();
    function reply(){
      if(token!==revision)return;
      answer.classList.remove('typing');answer.textContent=script.answer;
      if(!script.button){view.hidden=false;return;}
      $('#draft-title').textContent=script.heading;
      if(key==='move'){
        const line=document.createElement('p');
        line.textContent='Today → Tomorrow · '+draft.time;
        list.append(line);
      }else for(const item of script.items){
        const label=document.createElement('label'),box=document.createElement('input'),day=document.createElement('small');
        box.type='checkbox';box.checked=true;
        day.textContent=['Today','Tomorrow','In two days'][item.offset];
        label.append(box,document.createTextNode(item.title),day);list.append(label);
      }
      draftBox.hidden=create.hidden=false;create.textContent=script.button;
      controls();
      if(!instant)play(draftBox,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}]);
    }
    if(key==='voice'){
      $('#demo').classList.add('speaking');
      voice.lastChild.textContent='End sample';
      answer.classList.remove('typing');answer.textContent='Listening…';
      note.textContent='Playing a recorded request. No microphone is active.';
      const fallback=()=>{
        if(token!==revision)return;
        stopVoice();reply();note.textContent='Audio unavailable. You can apply the sample by text.';
      };
      import('./voice-sample.js').then(module=>{
        if(token!==revision)return;
        audio=new Audio(module.default);
        audio.onerror=fallback;
        audio.onended=()=>{if(token===revision){stopVoice();reply();save();}};
        return audio.play();
      }).catch(fallback);
    }else if(instant||isReduced())reply();
    else reviewTimer=setTimeout(reply,460);
    controls();
  }
  for(const c of choices)c.onclick=()=>choose(c.dataset.example);
  voice.onclick=()=>choose($('#demo').classList.contains('speaking')?'move':'voice');
  async function save(){
    if(busy||!planner||!script.button)return;
    const items=(script.items||[]).filter((_,i)=>list.children[i].querySelector('input').checked);
    if(script.items&&!items.length)return;
    busy=true;controls();
    try{
      if(!await planner.apply(kind,draft,items))throw new Error();
      applied=true;
      revealPlanner();
      destination=kind==='move'||items[0]?.offset===1?draft.target:items[0]?.offset===2?draft.later:null;
      answer.textContent=kind==='move'?'Moved “'+draft.title+'” to tomorrow.':
        kind==='voice'?'Library visit is on your calendar for tomorrow.':
        items.length+(items.length===1?' task added.':' tasks added.');
      note.textContent='Updated the same sample planner above.';
      create.hidden=draftBox.hidden=true;undo.hidden=view.hidden=false;
      if(kind!=='voice')undo.focus({preventScroll:true});
    }catch{note.textContent='Finish any open edit, then select the request again.';}
    finally{busy=false;controls();}
  }
  create.onclick=save;
  undo.onclick=async()=>{
    if(busy||!planner)return;
    busy=true;controls();
    try{
      if(!await planner.reverse()){
        stale=planner.safe();
        note.textContent=stale?'This sample has since changed. Your edits are intact.':'Finish the open edit first.';
        return;
      }
      busy=false;choose(kind==='voice'?'move':kind,true);
      note.textContent='Undone in the sample planner.';
      (create.hidden?view:create).focus({preventScroll:true});
    }finally{busy=false;controls();}
  };
  function sync(){
    const prev=state,focus=sampleRow.contains(document.activeElement);
    state=planner.snapshot();
    if(state.row){
      const check=state.row.querySelector('.check-button');
      const time=state.row.querySelector('.row-time');
      state.row.replaceChildren(check,state.row.querySelector('.row-copy'),...(time?[time]:[]));
      sampleRow.replaceChildren(state.row);
      if(focus)check.focus({preventScroll:true});
    }else sampleRow.textContent='Add a task for today in the sample planner to try this.';
    if($('#sample-rank details[open]')) state.card.querySelector('details')?.setAttribute('open','');
    $('#sample-rank').replaceChildren(state.card);
    $('#sample-flower').replaceChildren(state.flower);
    $('#sample-tally').textContent=state.tally;
    $('#sample-streak').textContent=state.streak?state.streak+(state.streak===1?' day':' days')+' in a row.':'Today';
    const delta=prev?state.points-prev.points:0;
    $('#tick-status').textContent=delta?(delta>0?'+':'')+delta+' points · '+state.card.querySelector('.rank-name').textContent:'';
    if(delta)revealPlanner();
    if(delta)play(state.card.querySelector('.rank-medal'),[{transform:'scale(.78)'},{transform:'scale(1.14)'},{transform:'none'}]);
    if(!busy&&!applied&&!$('#demo').classList.contains('speaking')&&
       (kind==='today'||JSON.stringify(draft)!==JSON.stringify(planner.review(kind))))choose(kind,true);
  }
  function load(){
    revision++;clearTimeout(reviewTimer);stopVoice();planner=state=null;applied=false;
    child=document.createElement('iframe');
    child.title='Interactive Flowly sample planner';
    child.src='preview.html?sample';
    message.textContent='Opening sample planner…';
    controls();
    const current=child;
    child.onload=()=>{
      if(child!==current)return;
      const win=child.contentWindow;
      function ready(){
        if(win!==child.contentWindow)return;
        planner=win.samplePlanner;
        appearance();message.textContent='';
        win.addEventListener('sample-update',sync);
        win.addEventListener('keydown',escape);
        win.addEventListener('sample-orion',()=>{if(expanded)full(false);$('#orion').scrollIntoView();});
        sync();choose('move',true);
      }
      if(win.samplePlanner)ready();
      else{
        win.addEventListener('sample-ready',ready,{once:true});
        message.textContent='Couldn’t open the sample. Press Reset to retry.';
        reset.disabled=false;
      }
    };
    slot.replaceChildren(child);
  }
  reset.onclick=()=>{if(!busy)load()};
  window.addEventListener('pagehide',()=>{if(audio)choose('move',true)});
  load();
}
