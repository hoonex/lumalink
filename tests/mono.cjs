const assert=require('node:assert/strict'),fs=require('node:fs');
const src=['codec','tracker','fec','screen','calibration','glow','feedback'].map(f=>fs.readFileSync('dist/'+f+'.js','utf8')).join('\n');
const {LightChannel,GlowTracker,UNIT,WIDTH,HEIGHT,pulses,monoCells,monoDuration,transmitScreenPackets,screenDuration}=new Function(src+'\nreturn {LightChannel,GlowTracker,UNIT,WIDTH,HEIGHT,pulses,monoCells,monoDuration,transmitScreenPackets,screenDuration}')();
const tag=new Uint8Array([0x14,0x9e,0x51,0x72]),data=new TextEncoder().encode('안녕');
function recover(cells,{fps=30,jitter=false,motion=false,drop=false,contrast=184,elapsed=0}={}){
  const starts=[600];
  for(const cell of cells)starts.push(starts.at(-1)+cell[0]+cell[1]+(jitter?10:0));
  const c=new LightChannel(.5,.5);
  let last=0,i=0,result,lock=null;
  for(let k=0,t=elapsed;t<starts.at(-1)+650;k++,t+=1000/fps+(jitter?(k%3-1)*6:0)){
    if(drop&&k%83===27)continue;
    while(i<cells.length&&t>=starts[i+1])i++;
    const on=i<cells.length&&t>=starts[i]&&t<starts[i]+cells[i][0]+(jitter?5+(i%5)*2:0);
    const ambient=motion?42+7*Math.sin(t/1900):42;
    const output=c.sample(ambient+(on?contrast*(motion?.77+Math.sin(t/1330)*.17:1):0),t,t-last);
    if(c.receiving&&lock===null)lock=t;
    last=t;
    if(output?.message!==undefined){result=output;break}
  }
  return {result,lock};
}
const mono=monoCells(data,tag),torch=pulses(data,tag).map(w=>[w,UNIT]);
assert(mono.every(([on,off])=>on+off===480));
assert.equal(monoDuration(data.length),500+480*mono.length);
for(const [fps,extras] of [[15,{jitter:true,contrast:31,motion:true}],[24,{jitter:true,drop:true}],[30,{jitter:true,drop:true,motion:true}],[60,{jitter:true,drop:true}]]){
  for(const [name,cells] of [['mono',mono],['torch',torch]]){
    const {result,lock}=recover(cells,{fps,...extras});
    assert.equal(result?.message,'안녕',name+' '+fps);
    assert.deepEqual(result.receipt,Array.from(tag));
    console.log(name+' '+fps+' fps, locked at '+Math.round(lock-600)+'ms PASS');
  }
}
const {result:ack}=recover(monoCells(new Uint8Array(0),tag),{fps:30});
assert.equal(ack?.message,'');assert.deepEqual(ack.receipt,Array.from(tag));
const [symbols]=transmitScreenPackets(data,tag);
const glow=new GlowTracker(null);
const white=new Uint8ClampedArray(WIDTH*HEIGHT*4).fill(245),dark=new Uint8ClampedArray(WIDTH*HEIGHT*4).fill(38);
for(let t=0;t<600+symbols.length*220+400;t+=1000/30){
  const active=t>=600&&t<600+symbols.length*220&&(t-600)%220<120;
  assert.equal(glow.frame(active?white:dark,t).packet,undefined,'clipped color pulses must not produce a false message');
}
assert.equal(recover(mono,{fps:30}).result.message,'안녕');
assert(!recover(Array.from({length:mono.length},()=>[160,320]),{fps:30}).result,'constant lamp pattern must not produce a false message');
console.log('All-white clipped 4-color signal rejected; monochrome and receipt decoded. Nominal standard '+Math.round(screenDuration(data.length,'normal').milliseconds/1000)+'s, monochrome '+Math.round(monoDuration(data.length)/1000)+'s.');
const {OpticalTracker,ReceptionFeedback,receptionText}=new Function(src+'\nreturn {OpticalTracker,ReceptionFeedback,receptionText}')();
const main=new OpticalTracker();
const frames=[38,245].map(n=>{
  const array=new Uint8Array(WIDTH*HEIGHT).fill(38),rgb=new Uint8ClampedArray(WIDTH*HEIGHT*4).fill(38);
  for(let y=42;y<66;y++)for(let x=51;x<81;x++){
    const i=y*WIDTH+x;
    array[i]=n;rgb.fill(n,i*4,i*4+3);
  }
  return [array,rgb];
});
let verified,rawFrames=0;
const feedback=new ReceptionFeedback();
for(let n=0;n<Math.ceil((500+mono.length*480+500)/(1000/30));n++){
  const t=n*1000/30,k=Math.floor((t-500)/480);
  const on=k>=0&&k<mono.length&&(t-500)%480<mono[k][0];
  const [gray,rgb]=frames[Number(on)],r=main.frame(gray,t,rgb);
  if(r?.message!==undefined){verified=r;break}
  if(r?.locked&&r.bytes>0&&!r.total){
    rawFrames++;
    const reading=feedback.update(r,t);
    assert.equal(reading.state,'reading');
    assert.equal(reading.verified,0,'raw mono bytes are not verified by CRC');
    assert.equal(receptionText(reading,'ko').meta,'');
    assert.equal(receptionText(reading,'en').hint,'Not yet verified. Keep the light in view.');
  }
}
assert(rawFrames>0,'fixture must exercise pre-CRC raw bytes');
assert.equal(verified?.message,'안녕');
assert.deepEqual(verified.receipt,Array.from(tag));
console.log('Production automatic receiver decodes a monochrome screen patch PASS');
