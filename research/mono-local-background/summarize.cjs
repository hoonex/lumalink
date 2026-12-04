'use strict';
const fs=require('node:fs');
for(const path of process.argv.slice(2)){
console.log(path);
for(const line of fs.readFileSync(path,'utf8').trim().split('\n')){
 const x=JSON.parse(line);
 const out={case:x.name,trials:x.outcomes.length};
 for(const arm of ['full','raw','local']){
  const list=x.outcomes.map(y=>y.traces[arm]);
  const first=list.map(o=>o.find(p=>p.isTarget)?.ms).filter(p=>p!==undefined);
  const others=list.flat().filter(p=>!p.isTarget);
  out[arm]={exact:first.length,timingMs:first.length?[Math.min(...first),Math.max(...first)]:null,other:others.length,otherTags:[...new Set(others.map(p=>p.who))]};
 }
 console.log(JSON.stringify(out));
}
}
