const assert=require('node:assert/strict'),fs=require('node:fs');
const src=['codec','tracker','fec','screen','calibration','glow','dual'].map(f=>fs.readFileSync('dist/'+f+'.js','utf8')).join('\n');
const {WIDTH,HEIGHT,DualTracker,ScreenTracker,LightChannel,monoCells,dualPackets,dualDuration,DUAL_ON,DUAL_PERIOD}=new Function(src+'\nreturn {WIDTH,HEIGHT,DualTracker,ScreenTracker,LightChannel,monoCells,dualPackets,dualDuration,DUAL_ON,DUAL_PERIOD}')();
const tag=[0x02,0xc1,0x80,0x43],encode=s=>new TextEncoder().encode(s);
function play(message,{fps=30,rotate=false,mirror=false,ambient=false,motion=false,one=false,wrong=false,region}={}){
  const tracker=new DualTracker(region), assembler=new ScreenTracker();
  const bits=dualPackets(encode(message),tag).flatMap((p,i)=>i?[null,null,...p]:p);
  const rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4);
  let clock,locked,r;
  for(let i=0,t=0;t<700+bits.length*DUAL_PERIOD+600;i++,t+=1000/fps+(i%3-1)*3){
    const elapsed=t-700,k=Math.floor(elapsed/DUAL_PERIOD);
    const bit=k>=0&&elapsed%DUAL_PERIOD<DUAL_ON?(wrong?k%2:bits[k]):null;
    const gain=ambient?(t>3600&&t<7300?.55:t>11000&&t<18000?1.22:.8):1;
    const base=ambient?(i%31<15?66:35):20;
    rgba.fill(Math.round(base*gain));
    const shift=motion?Math.round(2*Math.sin(t/2100)):0;
    for(let y=26+shift;y<74+shift;y++)for(let x=one?19:18;x<(one?46:92);x++){
      const half=Number(rotate?y>=50+shift:x>=55);
      const lum=bit==null?145:(half===(mirror?1-bit:bit)?245:24);
      const shade=half?1:.85,value=Math.min(255,Math.round((base+lum*shade)*gain));
      const p=(y*WIDTH+x)*4;rgba[p]=rgba[p+1]=rgba[p+2]=value;
    }
    const f=tracker.frame(rgba,t);
    if(f.reading?.period&&clock===undefined)clock=t-700;
    if(f.reading?.locked&&locked===undefined)locked=t-700;
    if(f.packet){
      r=assembler.collect(f.packet,t);
      if(r.message!==undefined)break;
    }
  }
  return {r,clock,locked};
}
for(const opts of [{},{fps:15},{rotate:true,mirror:true},{mirror:true,ambient:true},{fps:24,motion:true,ambient:true,region:{x:.34,y:.42}}]){
  const {r,clock,locked}=play('안녕',opts);
  assert.equal(r?.message,'안녕',JSON.stringify({opts,clock,locked,r}));
  assert.deepEqual(r.receipt,tag);
  assert(clock<3500&&locked<7000);
}
assert.equal(play('').r?.message,'');
assert.equal(play('Luma optics!').r?.message,'Luma optics!');
assert.equal(play('안녕',{one:true}).r,undefined);
assert.equal(play('안녕',{wrong:true}).r,undefined);
console.log('Dual-zone: 15–30 fps, rotated, mirrored, moving, lighting changes, receipt, multichunk and negative controls PASS. 안녕 '+Math.ceil(dualDuration(6)/1000)+'s nominal.');
// In a strongly lit scene the black part of both modulation types can look
// almost as bright as a previously lit frame. Two zones still differ within
// the same frame. Use the same light/exposure model for both.
function washout(t){return [Math.floor(t/370)%2===0?136:40,.82]}
const washoutBits=dualPackets(encode('안녕'),tag)[0], mono=monoCells(encode('안녕'),tag);
const detector=new DualTracker(), channel=new LightChannel(.5,.5);
const verify=new ScreenTracker(), image=new Uint8ClampedArray(WIDTH*HEIGHT*4);
let endDual,endMono;
for(let i=0,t=0;t<700+mono.length*480+300;i++,t+=1000/30){
  const [base,gain]=washout(t);
  const elapsed=t-700,m=Math.floor(elapsed/480),d=Math.floor(elapsed/DUAL_PERIOD);
  const monoOn=m>=0&&m<mono.length&&elapsed%480<mono[m][0];
  const brightness=value=>Math.min(255,Math.round(base+gain*value));
  const result=channel.sample(brightness(monoOn?245:24),t,1000/30);
  if(result?.message!==undefined)endMono=result.message;
  const bit=d>=0&&d<washoutBits.length&&elapsed%DUAL_PERIOD<DUAL_ON?washoutBits[d]:null;
  image.fill(base);
  const left=brightness(bit===null?145:bit===0?245:24);
  const right=brightness(bit===null?145:bit===1?245:24);
  for(let y=30;y<68;y++){
    image.fill(left,(y*WIDTH+35)*4,(y*WIDTH+65)*4);
    image.fill(right,(y*WIDTH+65)*4,(y*WIDTH+95)*4);
  }
  const f=detector.frame(image,t);
  if(f.packet)endDual=verify.collect(f.packet,t).message;
}
assert.equal(endDual,'안녕');
assert.equal(endMono,undefined);
console.log('Same rapidly changing ambient in both modes: dual-zone decodes, single-zone monochrome fails cleanly PASS');
