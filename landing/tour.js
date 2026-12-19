// Monday is column zero, as in the planner's week view. Each example can be
// replayed directly, so derive both the week and daily list from the same step.
const fixed = [
  {day:0, title:'Read notes', hour:8, done:true, color:'#26ad59'},
  {day:1, title:'Team sync', hour:9, color:'#635ce5'},
  {day:2, title:'Lunch', hour:12.5, color:'#3793dc'},
  {day:3, title:'Yoga', hour:10, color:'#26ad59'},
  {day:4, title:'Present', hour:11, color:'#ec627e'},
  {day:5, title:'Brunch', hour:10, color:'#e18732'},
  {day:6, title:'Run', hour:8, color:'#26ad59'}
];
const piano = {title:'Piano practice',hour:16.5,color:'#635ce5'};
const additions = [
  {day:2,title:'Coffee with Jo',hour:11,color:'#e18732'},
  {day:1,title:'Outline',hour:13,color:'#ec627e'},
  {day:2,title:'Make slides',hour:14,color:'#ec627e'},
  {day:3,title:'Rehearse',hour:15,color:'#ec627e'}
];

export function weekAt(step) {
  const tasks = [...fixed, {...piano,day:step ? 3 : 1}, ...additions.slice(0,Math.max(0,step-1))];
  return tasks.sort((a,b)=>a.hour-b.hour);
}

// Times in milliseconds. Each stop names the task carried to that day.
export const scenes = [
  {duration:5600, start:0, day:1, stops:[{at:3450, day:3, task:piano}]},
  {duration:5600, start:1, day:2, stops:[{at:2700, day:2, task:additions[0]}]},
  {duration:8000, start:2, day:1, stops:additions.slice(1).map(task=>({at:2000*task.day, day:task.day, task}))}
];
