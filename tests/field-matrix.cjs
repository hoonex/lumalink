'use strict';
// Deterministic camera-like frames. Sizes are pixel footprints, never distances.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const cases={
  indoor:{fps:30,service:17,size:7,jitter:3,move:1,noise:2},
  overload:{fps:30,service:40,size:6,jitter:4,move:3,noise:2,glare:true,ambient:true},
  budget:{fps:24,service:48,size:5,jitter:8,move:3,noise:2,glare:true,ambient:true,dropBurst:true},
  outage:{fps:30,service:37,size:7,jitter:4,move:4,noise:2,ambient:true,outage:true},
  dim:{fps:20,service:41,size:5,jitter:7,move:3,noise:2,gain:.39,ambient:true},
  burst:{fps:30,service:36,size:6,jitter:5,move:4,noise:2,glare:true,ambient:true,dropBurst:true},
  distant:{fps:24,service:35,size:3,jitter:5,move:4,noise:3,gain:.35,ambient:true},
  clipped:{fps:30,service:27,size:7,jitter:4,move:2,white:true,ambient:true},
  empty:{fps:24,service:41,size:6,jitter:5,move:2,noise:3,ambient:true,empty:true},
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
  for(let t=0;t<=start+packet.length*220+450&&!result;t+=1000/opt.fps+(random()-.5)*opt.jitter*2){
    finishUntil(t);
    if(result)break;
    const ix=idx++;
    if(opt.dropBurst&&((ix+seed)%109===0||(ix+seed)%109===1))continue;
    const pulse=t-start,s=Math.floor(pulse/220),inSlot=pulse-s*220;
    const active=!opt.empty&&!(opt.outage&&s>=23&&s<40)&&s>=0&&s<packet.length&&inSlot<120;
    const previous=s>=0&&s<packet.length?palette[packet[s]]:[0,0,0];
    // Blur from integration near each edge and variable exposure across a send.
    const edgeGain=Math.max(0,Math.min(1,(inSlot+9)/21,(130-inSlot)/24));
    const gain=(opt.gain||.78)*(opt.ambient?(.76+.24*Math.cos(t/950+seed)):.96);
    const bg=opt.ambient?Math.round(19*Math.sin(t*2*Math.PI*.053)+11*Math.sin(t/750)):0;
    const cx=Math.round(21+seed%4+opt.move*Math.sin(t/830+seed)),cy=Math.round(19+opt.move*.7*Math.cos(t/630+seed));
    const target=opt.size/2;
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
    input++;
    if(ready&&!q)continue;
    const f={wall:t,media:t,pixels:pixels.slice()};
    const go=q?q.offer(f):f;
    if(go){ready=go;nextDone=t+opt.service}
  }
  finishUntil(Infinity);
  return {result,stage,input,decoded,invalid};
}
function evaluate(dir,opt,seed,queued){
 return vm.runInNewContext(sourceAt(dir)+'\n('+run.toString()+')('+JSON.stringify(opt)+','+seed+','+queued+')',{TextEncoder,TextDecoder});
}
for(const [name,opt] of Object.entries(cases)){
 if(process.env.LUMA_SCENARIO&&process.env.LUMA_SCENARIO!==name)continue;
 const runs=Number(process.env.LUMA_RUNS||4), groups=[['v24',process.env.LUMA_BASELINE,false],['new','dist',true]].filter(x=>x[1]);
 const output={};
 for(const [version,dir,queue] of groups){
   const stats={correct:0,wrong:0,stages:[0,0,0,0,0],meanDecodedPct:0,receivedAtMs:[]};
   for(let seed=1;seed<=runs;seed++){
     const trial=evaluate(dir,opt,seed,queue);
     if(trial.result?.message==='안녕'&&!opt.empty) {stats.correct++;stats.receivedAtMs.push(Math.round(trial.result.at))}
     else if(trial.result)stats.wrong++;
     stats.stages[trial.stage]++;stats.meanDecodedPct+=trial.decoded/trial.input*100/runs;
   }
   stats.meanDecodedPct=Math.round(stats.meanDecodedPct);output[version]=stats;
   assert.equal(stats.wrong,0,name+' '+version);
   if(name==='indoor')assert.equal(stats.correct,runs);
   if(name==='clipped'||name==='empty'||name==='outage')assert.equal(stats.correct,0);
 }
 console.log(JSON.stringify({name,runs,...output}));
}
