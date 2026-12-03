const fs=require('node:fs');
const assert=require('assert/strict');
const load=(dir)=>{
 let src=['codec','tracker','fec','screen','calibration','glow','capture','dual','focus'].map(n=>fs.readFileSync(dir+'/'+n+'.js','utf8')).join('\n');
 src=src.replace('function ringAmbient(rgba,box) {','function ringAmbient(rgba,box) { meter.ring++;')
   .replace('    this.decoder = new ScreenReader();','    meter.construct++; this.decoder = new ScreenReader();');
 const meter={ring:0,construct:0};
 const klass=new Function('meter',src+'\n;return ScreenTracker')(meter);klass.meter=meter;return klass;
};
const Base=load(process.argv[2]),Variant=load(process.argv[3]);
let s=90173; const rand=()=>((s=Math.imul(1664525,s)+1013904223|0)>>>24);
const w=160,h=120,n=w*h;
const bg=Uint8Array.from({length:n*3},rand);
function frameSet(mode){
 return Array.from({length:120},(_,t)=>{
  const rgba=new Uint8ClampedArray(n*4), gray=new Uint8Array(n);
  const gain=t%27<9?.65:1;
  for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
   let rgb;
   if(mode==='uniform')rgb=[33,33,33];
   else if(mode==='static')rgb=[(x*3+y)%79+25,(y*2)%92+30,(2*x+y*3)%93+24];
   else {let q=((y+(t>>2))%h*w+(x+t*2)%w)*3;rgb=[bg[q]*gain,bg[q+1]*gain,bg[q+2]*gain];}
   if(mode!=='uniform' && y>67&&y<74&&x>100&&x<108&&t%8<4)rgb=t%16<8?[150,53,66]:[66,155,52];
   for(let i=0;i<3;i++)rgba[p*4+i]=rgb[i];rgba[p*4+3]=255;
   gray[p]=(rgba[p*4]+2*rgba[p*4+1]+rgba[p*4+2])/4;
  }
  return {rgba,gray};
 });
}
let compared=0;
for(const kind of ['uniform','static','moving']){
 const frames=frameSet(kind);
 for(const region of [null,{x:.65,y:.56}]){
   const a=new Base(),b=new Variant();
   if(region){a.select(region.x,region.y);b.select(region.x,region.y);}
   for(const klass of [Base,Variant]){klass.meter.ring=0;klass.meter.construct=0;}
   for(let i=0;i<120;i++){
     const {rgba}=frames[i];const time=i*1000/30;
     const qa=a.frame(rgba,time),qb=b.frame(rgba,time);
     assert.equal(JSON.stringify(qa),JSON.stringify(qb),kind+' result '+i);
     assert.equal(JSON.stringify(a.debug),JSON.stringify(b.debug),kind+' debug '+i);
     assert.equal(JSON.stringify(a.checkpoint()),JSON.stringify(b.checkpoint()),kind+' checkpoint '+i);
     compared++;
   }
   console.log(kind,region!==null,Base.meter,Variant.meter);
 }
}
console.log('equivalent frames:',compared);
