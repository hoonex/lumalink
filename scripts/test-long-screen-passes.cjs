'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=(process.env.LUMA_DIST||'dist');
const code=['codec','tracker','fec','screen','calibration','capture'].map(f=>fs.readFileSync(path.join(source,f+'.js'),'utf8')).join('\n').replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 56, HEIGHT = 42;');
const fixtures={
  clean:{}, lateFirst:{captureAfter:6300},
  loseSecondFirst:{lost:[[1,1]]}, loseFirstBoth:{lost:[[1,0],[2,0]]},
  wrongRepeatedSecond:{lost:[[1,1],[2,1]],wrong:[[1,1],[2,1]]},
  noSignal:{empty:true},
};
function trial(opt,seed){
  const message='안녕하세요',data=new TextEncoder().encode(message),tag=[1,3,4,seed],foreign=[1,3,5,seed];
  const rx=new ScreenTracker(),target=transmitScreenPackets(data,tag),other=transmitScreenPackets(new TextEncoder().encode('반갑습니다'),foreign);
  const palette=SCREEN_COLORS.map(s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)));
  const nx=WIDTH,ny=HEIGHT,pixels=new Uint8ClampedArray(nx*ny*4);
  const timeline=[];let t=500;
  for(let pass=1;pass<=3;pass++){
    const start=t,clock=screenPassTiming(data.length,pass);
    for(const part of opt.reverse&&pass===2?[1,0]:[0,1]){
      const lost=opt.lost?.some(p=>p[0]===pass&&p[1]===part),wrong=opt.wrong?.some(p=>p[0]===pass&&p[1]===part);
      const chunk=pass%3===0?screenPackets(data,tag)[part]:target[part];
      t+=500;for(const sym of (!wrong?chunk:other[part])){
        timeline.push({t,pass,part,on:clock[0],end:t+clock[0]+clock[1],color:!opt.empty&&(!lost||wrong)?palette[sym]:null,wrong});
        t+=clock[0]+clock[1];
      }
    }
  }
  let n=0,firstPart=null,best=0,lock=null,foreignBest=0,rnd=seed*2345+778;
  const random=()=>{rnd=(Math.imul(rnd,1664525)+1013904223)>>>0;return rnd/2**32};
  for(let now=0;now<=t+500;now+=(opt.lowFps?67:34)+(random()-.5)*8){
    if(now<(opt.captureAfter||0))continue;
    while(n<timeline.length&&timeline[n].end<=now)n++;
    const p=timeline[n],vol=p?.color&&now>=p.t&&now<p.t+p.on?Math.max(0,Math.min(1,(now-p.t+14)/25,(p.t+p.on-now+9)/22)):0;
    const cx=23+Math.round(1.4*Math.sin(now/910+seed)),cy=19+Math.round(1.1*Math.sin(now/690+seed));
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const at=(y*nx+x)*4,dx=Math.abs(x-cx),dy=Math.abs(y-cy),distance=Math.max(dx,dy),energy=distance<4?(distance<=2?.79:.45)*vol:0,n=(random()-.5)*2;
      for(let k=0;k<3;k++)pixels[at+k]=[35,39,42][k]+n+(x>27?3:0)+energy*(p?.color?.[k]||0);
      pixels[at+3]=255;
    }
    const f=rx.frame(pixels,now);
    if(f.locked&&lock===null)lock=Math.round(now);
    const a=rx.assemblies.get(tag.join('.')+':'+data.length),b=rx.assemblies.get(foreign.join('.')+':'+data.length);
    if(a?.bytes>best){best=a.bytes;firstPart??=Math.round(now)}
    if(b?.bytes>foreignBest)foreignBest=b.bytes;
    if(f.message!==undefined)return {firstPart,best,foreignBest,lock,done:Math.round(now),pass:p?.pass??0,exact:f.message===message&&Array.from(f.receipt).join('.')===tag.join('.'),wrong:f.message!==message||Array.from(f.receipt).join('.')!==tag.join('.')};
  }
  return {firstPart,best,foreignBest,lock,done:null,pass:null,exact:false,wrong:false};
}
for(const [name,opt] of Object.entries(fixtures)){
 if(process.env.LUMA_SCENARIO&&process.env.LUMA_SCENARIO!==name)continue;
 const seeds=Array.from({length:Number(process.env.LUMA_RUNS||4)},(_,i)=>i+1);
 const configured={...opt,reverse:process.env.LUMA_REVERSE==='1',lowFps:process.env.LUMA_LOW_FPS==='1'};
 const rows=seeds.map(seed=>vm.runInNewContext(code+'\n('+trial.toString()+')('+JSON.stringify(configured)+','+seed+')',{TextEncoder,TextDecoder}));
 const correct=rows.filter(e=>e.exact).length,wrong=rows.filter(e=>e.wrong).length;
 assert.equal(wrong,0,name);
 if(name==='clean')assert.equal(correct,seeds.length);
 if(name==='noSignal')assert.equal(correct,0);
 console.log(JSON.stringify({name,correct,wrong,rows}));
}
