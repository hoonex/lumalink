'use strict';
// Deterministic camera-like frames. Sizes are pixel footprints, never distances.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const nominal={fps:30,service:17,size:7,jitter:3,move:1,noise:2};
const switchOnly={...nominal,transition:3060};
const cases={baseline:nominal,switchOnly, gapOnly:{...switchOnly,gap:true}, geometryOnly:{...switchOnly,geometry:true}, combined:{...switchOnly,gap:true,geometry:true}, emptyGap:{...switchOnly,gap:true,empty:true}, emptyGeometry:{...switchOnly,geometry:true,empty:true}, emptyCombined:{...switchOnly,gap:true,geometry:true,empty:true}};
const extra={
  west:{...switchOnly,geometry:true,jumpX:-7,jumpY:3},
  south:{...switchOnly,geometry:true,jumpX:2,jumpY:5},
  smallAmbient:{...switchOnly,geometry:true,ambient:true,size:5,move:2,gain:.63,jumpX:5,jumpY:-3,shrink:1},
  nearbyFalse:{...switchOnly,geometry:true,empty:true,ambient:true,jumpX:5,jumpY:3},
};
function sourceAt(dir){
 return ['codec','tracker','fec','screen','calibration','capture'].map(f=>fs.readFileSync(path.join(dir,f+'.js'),'utf8')).join('\n')
 .replace('const WIDTH = 160, HEIGHT = 120;', 'const WIDTH = 56, HEIGHT = 42;');
}
function run(opt,seed,candidate){
  const nx=WIDTH,ny=HEIGHT,pixels=new Uint8ClampedArray(nx*ny*4),reader=new ScreenTracker();
  const msg=new TextEncoder().encode('안녕'),packet=transmitScreenPackets(msg,[3,11,29,seed])[0];
  const palette=SCREEN_COLORS.map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)));
  const q=candidate?new LatestFrame():null;
  let prevMedia=null,maxInputGap=0,inputGapAcrossTransition=null,lastBefore=null,firstAfter=null;
  let start=430+seed*17,nextDone=Infinity,idx=0,decoded=0,input=0,ready=null,result,stage=0,invalid=0,rnd=seed*98917+17;
  function random(){rnd=(Math.imul(rnd,1664525)+1013904223)>>>0;return rnd/4294967296}
  function process(f){
    let r=reader.frame(f.pixels,f.media);decoded++;
    stage=Math.max(stage,r.message!==undefined?4:r.locked?3:r.period?2:r.activity?1:0);
    invalid=Math.max(invalid,reader.failures);
    if(r.message)result={message:r.message,at:f.media};
  }
  function finishUntil(now){
    while(ready&&nextDone<=now&&!result){
      process(ready);
      ready=q?.complete(nextDone)||null;
      nextDone=ready?nextDone+opt.service:Infinity;
    }
  }
  for(let t=0;t<=start+packet.length*220+450&&!result;t+=1000/(t>=start+(opt.transition??Infinity)?60:opt.fps)+(random()-.5)*opt.jitter*2){
    finishUntil(t);
    if(result)break;
    const ix=idx++;
    if(opt.dropBurst&&((ix+seed)%109===0||(ix+seed)%109===1))continue;
    const pulse=t-start,s=Math.floor(pulse/220),inSlot=pulse-s*220;
    const since=pulse-(opt.transition??Infinity);
    const absent=since>=0&&since<150&&opt.gap;
    const shifted=since>=0&&opt.geometry;
    const active=!opt.empty&&!(opt.outage&&s>=23&&s<40)&&s>=0&&s<packet.length&&inSlot<120;
    const previous=s>=0&&s<packet.length?palette[packet[s]]:[0,0,0];
    // Blur from integration near each edge and variable exposure across a send.
    const edgeGain=Math.max(0,Math.min(1,(inSlot+9)/21,(130-inSlot)/24));
    const gain=(opt.gain||.78)*(opt.ambient?(.76+.24*Math.cos(t/950+seed)):.96);
    const bg=opt.ambient?Math.round(19*Math.sin(t*2*Math.PI*.053)+11*Math.sin(t/750)):0;
    const cx=Math.round(21+seed%4+(shifted?(opt.jumpX??6):0)+opt.move*Math.sin(t/830+seed)),cy=Math.round(19+(shifted?(opt.jumpY??-3):0)+opt.move*.7*Math.cos(t/630+seed));
    const target=(opt.size-(shifted?(opt.shrink??2):0))/2;
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const at=(y*nx+x)*4,noise=Math.round((random()-.5)*2*(opt.noise||0));
      const dx=Math.abs(x-cx),dy=Math.abs(y-cy);
      const weight=active&&dx<=target&&dy<=target?edgeGain*(Math.max(dx,dy)<target-.5?1:.52):0;
      const distractor=x>nx*.72&&x<nx*.88&&y>ny*.22&&y<ny*.47;
      const cycling=distractor&&(Math.floor((t+seed*61)/147)%3===0);
      for(let c=0;c<3;c++){
        const floor=[39,47,54][c]+bg+noise+(x>nx*.54?7:0);
        const signal=opt.white?255:opt.glare&&dx<=1&&dy<=1?255:previous[c]*gain*[1.05,.87,1.03][c];
        pixels[at+c]=floor+(cycling?[68,19,102][c]:0)+weight*signal;
      }
      pixels[at+3]=255;
    }
    // Still generate dropped samples to keep the historical RNG consumption and
    // cadence paired across input variants. Do not submit missing frames.
    if(absent)continue;
    if(prevMedia!==null)maxInputGap=Math.max(maxInputGap,t-prevMedia);
    if(since<0)lastBefore=t;
    else if(firstAfter===null){firstAfter=t;inputGapAcrossTransition=t-lastBefore;}
    prevMedia=t;
    input++;
    if(ready&&!q)continue;
    const f={wall:t,media:t,pixels:pixels.slice()};
    const go=q?q.offer(f):f;
    if(go){ready=go;nextDone=t+opt.service}
  }
  finishUntil(Infinity);
  return {result,stage,input,decoded,invalid,inputGapAcrossTransition,maxInputGap};
}
function evaluate(dir,opt,seed,queued){
 return vm.runInNewContext(sourceAt(dir)+'\n('+run.toString()+')('+JSON.stringify(opt)+','+seed+','+queued+')',{TextEncoder,TextDecoder});
}
for(const [name,opt] of Object.entries(process.env.LUMA_HOLDOUT==='1'?extra:cases)){
 if(process.env.LUMA_SCENARIO&&process.env.LUMA_SCENARIO!==name)continue;
 const runs=Number(process.env.LUMA_RUNS||8), stats={correct:0,wrong:0,stages:[0,0,0,0,0],receivedAtMs:[],bySeed:[]};
 for(let seed=1;seed<=runs;seed++){
   const trial=evaluate(process.env.LUMA_DIST||'dist',opt,seed,true);
   if(trial.result?.message==='안녕'&&!opt.empty){stats.correct++;stats.receivedAtMs.push(Math.round(trial.result.at))}
   else if(trial.result)stats.wrong++;
   stats.stages[trial.stage]++;
   stats.bySeed.push({seed,stage:trial.stage,ms:trial.result?Math.round(trial.result.at):null,gapMs:trial.inputGapAcrossTransition===null?null:Math.round(trial.inputGapAcrossTransition*100)/100,maxGapMs:Math.round(trial.maxInputGap*100)/100});
 }
 assert.equal(stats.wrong,0,name);
 if(name==='baseline'||process.env.LUMA_REQUIRE_EXACT==='1'&&!opt.empty)assert.equal(stats.correct,runs,name);
 if(opt.empty)assert.equal(stats.correct,0);
 if(opt.transition!==undefined)for(const r of stats.bySeed){
   assert(Number.isFinite(r.gapMs), name);
   assert(opt.gap?r.gapMs>=150&&r.gapMs<205:r.gapMs>0&&r.gapMs<39,JSON.stringify([name,r]));
 }
 console.log(JSON.stringify({name,runs,...stats}));
}
