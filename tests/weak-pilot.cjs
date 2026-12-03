const fs=require('node:fs'),assert=require('node:assert/strict');
const names=['codec','tracker','fec','screen','calibration','glow','dual','weak'];
const src=names.map(f=>fs.readFileSync('dist/'+f+'.js','utf8')).join('\n');
const api=new Function(src+'\nreturn {WIDTH,HEIGHT,GlowTracker,WeakLightFinder,OpticalTracker,readOpticalFrame,transmitScreenPackets,SCREEN_COLORS}')();
const {WIDTH:W,HEIGHT:H}=api;
const colors=api.SCREEN_COLORS.map(v=>[1,3,5].map(i=>parseInt(v.slice(i,i+2),16)));
function trial(kind,seed=0){
 const text=new TextEncoder().encode('빛'),tag=[11,29,2,seed],bits=api.transmitScreenPackets(text,tag)[0];
 const glow=new api.GlowTracker(),orig=new api.OpticalTracker(),add=new api.OpticalTracker(),finder=new api.WeakLightFinder(),rgba=new Uint8ClampedArray(W*H*4),gray=new Uint8Array(W*H);
 let a,b,hint,wrong=0,minx=0,maxx=0;
 const rng=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296};
 let state=seed+1;
 const center=[[43,24],[78,56],[123,88]][seed];
 for(let t=0;t<=bits.length*220+950;t+=1000/30+(kind==='mixed'?(rng()-.5)*8:0)){
   const k=Math.floor((t-580)/220),phase=t-580-k*220,on=k>=0&&k<bits.length&&phase<120;
   const level=kind==='clear'?95:kind==='off'?0:14;
   const c=colors[bits[k]]??[0,0,0], strong=on&&!(kind==='mixed'&&[14,56].includes(k));
   const dx=kind==='mixed'?Math.round(Math.sin(t/1800)):0;
   const x=kind==='tile-alias'?(center[0]&~7)+(k>=10&&k%2?5:0):center[0]+dx,y=center[1];minx=x;maxx=x+2;
   const base=Math.round(32+(kind==='mixed'?5*Math.sin(t/2330):0));
   rgba.fill(base);
   if(strong)for(let yy=y;yy<y+2;yy++)for(let xx=x;xx<x+2;xx++){
     const pos=(yy*W+xx)*4;
     for(let i=0;i<3;i++)rgba[pos+i]+=kind==='white'?level:Math.round(c[i]*level/255);
   }
   for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]+2*rgba[i*4+1]+rgba[i*4+2])/4;
   const w=finder.frame(rgba,t);
   if(w.hint)hint={x:w.hint.x*W,y:w.hint.y*H};
   const legacy=glow.frame(rgba,t);
   const p=api.readOpticalFrame(orig,gray,t,rgba,legacy.packet?[legacy.packet]:[]);
   const q=api.readOpticalFrame(add,gray,t,rgba,[legacy.packet,w.packet].filter(Boolean));
   if(p.message!==undefined&&!a)a=p.message;
   if(q.message!==undefined&&!b)b=q.message;
   if(p.message!==undefined&&p.message!=='빛'||q.message!==undefined&&q.message!=='빛')wrong++;
   if(a&&b)break;
 }
 return {a,b,hint,wrong};
}
for(const kind of ['clear','weak','mixed','off','white','tile-alias']){
 const results=[0,1,2].map(seed=>trial(kind,seed));
 console.log(kind,results);
 assert(results.every(x=>x.wrong===0));
 if(kind==='clear')assert(results.every(x=>x.a==='빛'&&x.b==='빛'));
 if(['off','white','tile-alias'].includes(kind))assert(results.every(x=>!x.b));
 if(['weak','mixed'].includes(kind)&&!process.env.OBSERVE_ONLY)assert(results.every(x=>!x.a&&x.b==='빛'));
}
