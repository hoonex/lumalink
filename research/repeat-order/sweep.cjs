'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const dist=process.env.LUMA_SOURCE_DIR||'dist';
const modules=['codec','tracker','fec','screen','calibration'];
const code=modules.map(n=>fs.readFileSync(path.join(dist,n+'.js'),'utf8')).join('\n')
  .replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 56, HEIGHT = 42;');
assert(code.includes('const WIDTH = 56, HEIGHT = 42;'));
const {ScreenTracker,WIDTH,HEIGHT,screenPackets,transmitScreenPackets,screenPassTiming,SCREEN_COLORS,screenDuration}=new Function(
  'TextEncoder','TextDecoder',code+'\nreturn {ScreenTracker,WIDTH,HEIGHT,screenPackets,transmitScreenPackets,screenPassTiming,SCREEN_COLORS,screenDuration};'
)(TextEncoder,TextDecoder);
const palette=SCREEN_COLORS.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
const regimes=['clean','late','singleBurst','recurrentBurst','lateAndBurst','noLight'];
const strings=['안녕하세요','반갑습니다','가나다라마'];
function prng(seed){let n=seed>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/2**32};}
const scope=24;
const tailMs=Number(process.env.LUMA_TAIL_MS||0);
assert([0,500].includes(tailMs),'LUMA_TAIL_MS must be 0 or 500');
function makeFixtures(){
 const fixtures=[];
 for(let c=0;c<regimes.length;c++){
  const family=regimes[c],N=['clean','noLight'].includes(family)?6:scope;
  for(let row=0;row<N;row++){
   const seed=631000+c*561+row*127,rnd=prng(seed);
   // Within-bin jitter is frozen. Every arm gets precisely the same start, camera phase and wall-clock occlusion windows.
   const phase=(row+.12+rnd()*.76)/N, length=[6000,12000,18000][(row*5+c)%3];
   const r=(row*7+5)%N,latePhase=(r+.12+rnd()*.76)/N;
   const captureOutside=33000, burstOutside=95000;
   const entry={family,row,seed,phase:+phase.toFixed(5),fps:[24,30][(row+c)%2],jitter:[4,8,4][row%3],cameraPhase:Math.round(rnd()*47),message:strings[(row+c)%3]};
   if(family==='late')entry.captureAfter=Math.round(phase*44120);
   if(family==='lateAndBurst')entry.captureAfter=Math.round(latePhase*captureOutside);
   if(family==='singleBurst'||family==='lateAndBurst')entry.burst=[Math.round(phase*burstOutside),length];
   if(family==='recurrentBurst')entry.recurrent=[phase,[.16,.23,.30][row%3]];
   if(family==='noLight')entry.empty=true;
   fixtures.push(entry);
  }
 }
 return fixtures;
}
const fixturesPath=process.env.LUMA_FIXTURES||path.join(__dirname,'fixtures.json');
if(process.argv.includes('--fixtures')){
 process.stdout.write(JSON.stringify(makeFixtures(),null,2)+'\n');process.exit(0);
}
function timeline(message,tag,alternate){
 const data=new TextEncoder().encode(message),fast=transmitScreenPackets(data,tag),slow=screenPackets(data,tag),chunks=[],passes=[];
 assert.equal(data.length,15);assert.equal(fast.length,2);assert.equal(fast[0].length,fast[1].length);
 let t=0;
 for(let p=1;p<=3;p++){
   const start=t,[on,off]=screenPassTiming(data.length,p);
   for(const i of alternate&&p===2?[1,0]:[0,1]){
    t+=500;
    const packet=(p%3===0?slow:fast)[i];
    chunks.push({p,i,t,on,period:on+off,packet,end:t+packet.length*(on+off)});
    t+=packet.length*(on+off);
   }
   passes.push([start,t]);
 }
 assert.equal(t,155880);
 assert.equal(passes[0][1],screenDuration(data.length).milliseconds);
 return {chunks,passes,end:t};
}
function read(trial){
 const rnd=prng(trial.seed+998),tag=[7,49,22,trial.row],base=timeline(trial.message,tag,false),alt=timeline(trial.message,tag,true);
 assert.deepEqual(base.passes,alt.passes);
 const arms=[base,alt].map(t=>({t,rx:new ScreenTracker(),idx:0,exact:false,done:null,firstPart:null,firstPass:null,bytes:0,wrong:false}));
 const occlusion=trial.recurrent?base.passes.map(([s,e])=>{
    const [at,fraction]=trial.recurrent;return [s+Math.round((e-s)*at),Math.round(fraction*(e-s))];
 }):trial.burst?[trial.burst]:[];
 const pixels=new Uint8ClampedArray(WIDTH*HEIGHT*4);
 let frames=0,blocked=0;
 for(let now=trial.cameraPhase;now<=base.end+tailMs;now+=1000/trial.fps+(rnd()-.5)*trial.jitter){
   if(now<(trial.captureAfter||0))continue;
   frames++;
   const isDark=trial.empty||occlusion.some(([at,length])=>now>=at&&now<at+length);
   if(isDark)blocked++;
   const illum=Math.round(39+4*Math.sin(now/6500+trial.row));
   const cx=23+Math.round(1.4*Math.sin(now/910+trial.row)),cy=19+Math.round(1.1*Math.sin(now/690+trial.row));
   for(const a of arms){
     if(a.done!==null)continue;
     while(a.idx<a.t.chunks.length&&a.t.chunks[a.idx].end<=now)a.idx++;
     const chunk=a.t.chunks[a.idx];
     const elapsed=now-(chunk?.t??Infinity),si=Math.floor(elapsed/(chunk?.period??1)),inPulse=elapsed>=0?elapsed%(chunk?.period??1):-1;
     const color=!isDark&&inPulse>=0&&inPulse<chunk.on?palette[chunk.packet[si]]:null;
     pixels.fill(illum);
     if(color){
       const duty=Math.max(0,Math.min(1,(inPulse+14)/25,(chunk.on-inPulse+9)/22));
       for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
         const j=((cy+dy)*WIDTH+cx+dx)*4, strength=(Math.max(Math.abs(dx),Math.abs(dy))<=2?.78:.43)*duty;
         for(let k=0;k<3;k++)pixels[j+k]=illum+color[k]*strength;
       }
     }
     const f=a.rx.frame(pixels,now),part=a.rx.assemblies.get(tag.join('.')+':15');
     if(part?.bytes>a.bytes){a.bytes=part.bytes;a.firstPart??=Math.round(now);}
     if(f.message!==undefined){a.done=Math.round(now);a.firstPass=chunk?.p??null;
       a.exact=f.message===trial.message&&f.receipt?.join('.')===tag.join('.');
       a.wrong=!a.exact;if(a.exact)a.bytes=15;}
   }
   if(arms.every(a=>a.done!==null))break;
 }
 return {trial,occlusion,frames,blocked,baseline:result(arms[0],trial),alternate:result(arms[1],trial)};
}
function result({done,firstPart,firstPass,bytes,exact,wrong},trial){
 return {done,afterListen:done===null?null:done-(trial.captureAfter||0),firstPart,firstPass,bytes,exact,wrong};
}
const fixtureRows=JSON.parse(fs.readFileSync(fixturesPath,'utf8'));
assert.deepEqual(fixtureRows,makeFixtures());
for(const t of fixtureRows){
  if(process.env.LUMA_FAMILY&&process.env.LUMA_FAMILY!==t.family)continue;
  const r=read(t);
  assert(!r.baseline.wrong&&!r.alternate.wrong);
  if(t.family==='clean')assert(r.baseline.exact&&r.alternate.exact);
  if(t.family==='noLight')assert.equal(r.baseline.bytes+r.alternate.bytes,0);
  console.log(JSON.stringify(r));
}
