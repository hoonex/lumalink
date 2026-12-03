const assert=require('node:assert/strict'),fs=require('node:fs');
const src=['codec','tracker','fec','screen','calibration','glow','dual'].map(f=>fs.readFileSync((process.env.LUMA_SOURCE_DIR||'dist')+'/'+f+'.js','utf8')).join('\n');
const {WIDTH,HEIGHT,DualTracker,ScreenTracker,dualPackets,DUAL_ON,DUAL_PERIOD}=new Function(src+'\nreturn {WIDTH,HEIGHT,DualTracker,ScreenTracker,dualPackets,DUAL_ON,DUAL_PERIOD}')();
const tag=[62,19,24,72],text='안녕하세요',parts=dualPackets(new TextEncoder().encode(text),tag);
function run({missing=[],invalid=false,mirror=false,fps=30}={}){
  const tracker=new DualTracker(),assembly=new ScreenTracker(), rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4);
  const stream=parts.flatMap((bits,p)=>[null,null,...bits.map((bit,index)=>
    missing.some(([n,k])=>p===n&&index===k)?null:invalid&&index%3===1?bit^1:bit)]);
  let verified=0,received;
  for(let i=0,t=0;t<stream.length*DUAL_PERIOD+550;i++,t+=1000/fps+[0,4,-6,2][i%4]){
    const bit=t%DUAL_PERIOD<DUAL_ON?stream[Math.floor(t/DUAL_PERIOD)]:null;
    rgba.fill(21);
    for(let y=32;y<67;y++){
      const left=bit==null?146:bit===Number(mirror)?245:24;
      const right=bit==null?146:bit===Number(mirror)?24:245;
      rgba.fill(left,(y*WIDTH+19)*4,(y*WIDTH+49)*4);
      rgba.fill(right,(y*WIDTH+49)*4,(y*WIDTH+79)*4);
    }
    const f=tracker.frame(rgba,t);
    if(!f.packet)continue;
    const packet=assembly.collect(f.packet,t);
    verified=Math.max(verified,packet.bytes||0);
    if(packet.message!==undefined){received=packet;break}
  }
  return {received,verified};
}
const clean=run();
const rescued=run({missing:[[0,27],[0,55],[1,62]],mirror:true,fps:24});
const tooMany=run({missing:[25,34,42,55,68].map(k=>[1,k])});
const impossible=run({invalid:true});
console.log(JSON.stringify({clean,rescued,tooMany,impossible}));
if(process.env.LUMA_OBSERVE)process.exit(0);
assert.equal(clean.received?.message,text);
assert.equal(rescued.received?.message,text);
assert.equal(rescued.received?.repairedBytes,3);
assert.equal(tooMany.received,undefined);assert.equal(tooMany.verified,8);
assert.equal(impossible.received,undefined);
