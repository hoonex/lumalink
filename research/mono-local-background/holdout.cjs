'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=process.env.LUMA_SOURCE_DIR||path.resolve(__dirname,'../.sites-checkout/dist');
const src=['codec','tracker','fec','screen','calibration'].map(x=>fs.readFileSync(path.join(dir,x+'.js'),'utf8')).join('\n');
const {monoCells,LightChannel,OpticalTracker,WIDTH,HEIGHT}=new Function(src+'\nreturn {monoCells,LightChannel,OpticalTracker,WIDTH,HEIGHT}')();
const names={
 pairedDrift:{ambient:'step',diff:6,gradient:true},
 strongerLocalDrift:{ambient:'step',diff:18,gradient:true},
 strongLocalDrift:{ambient:'step',diff:34,gradient:true},
 briefOffset:{ambient:'step',diff:6,gradient:true,motion:true},
 majorityRingOccluded:{ambient:'step',diff:6,gradient:true,occluder:true},
 majorityRingNoTarget:{ambient:'step',diff:6,gradient:true,occluder:true,sender:'none'},
 weakWithDrift:{ambient:'step',diff:6,gradient:true,boost:19},
 wideDecoyOnly:{ambient:'step',diff:6,gradient:true,wideDecoy:true,sender:'none'},
};
const x=73,y=49,tag=[20,158,81,114],foreign=[20,158,81,115],times=(w,at)=>Math.floor(at/480)>=0&&Math.floor(at/480)<w.length&&at%480<w[Math.floor(at/480)][0];
const step=(t,seed)=>[20,157,43,128,64,102][Math.floor((t+seed*93)/940)%6];
const keep=(s,c)=>s>=c-3&&s<=c+3;
const sample=(pix,x,y,r)=>{let n=0,s=0;for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){s+=pix[(y+j)*WIDTH+x+i];n++}return s/n};
const ring=[];for(let dy=-8;dy<=8;dy+=2)for(let dx=-8;dx<=8;dx+=2)if(Math.max(Math.abs(dx),Math.abs(dy))===8)ring.push([(y+dy)*WIDTH+x+dx,dx,dy]);
function run(spec,seed){
 const data=new TextEncoder().encode(spec.data||''),cells=monoCells(data,tag),other=monoCells(data,foreign),current=new OpticalTracker();current.select((x+.5)/WIDTH,(y+.5)/HEIGHT);
 const fixed=new LightChannel(0,0),local=new LightChannel(0,0);
 const pix=new Uint8Array(WIDTH*HEIGHT);const traces={full:[],raw:[],local:[]},measures={rawRange:[255,0],localRange:[255,0],locks:{full:0,raw:0,local:0}};
 const start=700+13*seed,goal=spec.data||'';
 let last=0;
 for(let i=0,t=0;t<start+Math.max(cells.length,other.length)*480+500;t+=1000/24+((i++%5)-2)*2.1){
  const since=t-start;
  const base= spec.ambient==='step'?step(t,seed): spec.ambient==='slow'?90+72*Math.sin(t/1610+seed*.71):spec.ambient==='clipped'?214+40*Math.sin(t/500+seed*.41):34;
  pix.fill(Math.max(0,Math.min(255,Math.round(base))));
  const lit=spec.sender==='none'?false:times(spec.sender==='foreign'?other:cells,since);
  for(let j=-9;j<=9;j++)for(let k=-9;k<=9;k++){
    const motion=spec.motion&&since>=8000&&since<=10000;
    const target=keep(k,motion?2:0)&&keep(j,motion?-2:0);
    const localDrift=target?Math.round((spec.diff||0)*Math.sin(t/540+seed*.7)):0;
    const gradient=spec.gradient&&(k*.56+j*.77)*Math.sin(t/839+seed*.27);
    const ambientLocal=localDrift+gradient;
    const bump=target&&lit?(spec.boost||55):0;
    const occlusion=spec.occluder&&(k<-4||j>4)&&Math.abs(Math.sin(t/703+seed*.31))>.43?-46:0;
    const neighbor=spec.wideDecoy&&k>=3&&j<=1&&times(other,since-194)?58:0;
    const nuisance=spec.clutter==='ring'&&k>=6&&j<=1&&times(other,since-320)?85:0;
    pix[(y+j)*WIDTH+x+k]=Math.max(0,Math.min(255,Math.round(base+ambientLocal+bump+nuisance+occlusion+neighbor+((k+2*j+30)%3-1))));
  }
  if(spec.clutter==='far'&&times(other,since-137))for(let j=-3;j<=3;j++)for(let k=-3;k<=3;k++)pix[(y+4+j)*WIDTH+x+16+k]=Math.min(255,Math.round(base+65));
  const raw=sample(pix,x,y,1),entries=ring.map(([i])=>pix[i]).sort((a,b)=>a-b),background=(entries[15]+entries[16])/2;
  const corrected=raw-background;
  const dt=t-last;last=t;
  for(const [k,v] of [['rawRange',raw],['localRange',corrected]]){const range=measures[k];range[0]=Math.min(range[0],v);range[1]=Math.max(range[1],v)}
  for(const [k,r,isLocked] of [['full',current.frame(pix,t),current.channels.some(c=>c.receiving)],['raw',fixed.sample(raw,t,dt),fixed.receiving],['local',local.sample(corrected,t,dt),local.receiving]]){
   if(isLocked)measures.locks[k]++;
   if(r?.message!==undefined){
     assert(r.receipt);
     const who=r.receipt.join()===tag.join()?'target':r.receipt.join()===foreign.join()?'foreign':'unknown';
     traces[k].push({who,message:r.message,isTarget:who==='target'&&r.message===goal,ms:Math.round(since)});
   }
  }
 }
 return {seed,measures,traces};
}
for(const [name,spec] of Object.entries(names)){
 if(process.env.LUMA_CASE&&process.env.LUMA_CASE!==name)continue;
 const outcomes=Array.from({length:6},(_,seed)=>run(spec,seed));
 if(spec.sender==='none'||spec.sender==='foreign')assert(outcomes.every(r=>Object.values(r.traces).every(events=>events.every(e=>!e.isTarget))));
 console.log(JSON.stringify({name,spec,outcomes}));
}
