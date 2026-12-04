'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const rows=fs.readFileSync(process.argv[2]||path.join(__dirname,'results.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const horizon=155880;
const quantiles=(items,p)=>{
 const d=items.slice().sort((a,b)=>(a??Infinity)-(b??Infinity));
 return d[Math.max(0,Math.ceil(p*d.length)-1)];
};
const stats=rs=>{
 const values=(rs,k)=>rs.map(r=>r[k]);
 const group=arm=>{const blob=values(rs,arm), done=values(blob,'done'), after=values(blob,'afterListen'), ends=after.filter(Number.isFinite);
  return {count:blob.filter(a=>a.exact).length,wrong:blob.filter(a=>a.wrong).length,
    byPass:[1,2,3].map(p=>blob.filter(a=>a.firstPass===p).length), darkTail:blob.filter(a=>a.exact&&a.done>horizon).length,
    p50FromSend:quantiles(done,.5),p90FromSend:quantiles(done,.9),p50FromListen:quantiles(after,.5),p90FromListen:quantiles(after,.9),
    finishedOnlyP50FromListen:quantiles(ends,.5),finishedOnlyP90FromListen:quantiles(ends,.9)};
 };
 const diff={altEarlier:0,baseEarlier:0,tied:0,altOnly:0,baseOnly:0,bothMiss:0},delta=[];
 for(const r of rs){
   const a=r.alternate.done,b=r.baseline.done;
   if(a!==null&&b===null)diff.altOnly++;
   else if(b!==null&&a===null)diff.baseOnly++;
   else if(a===null&&b===null)diff.bothMiss++;
   else{delta.push(a-b);if(a<b)diff.altEarlier++; else if(a>b)diff.baseEarlier++;else diff.tied++}
 }
 assert.equal(Object.values(diff).reduce((x,y)=>x+y,0),rs.length);
 const before=deadline=>Object.fromEntries(['baseline','alternate'].map(k=>[k,rs.filter(r=>r[k].done!==null&&r[k].done<=deadline).length]));
 const d=delta.filter(x=>x!==0);
 return {n:rs.length,baseline:group('baseline'),alternate:group('alternate'),pair:diff,nonzeroDeltaMs:d.length?[Math.min(...d),Math.max(...d)]:[],
    finishedBy:Object.fromEntries([44120,78000,111760,horizon].map(t=>[t,before(t)]))};
};
const groups={};
for(const r of rows)(groups[r.trial.family]??=[]).push(r);
for(const [family,rs] of Object.entries(groups))console.log(JSON.stringify({family,...stats(rs)}));
const challenges=rows.filter(r=>!['clean','noLight'].includes(r.trial.family));
console.log(JSON.stringify({family:'challenges',...stats(challenges)}));
