const W=640,H=480;
const nearTag=[11,88,19,29],tag=[62,19,24,72],bytes=s=>new TextEncoder().encode(s);
const near=dualPackets(bytes('near'),nearTag)[0], far=dualPackets(bytes('abc'),tag)[0];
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
const seeds=[{x0:308,y0:224,angle:0,first:607},{x0:316,y0:232,angle:15,first:617},{x0:309,y0:231,angle:33,first:629}];
const scenarios=[
 {label:'retreat-12',w:48,sigma:0,shiftX:8,shiftY:4},
 {label:'retreat-10',w:40,sigma:0,shiftX:8,shiftY:4},
 {label:'retreat-08',w:32,sigma:0,shiftX:8,shiftY:4},
 {label:'blur-same-size',w:64,sigma:24,shiftX:8,shiftY:4},
 {label:'retreat-12-blur',w:48,sigma:12,shiftX:8,shiftY:4},
 {label:'retreat-10-mid-slot',w:40,sigma:0,shiftX:8,shiftY:4,mid:true},
 {label:'merged-negative',w:48,sigma:0,shiftX:8,shiftY:4,kind:'merged'},
 {label:'one-zone-negative',w:48,sigma:0,shiftX:8,shiftY:4,kind:'one'}
];
const fixture=(s,seed,cold)=>{
 const z=new DualTracker(),f=new FocusedOpticalReader(),light=new GlowTracker(null),weak=new WeakLightFinder();
 const before={w:64,sigma:0,...seed},after={...s,...seed,x0:seed.x0+s.shiftX,y0:seed.y0+s.shiftY};
 const frameData=[before,after].flatMap(shape=>[null,0,1].map(symbol=>makeFrame({...shape,symbol})));
 const raster=frameData.map(img=>{const c=make(W,H); c.getContext('2d',{willReadFrequently:true}).putImageData(img,0,0);return c;});
 const widePixels=raster.map(c=>{g.drawImage(c,0,0,WIDTH,HEIGHT);return g.getImageData(0,0,WIDTH,HEIGHT).data});
 const crops=new Map();
 const farStart=cold?seed.first:seed.first+near.length*DUAL_PERIOD+500;
 const retreatAt=s.mid?farStart+12*DUAL_PERIOD:cold?0:seed.first+near.length*DUAL_PERIOD+134;
 const trace=[],eventCount={nearWide:0,nearFocus:0},time={wide:null,focus:null},wrong=[];
 const held=new DualTracker(); let lastNearRect=null,heldExact=null,heldWrong=0;
 let wLocks=0,fLocks=0,detailSamples=0,minScale=1,nearFirstFocus=null,afterBaseHints=0,afterDetailHints=0;
 function check(pkt,which,t){
  if(!pkt)return;
  const match=(theTag,text)=>pkt.tag.join()===theTag.join()&&pkt.data.join()===Array.from(bytes(text)).join()&&pkt.total===bytes(text).length&&pkt.offset===0;
  if(match(nearTag,'near')&&t<farStart){eventCount[which==='wide'?'nearWide':'nearFocus']++;return}
  if(match(tag,'abc')&&t>=farStart){time[which]??=+(t-farStart).toFixed(3);return}
  wrong.push({which,t,tag:pkt.tag,data:pkt.data});
 }
 for(let i=0,t=0;t<farStart+far.length*DUAL_PERIOD+300;i++,t+=1000/24+(i%3-1)*2){
  const delta=t>=farStart?t-farStart:t-seed.first;
  const b=t>=farStart?far:cold?[]:near, k=Math.floor(delta/DUAL_PERIOD);
  const symbol=k>=0&&k<b.length&&delta-k*DUAL_PERIOD<DUAL_ON?b[k]:null;
  const rasterId=(t>=retreatAt?3:0)+(symbol===null?0:symbol+1);
  const pix=widePixels[rasterId];
  const gl=light.frame(pix,t),zo=z.frame(pix,t);
  const wr=gl.reading?.locked?gl.reading:zo.reading||gl.reading;
  const wk=(!wr?.locked||weak.lanes.length)?weak.frame(pix,t):{};
  const prev=f.phase;
  const pixelsForRect=rect=>{
   const key=[rasterId,rect.x,rect.y,rect.w,rect.h].join(',');
   if(!crops.has(key)){d.drawImage(raster[rasterId],rect.x,rect.y,rect.w,rect.h,0,0,WIDTH,HEIGHT);crops.set(key,d.getImageData(0,0,WIDTH,HEIGHT).data);}
   return crops.get(key);
  };
  const fd=f.frame({videoWidth:W,videoHeight:H},t,[gl.hint,zo.hint,wk.hint],rect=>{
   if(t>=farStart)detailSamples++;return pixelsForRect(rect);
  });
  const phase=f.phase;
  if(t<retreatAt&&f.rect&&phase==='tracking')lastNearRect={x:Math.round(f.rect.x*W),y:Math.round(f.rect.y*H),w:Math.round(f.rect.w*W),h:Math.round(f.rect.h*H)};
  if(!cold&&lastNearRect&&t>=retreatAt){
   const v=held.frame(pixelsForRect(lastNearRect),t);
   if(v.packet){
    const p=v.packet,m=p.tag.join()===tag.join()&&p.data.join()===Array.from(bytes('abc')).join()&&p.offset===0&&p.total===3;
    if(m)heldExact??=+(t-farStart).toFixed(3);else heldWrong++;
   }
  }
  if(phase!==prev)trace.push([+((t-farStart)/1000).toFixed(3),phase,f.focus.target?.kind||null,+f.focus.scale.toFixed(3)]);
  if(t<farStart&&f.rect)nearFirstFocus??=t;
  if(t>=farStart){
   if(f.rect)minScale=Math.min(minScale,f.rect.w);
   if(zo.reading?.locked)wLocks++;
   if(fd.reading?.locked)fLocks++;
   if(zo.hint)afterBaseHints++;
   if(f.localHint)afterDetailHints++;
  }
  check(zo.packet,'wide',t);check(fd.packet,'focus',t);
 }
 return {scenario:s.label,cold,angle:seed.angle,time,wrong,eventCount,nearFirstFocus,detailSamples,minScale,lastNearRect,heldExact,heldWrong,wLocks,fLocks,afterBaseHints,afterDetailHints,trace};
};
const all=[];
for(const s of scenarios.filter(s=>!globalThis.lumaFilter||s.label===globalThis.lumaFilter))for(const seed of seeds)for(const cold of (s.mid?[false]:[false,true]))all.push(fixture(s,seed,cold));
all;
