const assert=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path');
const dir=process.env.LUMA_SOURCE_DIR||p.join(__dirname,'../dist');
const source=['codec','tracker','fec','screen','calibration','glow','dual'].map(f=>fs.readFileSync(dir+'/'+f+'.js','utf8')).join('\n');
const {DualTracker,DualLane,dualPackets,DUAL_ON,DUAL_PERIOD,WIDTH,HEIGHT}=new Function(source+
 '\nreturn {DualTracker,DualLane,dualPackets,DUAL_ON,DUAL_PERIOD,WIDTH,HEIGHT}')();
const tag=[62,19,24,72],data=Array.from(new TextEncoder().encode('abc'));
const bits=dualPackets(Uint8Array.from(data),tag)[0], widths=[12,16,20,24,32], sigmas=[0,1,2,3,4,6,8];
const seeds=[{angle:0,x:77,y:56,start:607},{angle:15,x:79,y:58,start:617},{angle:33,x:77.3,y:57.8,start:629}];
const clamp=v=>Math.min(255,Math.max(0,Math.round(v)));
function erf(x){let sign=Math.sign(x),a=Math.abs(x),t=1/(1+.3275911*a);return sign*(1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-a*a));}
function trial(w,sigma,seed,kind){
 const h=.66*w,a=seed.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a),{x:x0,y:y0,start}=seed;
 const tracker=new DualTracker(),oracle=new DualLane(0,1,0,0);
 const r=[-1,0,1].map(()=>new Uint8ClampedArray(WIDTH*HEIGHT*4));
 const roi=w*1.5+sigma*5;
 const cover=(v,l,h)=>sigma ? (erf((h-v)/(Math.SQRT2*sigma))-erf((l-v)/(Math.SQRT2*sigma)))/2 : Number(v>=l&&v<h);
 for(const f of r)f.fill(22);
 for(let y=Math.max(0,Math.floor(y0-roi));y<Math.min(HEIGHT,y0+roi);y++)
 for(let x=Math.max(0,Math.floor(x0-roi));x<Math.min(WIDTH,x0+roi);x++){
   const dx=x+.5-x0,dy=y+.5-y0,u=dx*c+dy*s,v=-dx*s+dy*c;
   const V=cover(v,-h/2,h/2), L=cover(u,-w/2,0)*V,R=cover(u,0,w/2)*V;
   const vals=[115,210,30];
   const rv=kind==='merged'?vals:kind==='one'?[22,22,22]:[115,30,210];
   for(let k=0;k<3;k++){const i=4*(y*WIDTH+x);r[k][i]=r[k][i+1]=r[k][i+2]=clamp(22+(vals[k]-22)*L+(rv[k]-22)*R);}
 }
 const points=[-1,1].map(sign=>{const x=Math.round(x0+sign*w*.25*c-.5),y=Math.round(y0+sign*w*.25*s-.5);return 4*(y*WIDTH+x)+1;});
 let exact=null,oracleExact=null,wrong=0,oracleWrong=0,maxLanes=0,maxNeutral=0,locked=false,oracleLock=false,opposingPairs=false,signedEdgeFrames=0,spacedEdgeFrames=0,maxOppositeEdge=0;
 const same=p=>p.tag.join()===tag.join()&&p.data.join()===data.join()&&p.total===data.length&&p.offset===0;
 for(let i=0,t=0;t<start+bits.length*DUAL_PERIOD+300;i++,t+=1000/24+(i%3-1)*2){
   const d=t-start, k=Math.floor(d/DUAL_PERIOD), sel=(k>=0&&k<bits.length&&d-k*DUAL_PERIOD<DUAL_ON)?bits[k]+1:0;
   const a=r[sel],f=tracker.frame(a,t),g=oracle.sample(points.map(p=>a[p]),t);
   maxLanes=Math.max(maxLanes,tracker.lanes.length);maxNeutral=Math.max(maxNeutral,tracker.neutral.length);locked||=!!f.reading?.locked||tracker.neutral.some(l=>!!l.lane.frame);oracleLock||=!!oracle.frame;
   const common=tracker.delta.reduce((s,d)=>s+d,0)/tracker.delta.length, pos=[],neg=[];
   let posMax=0,negMax=0;for(let j=0;j<tracker.delta.length;j++){const dj=tracker.delta[j],djAdjusted=dj-common;if(dj*djAdjusted<=0||Math.abs(dj)<14)continue;if(djAdjusted>0)posMax=Math.max(posMax,djAdjusted);else negMax=Math.max(negMax,-djAdjusted);if(Math.abs(djAdjusted)>=20)(djAdjusted>0?pos:neg).push(j);}
   maxOppositeEdge=Math.max(maxOppositeEdge,Math.min(posMax,negMax));
   if(pos.length&&neg.length)signedEdgeFrames++;
   if(pos.some(j=>neg.some(k=>tracker.distance(j,k)>=2&&tracker.distance(j,k)<=28)))spacedEdgeFrames++;
   const u=j=>{const x=Math.floor((j%tracker.w+.5)*WIDTH/tracker.w),y=Math.floor((Math.floor(j/tracker.w)+.5)*HEIGHT/tracker.h);return (x+.5-x0)*c+(y+.5-y0)*s;};
   opposingPairs||=tracker.lanes.some(l=>u(l.a)*u(l.b)<0);
   if(f.packet) same(f.packet)?exact??=(t-start):wrong++;
   if(g) same(g)?oracleExact??=(t-start):oracleWrong++;
 }
 return {w,sigma,angle:seed.angle,x:x0,y:y0,start,kind,exact,oracleExact,wrong,oracleWrong,maxLanes,maxNeutral,locked,oracleLock,opposingPairs,signedEdgeFrames,spacedEdgeFrames,maxOppositeEdge,interiorDifference:r[1][points[0]]-r[1][points[1]]};
}
assert.equal(WIDTH,160);assert.equal(HEIGHT,120);
const results=[];
for(const w of widths)for(const sigma of sigmas)for(const seed of seeds)results.push(trial(w,sigma,seed,'distinct'));
for(const w of [16,32])for(const sigma of [0,2,4,8])for(const seed of seeds)for(const kind of ['merged','one'])results.push(trial(w,sigma,seed,kind));
assert(results.every(r=>r.wrong===0&&r.oracleWrong===0));
assert(results.filter(r=>r.kind!=='distinct').every(r=>r.exact===null&&r.oracleExact===null));
assert(results.filter(r=>r.kind==='distinct'&&r.w===32&&r.sigma===0).every(r=>r.exact!==null&&r.oracleExact!==null));
console.log(JSON.stringify({results},null,2));
