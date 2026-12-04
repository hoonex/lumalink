const W=640,H=480;
const tag=[62,19,24,72],foreignTag=[41,19,51,6],bytes=s=>new TextEncoder().encode(s);
const message='안녕하세요',foreign='반갑습니다';
const [near,far]=dualPackets(bytes(message),tag);
const foreignFar=dualPackets(bytes(foreign),foreignTag)[1];
const make=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
const native=make(W,H), wide=make(WIDTH,HEIGHT), crop=make(WIDTH,HEIGHT);
const n=native.getContext('2d',{willReadFrequently:true}),g=wide.getContext('2d',{willReadFrequently:true}),d=crop.getContext('2d',{willReadFrequently:true});
const erf=x=>{let sign=Math.sign(x),a=Math.abs(x),t=1/(1+.3275911*a);return sign*(1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-a*a));};
const to=(data,j,v)=>{data[j]=data[j+1]=data[j+2]=v;data[j+3]=255;};
const makeFrame=({w,sigma,x0,y0,angle,kind='distinct',symbol})=>{
 const im=n.createImageData(W,H),data=im.data;
 for(let j=0;j<data.length;j+=4)to(data,j,22);
 const vx=Math.cos(angle*Math.PI/180),vy=Math.sin(angle*Math.PI/180),half=.33*w,roi=w+sigma*5;
 const [a,b]=symbol==null?[115,115]:symbol===0?[210,30]:[30,210];
 const cover=(v,l,h)=>sigma ? (erf((h-v)/(Math.SQRT2*sigma))-erf((l-v)/(Math.SQRT2*sigma)))/2 : Number(v>=l&&v<h);
 for(let y=Math.max(0,Math.floor(y0-roi));y<Math.min(H,y0+roi);y++)
 for(let x=Math.max(0,Math.floor(x0-roi));x<Math.min(W,x0+roi);x++){
  const X=x+.5-x0,Y=y+.5-y0,u=X*vx+Y*vy,v=-X*vy+Y*vx;
  const vert=cover(v,-half,half),L=cover(u,-w/2,0)*vert,R=cover(u,0,w/2)*vert;
  to(data,4*(y*W+x),22+(a-22)*L+((kind==='merged'?a:kind==='one'?22:b)-22)*R);
 }
 return im;
};
const seeds=[{x0:308,y0:224,angle:0,first:607},{x0:316,y0:232,angle:15,first:617}];
const scenarios=[
 // Gate parameters fixed before reading output. Same acquisition with both roll offsets.
 {label:'retreat',w:40,sh:8,shiftY:4,seed:[0,1]},
 {label:'clean',w:64,sh:0,shiftY:0,seed:[0,1]},
 {label:'cold',w:40,sh:8,shiftY:4,seed:[0],cold:true},
 {label:'blank',w:40,sh:8,shiftY:4,seed:[0],kind:'blank'},
 {label:'one-zone',w:40,sh:8,shiftY:4,seed:[0],kind:'one'},
 {label:'foreign-near',w:40,sh:8,shiftY:4,seed:[0,1],foreign:true},
 {label:'same-tag-off-axis',w:40,sh:78,shiftY:33,seed:[0]},
 {label:'delayed',w:40,sh:8,shiftY:4,seed:[0],gap:2600}
];
const HOP=Object.freeze({rateMs:28,halfSearchNative:46,maxCenterNative:27,firstEvidenceMs:1820,lockMs:6300,
                        expiryMs:50300,lossMs:930});
const VIDEO={videoWidth:W,videoHeight:H};
function match(p,key,total,offset){return !!p&&p.total===total&&p.offset===offset&&p.tag.join()===key.join();}
const rectFor=r=>({x:Math.round(r.x*W),y:Math.round(r.y*H),w:Math.round(r.w*W),h:Math.round(r.h*H)});
function pairMid(t,l){
 return {x:(l.a%t.w+l.b%t.w+1)/(2*t.w),y:(Math.floor(l.a/t.w)+Math.floor(l.b/t.w)+1)/(2*t.h)};
}
function nearPair(t,anchor,rect,l){
 const mid=pairMid(t,l),x=rect.x+mid.x*rect.w,y=rect.y+mid.y*rect.h;
 return Math.hypot(x-anchor.x,y-anchor.y)<=HOP.maxCenterNative;
}
class Shadow {
 constructor({p,rect,anchor,t}){
  Object.assign(this,{p,rect,anchor,t});this.last=-Infinity;this.samples=0;
  this.firstEvidence=null;this.firstLocked=null;this.lastEvidence=-Infinity;this.bestHit=0;this.result=null;
  this.reader=new DualTracker({x:(anchor.x-rect.x)/rect.w,y:(anchor.y-rect.y)/rect.h});
this.rejected=0;this.spatialOff=0;
 }
 frame(pull,t){
  if(this.stop)return;
  const age=t-this.t;
  if(age>HOP.expiryMs||this.firstEvidence===null&&age>HOP.firstEvidenceMs||
     this.firstLocked===null&&age>HOP.lockMs||
     this.firstLocked!==null&&t-this.lastEvidence>HOP.lossMs){this.stop={age,why:'time-or-evidence'};return}
  if(t-this.last<HOP.rateMs)return;
  this.last=t;this.samples++;
  const v=this.reader.frame(pull(this.rect),t);
  const local=this.reader.lanes.filter(l=>nearPair(this.reader,this.anchor,this.rect,l)&&
     t-l.previous<375&&(l.frame||l.hit>=3&&l.turns>=1));
  if(this.reader.lanes.some(l=>!nearPair(this.reader,this.anchor,this.rect,l)&&l.frame&&t-l.previous<375)){this.spatialOff++;return}
  if(local.length){
   this.firstEvidence??=t;
   this.bestHit=Math.max(this.bestHit,...local.map(l=>l.hit));
   if(local.some(l=>l.frame)){this.firstLocked??=t;this.lastEvidence=t}
   // The currently selected known local pair must remain phase-consistent;
   // wide path and projected dimensions are not overridden by this shadow.
  }
  if(!v.packet)return;
  if(!match(v.packet,this.p.tag,this.p.total,SCREEN_CHUNK)||this.firstLocked===null||
     t-this.lastEvidence>375){this.rejected++;return;}
  this.stop={age,why:'verified-target'};this.result=t;
  return v.packet;
 }
}
function fixture(s,seed){
 const z=new DualTracker(),f=new FocusedOpticalReader(),light=new GlowTracker(null),weak=new WeakLightFinder();
 const stock=new ScreenTracker(),target=new ScreenTracker(),v0={message:null,time:null},v1={message:null,time:null};
 const before={w:64,sigma:0,...seed},after={...s,...seed,sigma:0,x0:seed.x0+s.sh,y0:seed.y0+s.shiftY};
 const frameData=[before,after].flatMap(shape=>[null,0,1].map(symbol=>makeFrame({...shape,symbol})));
 const raster=frameData.map(img=>{const c=make(W,H); c.getContext('2d',{willReadFrequently:true}).putImageData(img,0,0);return c;});
 const widePixels=raster.map(c=>{g.drawImage(c,0,0,WIDTH,HEIGHT);return g.getImageData(0,0,WIDTH,HEIGHT).data});
 const crops=new Map();
 const farStart=s.cold?seed.first:seed.first+near.length*DUAL_PERIOD+(s.gap??500);
 const retreatAt=s.cold?0:seed.first+near.length*DUAL_PERIOD+120;
 const spec=bytes(message);
 let shadow=null,ignored=0,armedAt=null,nearVerified=null,narrow=null,source=null,promotions=0,bad=[],shadowP=[];
 function tally(p,collector,out,which,t){
  if(!p)return;
  const r=collector.collect(p,t);
  if(r?.message===undefined)return;
  if(r.message!==message||r.receipt.join()!==tag.join()){bad.push({which,t,r});return}
  out.message??=r.message;out.time??=+(t-farStart).toFixed(3);
 }
 for(let i=0,t=0;t<farStart+far.length*DUAL_PERIOD+300;i++,t+=1000/24+(i%3-1)*2){
  const delta=t>=farStart?t-farStart:t-seed.first, b=t>=farStart?(s.foreign?foreignFar:far):s.cold?[]:near,k=Math.floor(delta/DUAL_PERIOD);
  const symbol=k>=0&&k<b.length&&delta-k*DUAL_PERIOD<DUAL_ON?b[k]:null;
  const rasterId=(t>=retreatAt?3:0)+(symbol===null||s.kind==='blank'&&t>=retreatAt?0:symbol+1);
  // For the no-sender control remove even the neutral patch.
  const pix=s.kind==='blank'&&t>=retreatAt?blank:widePixels[rasterId];
  const pull=rect=>{
   if(s.kind==='blank'&&t>=retreatAt)return blank;
   const key=[rasterId,rect.x,rect.y,rect.w,rect.h].join(',');
   if(!crops.has(key)){d.drawImage(raster[rasterId],rect.x,rect.y,rect.w,rect.h,0,0,WIDTH,HEIGHT);crops.set(key,d.getImageData(0,0,WIDTH,HEIGHT).data);}
   return crops.get(key);
  };
  const gl=light.frame(pix,t),zo=z.frame(pix,t);
  const wr=gl.reading?.locked?gl.reading:zo.reading||gl.reading;
  const wk=(!wr?.locked||weak.lanes.length)?weak.frame(pix,t):{};
  const fd=f.frame(VIDEO,t,[gl.hint,zo.hint,wk.hint],pull);
  if(zo.hint?.kind==='dual'&&zo.hint.locked)source={x:zo.hint.x*W,y:zo.hint.y*H,t};
  if(source&&t-source.t<300&&f.rect&&f.focus.target?.kind==='dual'&&f.rect.w<=.55&&f.phase==='tracking')narrow={r:rectFor(f.rect),t};
  if(zo.packet&&zo.packet.total>SCREEN_CHUNK&&zo.packet.offset===0&&zo.packet.data.length===SCREEN_CHUNK){
   const fresh=source&&narrow&&t-source.t<300&&t-narrow.t<300;
   if(fresh&&!shadow){nearVerified=+t.toFixed(2); armedAt=+(t-farStart).toFixed(3);
    shadow=new Shadow({p:zo.packet,rect:narrow.r,anchor:source,t});}
   else ignored++;
  }
  if(shadow){
   const packet=shadow.frame(pull,t);
   if(packet){promotions++;shadowP.push({offset:packet.offset,matchData:packet.data.join()===Array.from(spec.slice(SCREEN_CHUNK)).join()});tally(packet,target,v1,'shadow',t);}
  }
  for(const p of [zo.packet,fd.packet]) {tally(p,stock,v0,'stock',t);tally(p,target,v1,'candidate',t);}
 }
 const shadowTrace=shadow?{anchor:shadow.anchor,rect:shadow.rect,samples:shadow.samples,firstEvidence:shadow.firstEvidence===null?null:+(shadow.firstEvidence-farStart).toFixed(3),firstLocked:shadow.firstLocked===null?null:+(shadow.firstLocked-farStart).toFixed(3),stop:shadow.stop,rejected:shadow.rejected,spatialOff:shadow.spatialOff,bestHit:shadow.bestHit}:null;
 return {scenario:s.label,angle:seed.angle,v0,v1,nearVerified,armedAt,promotions,ignored,bad,shadowP,shadowTrace};
}
const blank=new Uint8ClampedArray(WIDTH*HEIGHT*4).fill(22);
const all=[];
for(const s of scenarios.filter(s=>!globalThis.lumaFilter||s.label===globalThis.lumaFilter))
 for(const i of s.seed) all.push(fixture(s,seeds[i]));
all;
