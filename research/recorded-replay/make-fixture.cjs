'use strict';
const fs=require('node:fs'),path=require('node:path');
const dir=process.env.LUMA_SOURCE_DIR||'dist';
const source=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync(path.join(dir,n+'.js'),'utf8')).join('\n');
const {WIDTH,HEIGHT,transmitScreenPackets,screenPassTiming,SCREEN_COLORS}=new Function(source+'\nreturn {WIDTH,HEIGHT,transmitScreenPackets,screenPassTiming,SCREEN_COLORS}')();
const data=new TextEncoder().encode('QA!');
const screen=transmitScreenPackets(data,[62,19,24,72])[0], [on,off]=screenPassTiming(data.length,1);
const palette=SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.substring(i,i+2),16)));
const gray=[32,34,36],start=1200,fd=fs.openSync(process.argv[2],'w');
for(let i=0;i<Math.ceil((start+screen.length*(on+off)+700)*30/1000);i++){
 const t=i*1000/30-start, pulse=Math.floor(t/(on+off)), rgb=palette[screen[pulse]];
 const f=Buffer.alloc(WIDTH*HEIGHT*4);
 for(let y=0,p=0;y<HEIGHT;y++)for(let x=0;x<WIDTH;x++,p+=4){
  const lit=t>=0&&rgb&&t-pulse*(on+off)<on&&x>=62&&x<98&&y>=46&&y<74;
  const values=lit?rgb:gray;
  f[p]=values[0];f[p+1]=values[1];f[p+2]=values[2];f[p+3]=255;
 }
 fs.writeSync(fd,f);
}
fs.closeSync(fd);
