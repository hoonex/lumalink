'use strict';
// Deterministic camera-like frames. Sizes are pixel footprints, never distances.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const nominal={fps:30,service:17,size:7,jitter:3,move:1,noise:2};
const switchOnly={...nominal,transition:3060};
const fixture={...switchOnly,geometry:true};
const cases={
  clear:fixture,
  oneNearby:{...fixture,clutter:[[4,5,0]]},
  twoNearby:{...fixture,clutter:[[4,5,0],[-5,-5,1]]},
  innerDecoy:{...fixture,clutter:[[-3,2,0]]},
  twoWithGap:{...fixture,gap:true,clutter:[[4,5,0],[-5,-5,1]]},
  emptyTwo:{...fixture,empty:true,clutter:[[4,5,0],[-5,-5,1]]},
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
    // No legitimate preamble for the decoys: after the source jump, emit unrelated
    // colors on a short, staggered cadence. Coordinates are analysis-grid pixels.
    const decoys=since>=0&&since<3000?(opt.clutter??[]).map(([x,y,k])=>({
      x:21+seed%4+x,y:19+y,
      rgb:palette[(Math.floor((since+k*48)/185)+2*k)%4],
      on:(since+k*36)%185<105,
    })).filter(d=>d.on):[];
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const at=(y*nx+x)*4,noise=Math.round((random()-.5)*2*(opt.noise||0));
      const dx=Math.abs(x-cx),dy=Math.abs(y-cy);
      const shadow=decoys.find(d=>Math.abs(x-d.x)<=2&&Math.abs(y-d.y)<=2);
      const weight=active&&dx<=target&&dy<=target?edgeGain*(Math.max(dx,dy)<target-.5?1:.52):0;
      const distractor=x>nx*.72&&x<nx*.88&&y>ny*.22&&y<ny*.47;
      const cycling=distractor&&(Math.floor((t+seed*61)/147)%3===0);
      for(let c=0;c<3;c++){
        const floor=[39,47,54][c]+bg+noise+(x>nx*.54?7:0);
        const signal=opt.white?255:opt.glare&&dx<=1&&dy<=1?255:previous[c]*gain*[1.05,.87,1.03][c];
        pixels[at+c]=floor+(cycling?[68,19,102][c]:0)+weight*signal+(shadow?shadow.rgb[c]*.66:0);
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
const [, , v49Dist, v50Dist]=process.argv;
if(!v49Dist||!v50Dist)throw Error('Usage: node scripts/test-clutter-holdout.cjs <v49 dist> <v50 dist>');
const sourceDirs={v49:v49Dist,v50:v50Dist};
for(const [name,opt] of Object.entries(cases)){
 if(process.env.LUMA_SCENARIO&&process.env.LUMA_SCENARIO!==name)continue;
 const seeds=process.env.LUMA_SEEDS?.split(',').map(Number)??[1,2,3];
 const arms={};
 for (const version of ['v49','v50']){
   const rows=seeds.map(seed=>evaluate(sourceDirs[version],opt,seed,true));
   const correct=rows.filter(t=>t.result?.message==='안녕'&&!opt.empty).length;
   const wrong=rows.filter(t=>t.result&& (opt.empty||t.result.message!=='안녕')).length;
   arms[version]={correct,wrong,rows:rows.map((r,i)=>({seed:seeds[i],stage:r.stage,at:r.result?Math.round(r.result.at):null,invalid:r.invalid,gap:Math.round(r.inputGapAcrossTransition)}))};
 }
 console.log(JSON.stringify({name,arms}));
 assert(!arms.v49.wrong&&!arms.v50.wrong,name+' wrong message');
}
