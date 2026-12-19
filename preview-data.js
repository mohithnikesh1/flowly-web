/* Disconnected sample workspace. No SDK, fetch, credentials or database access.
   Used only by preview.html; every reload creates a fresh in-memory dataset. */
(function(root){
  'use strict';
  const C=root.PlannerCore;
  root.SUPABASE_URL='https://preview.invalid';
  root.SUPABASE_PUBLISHABLE_KEY='preview-only';
  root.supabase={createClient:()=>({auth:{signOut:async()=>({error:null}),onAuthStateChange:()=>{}}})};
  class PreviewData {
    constructor(){
      this.user={id:'preview-user',email:'demo@example.com',user_metadata:{full_name:'Alex'}};
      this.timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
      this.serial=100;
      const day=C.today(this.timezone),past=C.addDays(day,-7),stamp=new Date().toISOString();
      const goal=(id,title,type)=>({id,user_id:this.user.id,title,goal_type:type,status:'active',description:null,start_date:past,target_date:C.addDays(day,30),created_at:stamp});
      this.data={
        goals:[goal('g1','History paper','pursuit'),goal('g2','Build a reading habit','pursuit'),goal('g3','Less mindless scrolling','avoidance')],
        milestones:[['m1','g1','Choose a topic',true],['m2','g1','Find sources',true],['m3','g1','First draft',false],['m4','g1','Final edits',false],['m5','g2','Finish the first book',false]].map(([id,goal_id,title,done],i)=>({id,user_id:this.user.id,goal_id,title,order_index:i,status:done?'completed':'pending',completed_at:done?stamp:null,target_date:C.addDays(day,i*3+2)})),
        tasks:[['t1','g1','Outline the essay','10:00','m3'],['t2','g1','Write the opening paragraph','14:30','m3'],['t3','g2','Read a chapter','19:00','m5'],['t4','g2','Choose your next book',null,null]].map(([id,goal_id,title,scheduled_time,milestone_id])=>({id,user_id:this.user.id,goal_id,milestone_id,title,description:null,status:'active',recurrence_type:id==='t3'?'daily':'once',start_date:day,end_date:null,scheduled_time,created_at:stamp})),
        task_occurrences:[],
        avoidance_checkins:Array.from({length:7},(_,i)=>({id:'c'+i,user_id:this.user.id,goal_id:'g3',checkin_date:C.addDays(past,i),status:i===3?'difficult_day':'clean',note:null,created_at:stamp})),
        goal_pause_periods:[]
      };
      // Two milestones, seven check-ins and fifteen completed occurrences = 296 points.
      // Historical tasks are separate, so moving a current task never rewrites the past.
      ['Read notes','Review sources','Organize bibliography'].forEach((title,i)=>{
        const id='history-'+i,end=C.addDays(day,-1);
        const task={...this.data.tasks[0],id,title,start_date:i===2?end:past,end_date:end,
          scheduled_time:['08:00','12:00','16:00'][i],recurrence_type:'daily'};
        this.data.tasks.push(task);
        for(const item of C.recurrence(task,end)){
          this.data.task_occurrences.push({...item,id:id+'-'+item.sequence_number,task_id:id,user_id:this.user.id,
            scheduled_time:task.scheduled_time,status:'completed',completed_at:new Date(item.scheduled_date+'T12:00:00').toISOString(),note:null});
        }
      });
    }
    async changeSchedule(task,plan){
      if(!['replace','inplace','split'].includes(plan.kind))throw new Error('Unknown schedule change.');
      const next=plan.kind==='split'?await this.insert('tasks',plan.newTask):null;
      await this.update('tasks',task.id,next?plan.oldUpdate:plan.taskUpdate);
      this.data.task_occurrences=this.data.task_occurrences.filter(o=>o.status!=='pending'||!plan.removeIds.includes(o.id));
      if(plan.kind==='inplace')for(const o of this.data.task_occurrences){
        if(o.status==='pending'&&plan.retimeIds.includes(o.id))o.scheduled_time=plan.taskUpdate.scheduled_time??null;
      }
      return next;
    }
    async initialize(){return true;}
    periods(id){return this.data.goal_pause_periods.filter(p=>p.goal_id===id);}
    async refresh(through){
      const existing=new Set(this.data.task_occurrences.map(o=>o.task_id+':'+o.sequence_number)),today=C.today(this.timezone);
      for(const task of this.data.tasks){
        const goal=this.data.goals.find(g=>g.id===task.goal_id);
        if(task.status!=='active'||goal?.status!=='active')continue;
        for(const item of C.recurrence(task,through)){
          if(existing.has(task.id+':'+item.sequence_number)||C.pausedOn(item.scheduled_date,this.periods(goal.id),this.timezone))continue;
          await this.insert('task_occurrences',{...item,task_id:task.id,scheduled_time:task.scheduled_time,status:item.scheduled_date<today?'missed':'pending',completed_at:null,note:null});
        }
      }
      return this.data;
    }
    async insert(table,payload){
      const row={id:'preview-'+(++this.serial),user_id:this.user.id,created_at:new Date().toISOString(),status:table==='milestones'?'pending':'active',...payload};
      this.data[table].push(row);return row;
    }
    async update(table,id,payload,expected){
      const row=this.data[table].find(r=>r.id===id);
      if(!row)throw new Error('This sample item no longer exists.');
      if(table==='task_occurrences'&&expected){
        const keys=['status','scheduled_date','completed_at'];
        if('scheduled_time' in payload)keys.push('scheduled_time');
        if(keys.some(k=>(row[k]??null)!==(expected[k]??null)))throw Object.assign(new Error('This task changed elsewhere. Your change wasn’t applied.'),{code:'STALE_OCCURRENCE'});
      }
      Object.assign(row,payload);return row;
    }
    async remove(table,id){
      if(table==='goals'){
        for(const task of [...this.data.tasks].filter(t=>t.goal_id===id))await this.remove('tasks',task.id);
        for(const child of ['milestones','avoidance_checkins','goal_pause_periods'])this.data[child]=this.data[child].filter(r=>r.goal_id!==id);
      }
      if(table==='tasks')this.data.task_occurrences=this.data.task_occurrences.filter(o=>o.task_id!==id);
      if(table==='milestones')this.data.tasks.filter(t=>t.milestone_id===id).forEach(t=>{t.milestone_id=null;});
      this.data[table]=this.data[table].filter(r=>r.id!==id);
    }
    async transition(id,status){
      const stamp=new Date().toISOString(),open=this.periods(id).find(p=>!p.resumed_at);
      if(status==='active'&&open)open.resumed_at=stamp;
      if(status!=='active'&&!open)await this.insert('goal_pause_periods',{goal_id:id,paused_at:stamp,resumed_at:null});
      await this.update('goals',id,{status});
    }
    async checkin(goal,date,status,note){
      C.parseDate(date);const today=C.today(this.timezone);
      if(date>today||date<goal.start_date||C.pausedOn(date,this.periods(goal.id),this.timezone))throw new Error('Choose an active tracking date through today.');
      if(date===today&&status==='missed')throw new Error('Today is not over yet.');
      const payload={goal_id:goal.id,checkin_date:date,status,note:note.trim()||null},old=this.data.avoidance_checkins.find(c=>c.goal_id===goal.id&&c.checkin_date===date);
      if(old)Object.assign(old,payload);else await this.insert('avoidance_checkins',payload);
    }
  }
  root.PlannerData=PreviewData;
})(globalThis);
