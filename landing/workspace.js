// Loaded only by preview.html. Use the planner's own renderers and in-memory adapter.
// The parent never receives a client, credentials or general database access.
(() => {
  if (!document.documentElement.classList.contains('embedded')) return;
  document.querySelector('.brand').removeAttribute('href');
  $('profile-button').disabled=true;
  const active = () => db.data.goals.filter(g=>g.status==='active' && g.goal_type==='pursuit');
  const open = () => orderedOccurrences(today()).filter(o=>o.status==='pending');
  const tomorrow = () => C.addDays(today(),1);
  const safe = () => initialized && !ui.busy && !dialogBusy && !document.querySelector('dialog[open]');
  const fingerprint = ids => JSON.stringify([
    db.data.tasks.filter(t=>ids.includes(t.id)),
    db.data.task_occurrences.filter(o=>ids.includes(o.task_id))
  ]);
  let undo=null;
  function review(kind) {
    if(kind==='move'){
      const row=open().find(o=>o.task_id==='t1') || open()[0];
      if(!row)return null;
      return {id:row.id, title:taskById(row.task_id).title, time:timeLabel(row.scheduled_time),
        date:row.scheduled_date, target:tomorrow(), before:JSON.stringify(row)};
    }
    const goal=active().find(g=>g.id===(kind==='voice'?'g2':'g1')) || active()[0];
    if(!goal)return null;
    return {goal:goal.id,title:goal.title, date:today(), target:tomorrow(), later:C.addDays(today(),2)};
  }
  async function apply(kind,draft,items){
    if(!safe() || JSON.stringify(draft)!==JSON.stringify(review(kind)))return false;
    let transaction;
    const ok=await change(async()=>{
      if(kind==='move'){
        const row=db.data.task_occurrences.find(o=>o.id===draft.id);
        await db.update('task_occurrences',row.id,{scheduled_date:draft.target},{...row});
        transaction={id:row.id,day:draft.date,after:JSON.stringify(row)};
      }else{
        const ids=[];
        for(const item of items){
          const t=await db.insert('tasks',{title:item.title,goal_id:draft.goal,milestone_id:null,
            recurrence_type:'once',scheduled_time:null,start_date:C.addDays(draft.date,item.offset),end_date:null});
          ids.push(t.id);
        }
        transaction={ids};
      }
    },'Sample planner updated.',null,{quiet:true});
    if(!ok)return false;
    if(transaction.ids)transaction.after=fingerprint(transaction.ids);
    undo=transaction;
    return true;
  }
  async function reverse(){
    if(!safe()||!undo)return false;
    const tx=undo;
    const row=tx.id && db.data.task_occurrences.find(o=>o.id===tx.id);
    // Never remove a task the visitor has subsequently edited, moved or completed.
    if((tx.ids?fingerprint(tx.ids):JSON.stringify(row))!==tx.after)return false;
    const ok=await change(async()=>{
      if(row)await db.update('task_occurrences',row.id,{scheduled_date:tx.day},{...row});
      else for(const id of tx.ids)await db.remove('tasks',id);
    },'Undone.',null,{quiet:true});
    if(ok)undo=null;
    return ok;
  }
  function snapshot(){
    const rows=orderedOccurrences(today()).filter(o=>['pending','completed'].includes(o.status));
    const row=rows.find(o=>o.task_id==='t1') || rows.find(o=>o.id===spotlight) || open()[0] || rows[0];
    spotlight=row?.id;
    const card=rankCard();
    card.querySelector('details')?.remove();
    const {done,total}=dayTally(today());
    const lit=PlannerPictures.lit(done,total||1);
    const flower=PlannerPictures.flower({done,total:total||1,size:102,from:previous});
    previous=lit;
    return {row:row?occurrenceRow(row):null,card,flower,points:rankInfo().points,
      tally:done+' of '+total+' done today',streak:tierInfo?.streak||0,
      pending:open().map(o=>taskById(o.task_id).title),due:checkinsDue(today())};
  }
  let spotlight,previous;
  function show(page,date){
    if(!safe())return false;
    setPage(page);
    if(page==='calendar'&&date){
      ui.date=ui.selected=date;
      ui.view='today';
      render();
    }
    window.scrollTo(0,0);
    return true;
  }
  function ready(){
    const header=document.querySelector('.topbar .actions');
    const ask=button('Ask Orion',()=>window.dispatchEvent(new Event('sample-orion')),'plain');
    header.prepend(ask);
    window.samplePlanner=Object.freeze({snapshot,review,apply,reverse,show,safe});
    new MutationObserver(()=>window.dispatchEvent(new Event('sample-update')))
      .observe($('rank-chip'),{childList:true});
    window.dispatchEvent(new Event('sample-ready'));
  }
  if(initialized)ready();
  else window.addEventListener('planner-ready',ready,{once:true});
})();
