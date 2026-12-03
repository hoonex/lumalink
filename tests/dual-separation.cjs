const assert=require('node:assert/strict'),fs=require('node:fs');
const dir=process.env.LUMA_SOURCE_DIR||'dist';
const source=['codec','tracker','fec','screen','calibration','glow','dual'].map(f=>fs.readFileSync(dir+'/'+f+'.js','utf8')).join('\n');
const {DualTracker,dualPackets,DUAL_ON,DUAL_PERIOD,WIDTH,HEIGHT}=new Function(source+
 '\nreturn {DualTracker,dualPackets,DUAL_ON,DUAL_PERIOD,WIDTH,HEIGHT}')();
const tag=[62,19,24,72],data=Array.from(new TextEncoder().encode('abc'));
const bits=dualPackets(Uint8Array.from(data),tag)[0],sizes=[5,8,10,12,14,16,20,24,32];
function trial(width,{angle=0,offset=0,kind='distinct'}={}){
 const tracker=new DualTracker(),rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4);
 const h=width*.66,c=Math.cos(angle),s=Math.sin(angle),x0=77+offset,y0=56+offset;
 let exact=false,wrong=0,maxLanes=0,lockGap=null,correctPair=false;
 const left=210,right=30,neutral=115,start=600;
 for(let t=0;t<start+bits.length*DUAL_PERIOD+250;t+=1000/24){
   const slot=Math.floor((t-start)/DUAL_PERIOD),on=t-start-slot*DUAL_PERIOD<DUAL_ON;
   const symbol=on?bits[slot]:undefined;
   rgba.fill(22);
   for(let y=Math.max(0,Math.floor(y0-width));y<Math.min(HEIGHT,y0+width);y++)
     for(let x=Math.max(0,Math.floor(x0-width));x<Math.min(WIDTH,x0+width);x++){
       const u=(x+.5-x0)*c+(y+.5-y0)*s,v=-(x+.5-x0)*s+(y+.5-y0)*c;
       if(Math.abs(u)>=width/2||Math.abs(v)>=h/2||kind==='one'&&u>=0)continue;
       const side=kind==='merged'?0:Number(u>=0);
       const value=symbol===undefined?neutral:symbol===side?left:right;
       const j=4*(y*WIDTH+x);rgba[j]=rgba[j+1]=rgba[j+2]=value;
     }
   const f=tracker.frame(rgba,t);maxLanes=Math.max(maxLanes,tracker.lanes.length);
   if(f.reading?.locked){
     for(const lane of tracker.lanes.filter(x=>x.frame)){
       const px=i=>Math.floor((i%tracker.w+.5)*WIDTH/tracker.w);
       const py=i=>Math.floor((Math.floor(i/tracker.w)+.5)*HEIGHT/tracker.h);
       const side=i=>(px(i)+.5-x0)*c+(py(i)+.5-y0)*s;
       if(side(lane.a)*side(lane.b)<0){correctPair=true;
         lockGap??=Math.round(100*Math.hypot(px(lane.a)-px(lane.b),py(lane.a)-py(lane.b)))/100;}
     }
   }
   if(!f.packet)continue;
   const p=f.packet;
   if(p.tag.join()===tag.join()&&p.data.join()===data.join()&&p.total===data.length&&p.offset===0)exact=true;
   else wrong++;
 }
 return {exact,wrong,maxLanes,correctPair,lockGap};
}
const results=[];
for(const angleDegrees of [0,15])for(const offset of [0,2]){
 const angle=angleDegrees*Math.PI/180;
 const rows=sizes.map(width=>({width,...trial(width,{angle,offset})}));
 assert(rows.find(r=>r.width===32&&r.exact&&r.correctPair),'both rotated and aligned controls must decode');
 for(const r of rows){
   assert.equal(r.wrong,0);if(r.exact)assert(r.correctPair,'a valid lock must sample opposing sides');
 }
 console.log(JSON.stringify({angleDegrees,offset,support:rows.filter(r=>r.exact).map(r=>[r.width,r.lockGap]),
    smallest:rows.find(r=>r.exact)?.width}));
 results.push(rows);
}
for(const kind of ['one','merged'])for(const width of [12,24,32]){
 const r=trial(width,{kind,angle:15*Math.PI/180,offset:2});
 assert.equal(r.exact,false);assert.equal(r.wrong,0);
 console.log(JSON.stringify({kind,width,...r}));
}
const smallestAll=sizes.find(width=>results.every(rows=>rows.find(r=>r.width===width)?.exact));
assert(smallestAll);
console.log('Smallest tested analysis width passing all four controlled geometry sweeps:',smallestAll,'pixels; not a distance guarantee.');
