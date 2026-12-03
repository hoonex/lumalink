const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const base=process.env.LUMA_SOURCE_DIR||'dist';
let source=['codec','tracker','fec','screen','calibration'].map(name=>fs.readFileSync(path.join(base,name+'.js'),'utf8')).join('\n');
source=source.replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 64, HEIGHT = 48;');
const api=vm.runInNewContext(source+'\n({ScreenTracker,screenPackets,SCREEN_COLORS,WIDTH,HEIGHT,SCREEN_ON,SCREEN_OFF})',{TextEncoder,TextDecoder});
const palette=api.SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
function trial(options){
 const receiver=new api.ScreenTracker(),frames=api.screenPackets(new TextEncoder().encode('보정'),[3,8,12,40]);
 let now=0,timeline=0,result,sync=null,index=-1,sequence=0;
 function frame(symbol,sample){
  const pixels=new Uint8ClampedArray(api.WIDTH*api.HEIGHT*4),ambient=options.tint?[105,38,115]:[24,27,30];
  const gain=options.exposure&&index>18?.22:options.tint?.48:.85;
  const x=Math.round(26+(options.moving?5*Math.sin(now/900):0)),y=Math.round(25+(options.moving?3*Math.cos(now/1000):0));
  for(let p=0;p<pixels.length;p+=4){pixels[p]=ambient[0];pixels[p+1]=ambient[1];pixels[p+2]=ambient[2];pixels[p+3]=255}
  if(options.neighbor){
   for(let yy=17;yy<22;yy++)for(let xx=35;xx<40;xx++){
    const p=(yy*64+xx)*4;pixels[p]=255;pixels[p+1]=48;pixels[p+2]=64;
   }
  }
  const glitch=options.glitches&&index>12&&index%5===0&&sample===2;
  if(symbol>=0&&!glitch)for(let yy=y-2;yy<=y+2;yy++)for(let xx=x-2;xx<=x+2;xx++){
   const p=(yy*64+xx)*4;
   for(let c=0;c<3;c++)pixels[p+c]=options.glare&&Math.abs(xx-x)<=1&&Math.abs(yy-y)<=1?255:Math.min(255,ambient[c]+palette[symbol][c]*gain);
  }
  const found=receiver.frame(pixels,now);
  if(found.locked&&sync===null)sync=now;
  if(found.message!==undefined)result=found.message;
  now+=options.jitter?[20,35,50,30,65][sequence++%5]:1000/(options.fps||30);
 }
 function hold(symbol,duration){let sample=0;timeline+=duration;while(now<timeline)frame(symbol,sample++)}
 hold(-1,500);
 for(const symbols of frames){for(const symbol of symbols){index++;hold(symbol,options.standard?api.SCREEN_ON:options.fast?90:140);hold(-1,options.standard?api.SCREEN_OFF:options.fast?90:140)}hold(-1,500)}
 return {message:result,sync};
}
let failed=0;
for(const [name,options] of [
 ['saturated white center and colored halo',{glare:true}],
 ['additive purple ambient light',{tint:true}],
 ['sudden exposure drop to 22 percent',{exposure:true}],
 ['single dark-frame glitches across payload',{glitches:true}],
 ['moving source beside a steady colored object',{moving:true,neighbor:true}],
 ['motion and irregular frame delivery',{moving:true,jitter:true}],
 ['fast pulses at fifteen camera frames per second',{fast:true,fps:15}],
 ['new standard with motion, glare, tint and exposure drop',{standard:true,moving:true,tint:true,glare:true,exposure:true}],
 ['new standard with irregular delivery and motion',{standard:true,moving:true,jitter:true}]
]){
 const result=trial(options);
 try{assert.equal(result.message,'보정');console.log(name+' PASS, sync '+Math.round(result.sync)+'ms')}
 catch(error){console.error(name+' FAIL: '+result.message);failed++}
}
if(failed)process.exitCode=1;
