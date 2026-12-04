'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=process.env.LUMA_SOURCE_DIR||'dist';
const api=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync(path.join(dir,n+'.js'),'utf8')).join('\n')
 .replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 56, HEIGHT = 42;');
assert(api.includes('const WIDTH = 56, HEIGHT = 42;'));
const scenarios=['clean','clustered','steady','noSignal'];
function trial(seed,scenario){
 const data=new TextEncoder().encode('안녕하세요'),tag=[7,9,12,seed];
 const make=()=>({rx:new ScreenTracker(),done:null,got:0,header:false,wrong:false});
 const results={pts:make(),nominal30:make(),globalAverage:make()};
 const rgb=SCREEN_COLORS.map(s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)));
 const frames=[],timeline=[];let t=800,random=(seed*12327+124)>>>0;
 const rand=()=>{random=(Math.imul(random,1664525)+1013904223)>>>0;return random/2**32};
 for(let pass=1;pass<=1;pass++){
   const [on,off]=screenPassTiming(data.length,pass);
   for(const p of transmitScreenPackets(data,tag)){
     t+=375;
     for(const s of p){timeline.push({start:t,off:t+on,end:t+on+off,s});t+=on+off;}
   }
 }
 const clusteredWindows=[[1800,1900],[5100,5233],[8400,8533],[14200,14300],
                         [25600,25733],[28700,28833],[35200,35300],[39900,40033]];
 let slot=0,all=0;
 for(let now=0;now<=t+500;now+=1000/30+(rand()-.5)*4,all++){
   if(scenario==='clustered'&&clusteredWindows.some(([a,b])=>now>=a&&now<b))continue;
   if(scenario==='steady'&&all%8===3)continue;
   while(slot<timeline.length&&timeline[slot].end<=now)slot++;
   const p=timeline[slot],color=scenario!=='noSignal'&&p&&now>=p.start&&now<p.off?rgb[p.s]:null;
   frames.push({now,color,phase:slot});
 }
 const interval=(frames.at(-1).now-frames[0].now)/(frames.length-1);
 const f=new Uint8ClampedArray(4*WIDTH*HEIGHT),goal='안녕하세요';let maxGap=0;
 for(let i=0;i<frames.length;i++){
   const {now,color}=frames[i],cx=24+Math.round(.8*Math.sin(now/1800+seed)),cy=20+Math.round(.5*Math.sin(now/1120));
   if(i)maxGap=Math.max(maxGap,now-frames[i-1].now);
   for(let y=0,j=0;y<HEIGHT;y++)for(let x=0;x<WIDTH;x++,j+=4){
     const r=Math.max(Math.abs(x-cx),Math.abs(y-cy)),weight=r<=2?.75:r<=3?.28:0;
     const ripple=(rand()-.5)*3;
     for(let k=0;k<3;k++)f[j+k]=34+k*2+ripple+weight*(color?.[k]??0);
     f[j+3]=255;
   }
   const clocks={pts:now,nominal30:i*1000/30,globalAverage:i*interval};
   for(const [clock,v] of Object.entries(results)){
     if(v.done!==null)continue;
     const r=v.rx.frame(f,clocks[clock]);
     v.header||=!!r.locked;
     const partial=v.rx.assemblies.get(tag.join('.')+':'+data.length);
     v.got=Math.max(v.got,partial?.bytes??0);
     if(r.message!==undefined){
       v.done=Math.round(now);v.wrong=r.message!==goal||[...r.receipt].join('.')!==tag.join('.');
       if(!v.wrong)v.got=data.length;
     }
   }
 }
 return {frames:frames.length,dropped:all-frames.length,maxGap:Math.round(maxGap),...Object.fromEntries(Object.entries(results).map(([k,{rx,...rest}])=>[k,rest]))};
}
const seeds=Array.from({length:Number(process.env.LUMA_RUNS||8)},(_,i)=>i+1);
const evaluate=new Function('TextEncoder','TextDecoder',api+'\nreturn ('+trial.toString()+')')(TextEncoder,TextDecoder);
for(const s of scenarios){
 const rows=seeds.map(seed=>evaluate(seed,s));
 for(const r of rows)for(const k of ['pts','nominal30','globalAverage']){
   assert(!r[k].wrong);
   if(s==='clean')assert.notEqual(r[k].done,null);
   if(s==='noSignal')assert.equal(r[k].done,null);
 }
 console.log(JSON.stringify({case:s,rows}));
}
