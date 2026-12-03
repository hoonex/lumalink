const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=['codec','tracker','fec','screen','calibration','glow'].map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n');
const cases=vm.runInNewContext(source+`\n(()=>{
 const colors=SCREEN_COLORS.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
 const data=new TextEncoder().encode('안녕'), tag=[9,12,15,18],symbols=transmitScreenPackets(data,tag)[0], fps=30;
 function run(dx,dy,{clipped=false,damaged=false,selected=false,enabled=true}={}){
   const tracker=new GlowTracker(selected?{x:(dx+12)/WIDTH,y:(dy+7)/HEIGHT}:null);
   tracker.lanes=[];tracker.grid={frame(){}};
   if(!enabled)tracker.patches={frame(){}};
   const rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4);
   for(let t=0;t<600+symbols.length*250+650;t+=1000/fps){
     const i=Math.floor((t-600)/250);
     const hot=i>=0&&i<symbols.length&&(t-600)%250<166;
     const color=colors[damaged&&[14,20,26,33,48,52,56,59].includes(i)?symbols[i]^2:symbols[i]];
     rgba.fill(33);
     for(let y=dy;y<dy+15;y++)for(let x=dx;x<dx+25;x++){
       if(!hot)continue;
       const p=(y*WIDTH+x)*4;
       const center=y>dy+3&&y<dy+13&&x>dx+3&&x<dx+22;
       rgba.set(clipped||center?[249,250,252]:color,p);
     }
     const r=tracker.frame(rgba,t);
     if(r.packet)return {msg:new TextDecoder().decode(Uint8Array.from(r.packet.data)),tag:r.packet.tag.join(',')};
   }
 }
 return {
   centered:run(50,42), shifted:run(91,76), selected:run(61,25,{selected:true}),
   disabled:run(50,42,{enabled:false}), clipped:run(50,42,{clipped:true}),damaged:run(50,42,{damaged:true})
 };
})()`,{TextEncoder,TextDecoder});
for(const mode of ['centered','shifted','selected']){
 assert.equal(cases[mode]?.msg,'안녕',mode);
 assert.equal(cases[mode]?.tag,'9,12,15,18',mode);
}
for(const mode of ['disabled','clipped','damaged'])assert.equal(cases[mode],undefined,mode);
console.log('Patch-grid optical tests: clipped center with colored edge, offset, selected region, white-only and invalid data rejection PASS');
