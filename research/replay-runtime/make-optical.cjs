'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs');
const source=(process.env.LUMA_SOURCE_DIR||'dist');
const code=['codec','tracker','fec','screen','calibration','glow','dual'].map(n=>fs.readFileSync(source+'/'+n+'.js','utf8')).join('\n');
const {WIDTH,HEIGHT,monoCells,dualPackets,DUAL_ON,DUAL_PERIOD}=new Function(code+'\nreturn {WIDTH,HEIGHT,monoCells,dualPackets,DUAL_ON,DUAL_PERIOD};')();
const [kind,file]=process.argv.slice(2);assert(['mono','dual','dark'].includes(kind)&&file);
const msg=new TextEncoder().encode('QA!'),tag=[2,193,128,67],fps=24,start=700;
const waveform=kind==='mono'?monoCells(msg,tag):kind==='dual'?dualPackets(msg,tag)[0]:null;
const span=kind==='mono'?480:kind==='dual'?DUAL_PERIOD:1000;
const data=Array.from({length:3},(_,ix)=>{
 const pixels=Buffer.alloc(WIDTH*HEIGHT*4);
 for(let y=0,j=0;y<HEIGHT;y++)for(let x=0;x<WIDTH;x++,j+=4){
  let v=38;
  if(kind==='mono'&&ix===1&&x>=51&&x<81&&y>=42&&y<66)v=245;
  if(kind==='dual'&&x>=18&&x<92&&y>=26&&y<74){
   const half=x>=55?1:0;
   v=ix===0?165:ix-1===half?245:55;
  }
  pixels[j]=pixels[j+1]=pixels[j+2]=v;pixels[j+3]=255;
 }
 return pixels;
});
const fd=fs.openSync(file,'w');
for(let i=0;i<Math.ceil((start+(waveform?.length??4)*span+400)*fps/1000);i++){
 const t=i*1000/fps-start,index=Math.floor(t/span),dt=t-index*span;
 let k=0;
 if(index>=0&&index<(waveform?.length??0)){
  if(kind==='mono'&&dt<waveform[index][0])k=1;
  if(kind==='dual'&&dt<DUAL_ON)k=1+waveform[index];
 }
 fs.writeSync(fd,data[k]);
}
fs.closeSync(fd);
