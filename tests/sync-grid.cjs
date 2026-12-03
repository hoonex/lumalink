const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const api=vm.runInNewContext(
  ['codec','tracker','fec','screen','calibration','glow'].map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n')+
  '\n({GlowTracker,OpticalTracker,WIDTH,HEIGHT,pulses,UNIT,transmitScreenPackets})',{TextEncoder,TextDecoder});
const {WIDTH,HEIGHT}=api, green=[64,255,96], colors=[[255,48,64],green,[64,80,255],[255,64,255]];
const make=(value=30)=>new Uint8ClampedArray(WIDTH*HEIGHT*4).fill(value);
const set=(pixels,x,y,rgb)=>pixels.set(rgb,(y*WIDTH+x)*4);
const text=new TextEncoder().encode('안녕'),tag=[175,31,42,51];
const [symbols]=api.transmitScreenPackets(text,tag);
function run({x,y,gap=false,region,grid=true,speed=[120,100]}){
  const tracker=new api.GlowTracker(region);
  if(!grid){tracker.grid={frame(){}};tracker.patches={frame(){}};}
  let packet, clock;
  const [on,off]=speed, period=on+off;
  for(let t=0;t<600+period*symbols.length+200;t+=1000/30){
    const elapsed=t-600, instant=elapsed%period, index=Math.floor(elapsed/period);
    const pixels=make();
    for(let y2=8;y2<13;y2++)for(let x2=10;x2<15;x2++)set(pixels,x2,y2,[255,232,98]);
    if(index>=0&&index<symbols.length&&instant<on&&!(gap&&index%3===0&&instant>=30&&instant<62)){
      const shift=index%2*2, color=colors[symbols[index]];
      for(let yy=y;yy<y+4;yy++)for(let xx=x+shift;xx<x+shift+4;xx++)set(pixels,xx,yy,color);
    }
    const r=tracker.frame(pixels,t);
    if(r.reading?.period&&!clock) clock=t-600;
    if(r.packet){packet=r.packet;break}
  }
  return {packet,clock};
}
for(const position of [{x:17,y:48},{x:151,y:98},{x:64,y:64,region:{x:.41,y:.55}}]){
  assert.equal(run({...position,grid:false}).packet,undefined);
  const {packet,clock}=run(position);
  assert(packet);assert.equal(new TextDecoder().decode(Uint8Array.from(packet.data)),'안녕');
  assert(clock>0&&clock<1300,'first optical clock within 1.3 synthetic seconds');
}
assert(run({x:17,y:48,gap:true}).packet,'single-frame dropout does not split a pulse');
assert(run({x:17,y:48,speed:[90,90]}).packet,'fast mode');
assert(run({x:17,y:48,speed:[240,200]}).packet,'stability mode');
for(const blocked of [true,false]){
  const tracker=new api.OpticalTracker(), queue=api.pulses(text,tag);
  tracker.screen.frame=()=>({screen:true,locked:blocked,bytes:0});
  let at=550,index=0,decoded;
  for(let t=0;t<1e5;t+=33){
    if(t-at>=queue[index]+api.UNIT){at+=queue[index]+api.UNIT;index++}
    const on=t>=at&&index<queue.length&&t-at<queue[index];
    const gray=new Uint8Array(WIDTH*HEIGHT).fill(30),pixels=make();
    if(on)for(let yy=50;yy<60;yy++)for(let xx=68;xx<78;xx++){
      gray[yy*WIDTH+xx]=240;set(pixels,xx,yy,[240,240,240]);
    }
    const r=tracker.frame(gray,t,pixels);
    if(r.message!==undefined){decoded=r;break}
    if(index===queue.length)break;
  }
  assert.equal(decoded?.message,'안녕','a screen candidate cannot suppress flashlight decoding');
  assert.equal(Array.from(decoded.receipt).join(),tag.join());
}
console.log('Off-grid, edge, selected, cropped-distractor, dropped frame, fast/stable, and flashlight coexistence PASS');
