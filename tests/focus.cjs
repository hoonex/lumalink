const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=['codec','tracker','fec','screen','calibration','glow','capture','dual','focus']
  .map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n');
const {AdaptiveOpticalFocus,FocusedOpticalReader,detailCrop}=vm.runInNewContext(source+'\n({AdaptiveOpticalFocus,FocusedOpticalReader,detailCrop})',{TextEncoder,TextDecoder});
const hint=(stamp,x=.4,y=.55,radius=.025,kind='screen')=>({stamp,x,y,radius,kind});
const a=new AdaptiveOpticalFocus();
assert.equal(a.update(0,[hint(0)]),null);
assert.equal(a.update(100,[hint(0)]),null,'repeated copy of one pulse cannot start focus');
assert.equal(a.update(220,[hint(220)]).scale,.68);
assert.equal(a.update(440,[hint(440)]).scale,.68);
assert.equal(a.update(660,[hint(660)],true).scale,.68,'do not change scale during a packet');
assert.equal(a.update(880,[hint(880)]).scale,.54);
assert.equal(a.update(1100,[hint(1100)]).scale,.42);
assert.equal(a.update(1320,[hint(1320)]).scale,.42);
a.update(1540,[hint(1540,.48)]);
const move=a.update(1760,[hint(1760,.51)]);
assert.equal(move.scale,.34);
assert(move.x>.44&&move.x<.51,'follows signal but smooths jumps');
const held=a.update(1980,[hint(1980,.95,.03)]);
assert.equal(held.x,move.x,'nearby decoder is not immediately redirected to a new location');
assert.equal(a.update(2660,[]).scale,.72);
assert.equal(a.phase,'widening');
assert.equal(a.update(3180,[]).scale,.91);
assert.equal(a.update(3700,[]),null);
assert.equal(a.phase,'wide');
assert.equal(a.update(3710,[hint(3710,.91,.14)]),null);
assert.equal(a.update(3930,[hint(3930,.92,.14)]).x,.92,'full receiver helps reacquire elsewhere');
a.reset({x:1,y:0});
const pinned=a.update(5000,[hint(5000)]);
assert.equal(pinned.x,1);assert.equal(pinned.y,0);assert.equal(pinned.scale,.38);
assert.equal(detailCrop(pinned,320,240,pinned.scale).w,160,'native resolution floor');
assert.equal(detailCrop(pinned,160,120,pinned.scale),null,'do not upscale a low resolution stream');

const dual=new AdaptiveOpticalFocus();
for(let j=0;j<10;j++)dual.update(j*240,[hint(j*240,.40,.5,.23,'dual')]);
assert(dual.scale>=.62,'leave room around both halves');
const f=new FocusedOpticalReader(), video={videoWidth:640,videoHeight:480};
let samples=0;
function pull(){samples++;return new Uint8ClampedArray(160*120*4)}
f.frame(video,0,[hint(0)],pull);
f.frame(video,220,[hint(220)],pull);
f.frame(video,230,[hint(220)],pull);
f.frame(video,253,[hint(220)],pull);
assert.equal(samples,2,'detail sampling is bounded independently of production camera FPS');
assert(f.rect.w<1&&f.rect.x>=0);
console.log('Automatic focus: unique pulse evidence, staged narrowing, two-zone padding, hold during packet, dropout widening/reacquisition, bounded sampling PASS');
const evidence=new AdaptiveOpticalFocus();
assert.equal(evidence.update(0,[{...hint(0),local:true}]),null,'a crop cannot bootstrap its own location');
assert.equal(evidence.update(220,[hint(220)]),null);
assert(evidence.update(440,[hint(440)]));
assert.equal(evidence.update(660,[{...hint(660,.45),local:true}]).x>.4,true,'native crop can keep the verified local cadence');
assert.equal(evidence.update(880,[{...hint(880,.90),local:true}]).x<.50,true,'discard mismatched local confidence');

const {WIDTH,HEIGHT,GlowTracker,SCREEN_COLORS,screenPackets}=vm.runInNewContext(source+'\n({WIDTH,HEIGHT,GlowTracker,SCREEN_COLORS,screenPackets})',{TextEncoder,TextDecoder});
const glow=new GlowTracker(), focused=new FocusedOpticalReader();
const colors=SCREEN_COLORS.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
// Simulate an already-acquired repeating light that recedes before the next packet.
const bits=[...Array.from({length:22},(_,i)=>[0,2,1,3][i%4]),...screenPackets(new TextEncoder().encode("abc"),[71,3,98,14])[0]], n=bits.length;
const rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4), shot={videoWidth:640,videoHeight:480};
const entire={x:0,y:0,w:640,h:480},scales=new Set();
let wide,close;
for(let tick=0,t=0;t<32000;tick++,t+=1000/30){
  const elapsed=t-500,pass=Math.floor(elapsed/(n*220+520));
  const offset=elapsed-pass*(n*220+520),slot=Math.floor(offset/220);
  const symbol=elapsed>=0&&offset%220<120?bits[slot]:null;
  const w=t<6300?20:5,h=t<6300?16:5;
  const x0=430+0,y0=166;
  function pull(r){
    rgba.fill(35);
    if(symbol==null)return rgba;
    const xstart=Math.max(0,Math.ceil((x0-r.x)*WIDTH/r.w-.5));
    const ystart=Math.max(0,Math.ceil((y0-r.y)*HEIGHT/r.h-.5));
    for(let y=ystart;y<HEIGHT&&r.y+(y+.5)*r.h/HEIGHT<y0+h;y++)
      for(let x=xstart;x<WIDTH&&r.x+(x+.5)*r.w/WIDTH<x0+w;x++)rgba.set(colors[symbol],4*(y*WIDTH+x));
    return rgba;
  }
  const full=glow.frame(pull(entire),t);
  const f=focused.frame(shot,t,[full.hint],pull);
  if(focused.rect)scales.add(focused.focus.scale);
  wide??=full.packet;
  if(f.packet){close=f.packet;break}
}
assert(scales.size>=3,'integrated high detail lane adjusts scale on real synthetic image samples');
console.log('Image-sampled evidence and crop transitions PASS:',[...scales],{wide:wide?.data.join(','),focused:close?.data.join(',')});
assert.equal(wide,undefined,'whole-frame lane by itself does not read the receded light');
assert.equal(close?.data.join(','),'97,98,99');
