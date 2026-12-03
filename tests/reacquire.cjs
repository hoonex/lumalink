const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let source=['codec','tracker','fec','screen','calibration'].map(name=>fs.readFileSync('dist/'+name+'.js','utf8')).join('\n');
source=source.replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 64, HEIGHT = 48;');
const api=vm.runInNewContext(source+'\n({ScreenTracker,CalibratedScreenReader,screenPackets,SCREEN_COLORS})',{TextEncoder,TextDecoder});
const colors=api.SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
const symbols=api.screenPackets(new TextEncoder().encode('복구'),[1,4,9,16])[0];
const receiver=new api.ScreenTracker();receiver.select(.4,.5);
let now=0,timeline=0,result,maxRadius=0,searching=false;
function hold(symbol,x,duration){
 timeline+=duration;
 while(now<timeline){
  const pixels=new Uint8ClampedArray(64*48*4);
  for(let p=0;p<pixels.length;p+=4){pixels[p]=40;pixels[p+1]=45;pixels[p+2]=38;pixels[p+3]=255}
  if(symbol>=0)for(let y=22;y<=26;y++)for(let xx=x-2;xx<=x+2;xx++){
   const p=(y*64+xx)*4;for(let c=0;c<3;c++)pixels[p+c]=colors[symbol][c];
  }
  const f=receiver.frame(pixels,now);
  if(f.message!==undefined)result=f.message;
  maxRadius=Math.max(maxRadius,receiver.debug.region?.radius||0);
  searching ||= !!receiver.debug.target?.reacquiring;
  now+=1000/30;
 }
}
hold(-1,26,500);
for(const symbol of symbols.slice(0,14)){hold(symbol,26,140);hold(-1,26,140)}
assert(receiver.tracks.some(t=>t.reader.frame),'first position must synchronize');
hold(-1,26,1600);
for(const symbol of symbols){hold(symbol,48,140);hold(-1,48,140)}
assert.equal(result,'복구');assert(maxRadius>.35);assert(searching);
console.log('Lost source outside the original selected region is reacquired after expansion PASS');

// A nearby steady object must not inherit a synchronized source when it switches off.
const identity=new api.ScreenTracker();
function image(on){
 const pixels=new Uint8ClampedArray(64*48*4);
 for(const [x,color] of [[26,on?colors[0]:[0,0,0]],[30,colors[0]]]){
  for(let y=23;y<=25;y++)for(let xx=x-1;xx<=x+1;xx++){
   const p=(y*64+xx)*4;for(let c=0;c<3;c++)pixels[p+c]=color[c];
  }
 }
 return pixels;
}
identity.frame(image(true),0);
const target=identity.tracks.find(t=>t.x<.45);
target.reader.palette=colors.map(rgb=>{const min=Math.min(...rgb),v=rgb.map(x=>x-min),sum=v.reduce((a,b)=>a+b);return v.map(x=>x/sum)});
target.reader.decoder.startFrame(true);
for(let i=1;i<6;i++)identity.frame(image(false),i*33);
assert(target.x<.45,'steady neighbor took over the synchronized source');
console.log('Synchronized track does not jump to a nearby steady object in dark gaps PASS');

// An expired pulse filter must accept a fresh preamble rather than stay empty forever.
const reader=new api.CalibratedScreenReader();let t=0,packet;
function observe(symbol,duration){
 const end=t+duration;
 while(t<end){const p=reader.observe(symbol<0?null:colors[symbol],t);if(p)packet=p;t+=1000/30}
}
for(const symbol of symbols.slice(0,12)){observe(symbol,140);observe(-1,140)}
observe(-1,4000);
for(const symbol of symbols){observe(symbol,140);observe(-1,140)}
assert(packet);assert.equal(new TextDecoder().decode(Uint8Array.from(packet.data)),'복구');
console.log('Temporal filter resynchronizes after a four-second signal gap PASS');

const nuisance=new api.ScreenTracker();
for(let i=0;i<300;i++){
 const pixels=image(i%4<2),f=nuisance.frame(pixels,i*33);
 assert.equal(f.message,undefined);assert(!f.locked,'ordinary two-state light falsely synchronized');
}
console.log('Steady and ordinary two-state flickering lights do not become messages PASS');

const steadyOnly=new api.ScreenTracker();let steadyFrame;for(let i=0;i<90;i++)steadyFrame=steadyOnly.frame(image(true),i*33);assert.equal(steadyFrame.activity,false);
console.log('Steady colored objects do not keep the receive status in synchronization PASS');
