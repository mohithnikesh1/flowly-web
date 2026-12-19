const C = require('../planner-core.js');
const PlannerData = require('../planner-data.js');
class Query {
  constructor(client,table){this.c=client;this.table=table;this.filters=[];this.op='read';this.orders=[];}
  select(){return this;} eq(k,v){this.filters.push(r=>r[k]===v);return this;} in(k,v){this.filters.push(r=>v.includes(r[k]));return this;} order(k){this.orders.push(k);return this;}
  is(k,v){this.filters.push(r=>(r[k]??null)===v);return this;}
  range(a,b){this.bounds=[a,b];return this;} maybeSingle(){this.one=true;return this;} single(){this.one=true;this.required=true;return this;}
  insert(rows){this.op='insert';this.rows=Array.isArray(rows)?rows:[rows];return this;}
  upsert(rows,options){this.insert(rows);this.op='upsert';this.options=options;return this;}
  update(changes){this.op='update';this.changes=changes;return this;}
  delete(){this.op='delete';return this;}
  async then(resolve,reject){try{return resolve(this.exec());}catch(e){if(reject)return reject(e);throw e;}}
  exec(){
    if(this.c.fail===this.table)return {data:null,error:{message:'Simulated database error'}};
    const source=this.c.tables[this.table]||(this.c.tables[this.table]=[]);
    // Simulated ownership restriction for repository logic tests. Not a real RLS test.
    let selected=source.filter(r=>(this.table==='profiles'?r.id===this.c.uid:r.user_id===this.c.uid)&&this.filters.every(f=>f(r)));
    if(this.op==='insert'||this.op==='upsert'){
      selected=[];
      for(const row of this.rows){
        const columns=(this.options?.onConflict||'id').split(',');const existing=source.find(r=>columns.every(k=>r[k]===row[k]));
        if(existing&&this.op==='upsert'){if(!this.options.ignoreDuplicates){Object.assign(existing,row);selected.push(existing);}continue;}
        const record={id:'generated-'+(++this.c.counter),...row};source.push(record);selected.push(record);
      }
    }else if(this.op==='update'){
      this.c.beforeUpdate?.(this.table,source);
      selected=source.filter(r=>r.user_id===this.c.uid&&this.filters.every(f=>f(r)));selected.forEach(r=>Object.assign(r,this.changes));
    }else if(this.op==='delete'){this.c.tables[this.table]=source.filter(r=>!selected.includes(r));}
    else{for(const k of this.orders)selected.sort((a,b)=>String(a[k]).localeCompare(String(b[k])));if(this.bounds)selected=selected.slice(this.bounds[0],this.bounds[1]+1);}
    if(this.required&&!selected.length)return{data:null,error:{message:'No row'}};
    return{data:structuredClone(this.one?(selected[0]||null):selected),error:null};
  }
}
function setup(){
  const date=C.today('UTC'),uid='user1';
  const tables={profiles:[{id:uid,timezone:'UTC'}],goals:[{id:'g1',user_id:uid,status:'active',goal_type:'pursuit',title:'Pursuit',created_at:new Date().toISOString()}],tasks:[{id:'t1',user_id:uid,goal_id:'g1',status:'active',start_date:C.addDays(date,-2),end_date:null,recurrence_type:'daily',scheduled_time:null}],milestones:[],task_occurrences:[],avoidance_checkins:[],goal_pause_periods:[]};
  const client={uid,tables,counter:0,from(t){return new Query(this,t);},auth:{getSession:async()=>({data:{session:{user:{id:uid,email:'test@example.com'}}},error:null})},rpc:async()=>({data:1,error:null})};
  const db=new PlannerData(client);db.user={id:uid};db.timezone='UTC';return{db,client,date,uid};
}

module.exports={Query,setup};
