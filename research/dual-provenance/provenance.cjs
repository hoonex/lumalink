const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const dir=process.env.LUMA_SOURCE_DIR||path.resolve(__dirname,'../../dist');
const files=['codec','tracker','fec','screen','calibration','glow','dual'];
const source=files.map(n=>fs.readFileSync(path.join(dir,n+'.js'),'utf8')).join('\n');
const exportsCode='\nreturn {DualTracker,dualPackets,DUAL_PERIOD,DUAL_ON,WIDTH,HEIGHT}';
const stock=new Function(source+exportsCode)();
function replaceOnce(s,needle,css){
 assert.equal(s.split(needle).length,2,'one instrumentation target: '+needle);
 return s.replace(needle,css);
}
// Observe the producer exactly when its normal return value is assigned. No
// new gates, rankings, branches controlling packet values, or wire fields.
let traced=replaceOnce(source,'class DualTracker {','const traceLaneIds=new WeakMap();\nlet traceLaneSeq=0;\nconst traceId=l=>traceLaneIds.get(l)|| (traceLaneIds.set(l,++traceLaneSeq),traceLaneSeq);\nclass DualTracker {');
traced=replaceOnce(traced,'    let tracked;','    let tracked,producer,hintProducer;\n    const emitted=[];\n    const record=(kind,l,p)=>{\n      const g=l.geometry, x=kind===\'fixed\'?(l.a%w+l.b%w+1)/(2*w):(g.x+.5)/w,\n        y=kind===\'fixed\'?(Math.floor(l.a/w)+Math.floor(l.b/w)+1)/(2*h):(g.y+.5)/h;\n      const points=kind===\'fixed\'?[l.a,l.b].map(i=>[(i%w+.5)/w,(Math.floor(i/w)+.5)/h]):[-1,1].map(k=>[(g.x+.5+k*.52*g.extent*g.vx)/w,(g.y+.5+k*.52*g.extent*g.vy)/h]);\n      const evidence={id:traceId(l),kind,x,y,points,tag:p.tag.join(\'.\'),t:now};\n      emitted.push(evidence);producer=evidence;\n    };');
traced=replaceOnce(traced,'    for(const lane of this.neutral)tracked=lane.sample(levels,rgba,now)||tracked;','    for(const lane of this.neutral){const q=lane.sample(levels,rgba,now); if(q)record(\'neutral\',lane,q); tracked=q||tracked;}');
traced=replaceOnce(traced,'            tracked=lane.sample(levels,rgba,now)||tracked;','            const q=lane.sample(levels,rgba,now); if(q)record(\'neutral\',lane,q); tracked=q||tracked;');
traced=replaceOnce(traced,'      packet=lane.sample(levels,now)||packet;','      const q=lane.sample(levels,now); if(q)record(\'fixed\',lane,q); packet=q||packet;');
traced=replaceOnce(traced,"        hintRank=nextRank;hint={x,y,radius:radius+.02,stamp:lane.previous,kind:'dual',locked:!!lane.frame};","        hintRank=nextRank;hintProducer=traceId(lane);hint={x,y,radius:radius+.02,stamp:lane.previous,kind:'dual',locked:!!lane.frame};");
// Closure has its own WeakMap so packet metadata need not become part of the wire or API types.
traced=replaceOnce(traced,'    return {packet,reading,hint};\n  }\n  distance(a,b)','    return {packet,reading,hint,_testOnly:{producer,hintProducer,emitted}};\n  }\n  distance(a,b)');
const observed=new Function(traced+exportsCode)();
const {WIDTH,HEIGHT,DUAL_PERIOD,DUAL_ON,dualPackets}=stock;
const exactText=s=>new TextEncoder().encode(s);
const tagA=[61,32,19,24],tagB=[11,88,19,29];
const make=(name,x,y,w,angle,begin,txt,key)=>({name,x,y,w,angle,begin,txt,key,bits:dualPackets(exactText(txt),key)[0]});
const eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
const geometry=[
 {id:'wide-separated',Ax:36,Ay:50,Aw:34,Aa:0,Bx:121,By:63,Bw:34,Ba:0},
 {id:'size-and-roll',Ax:38,Ay:51,Aw:32,Aa:15,Bx:118,By:62,Bw:24,Ba:-12},
 {id:'side-by-side',Ax:57,Ay:59,Aw:22,Aa:0,Bx:103,By:59,Bw:24,Ba:0}
];
const plans=[
 ...geometry.flatMap(g=>[0,83,240,480].map(lag=>({...g,lag,control:'double'}))),
 ...geometry.map(g=>({...g,lag:0,control:'double',equalLength:true})),
 {...geometry[0],lag:0,control:'only-A'},
 {...geometry[0],lag:0,control:'only-B'},
 {...geometry[0],lag:0,control:'neither'}
];
function scene(plan){
 const a=make('A',plan.Ax,plan.Ay,plan.Aw,plan.Aa,615,'aX7',tagA),
  b=make('B',plan.Bx,plan.By,plan.Bw,plan.Ba,615+plan.lag,plan.equalLength?'qQ6':'q346789Z',tagB);
 const src=plan.control==='double'?[a,b]:plan.control==='only-A'?[a]:plan.control==='only-B'?[b]:[];
 for(const s of src){s.c=Math.cos(s.angle*Math.PI/180);s.s=Math.sin(s.angle*Math.PI/180);}
 function cell(px,py,g){
  const u=(px-g.x)*g.c+(py-g.y)*g.s,v=-(px-g.x)*g.s+(py-g.y)*g.c;
  if(Math.abs(u)>=g.w/2||Math.abs(v)>=g.w*.33)return null;
  return Number(u>=0);
 }
 const sx=new stock.DualTracker(),tx=new observed.DualTracker();
 const rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4);
 const ends=[a,b].map(s=>s.begin+s.bits.length*DUAL_PERIOD);
 let hintHistory=[],events=[],noExact=0,seenDualPicks=0;
 const d=(x,y)=>Math.hypot((x.x-y.x)*WIDTH,(x.y-y.y)*HEIGHT);
 const belongs=(p,s)=>cell(p[0]*WIDTH,p[1]*HEIGHT,s);
 for(let i=0,t=0;t<Math.max(...ends)+250;i++,t+=1000/24+(i%3-1)*2){
  rgba.fill(22);
  for(const s of src){
   const elapsed=t-s.begin,k=Math.floor(elapsed/DUAL_PERIOD);
   const bit=k>=0&&k<s.bits.length&&elapsed-k*DUAL_PERIOD<DUAL_ON?s.bits[k]:null;
   for(let y=Math.max(0,Math.floor(s.y-s.w));y<Math.min(HEIGHT,s.y+s.w);y++)
   for(let x=Math.max(0,Math.floor(s.x-s.w));x<Math.min(WIDTH,s.x+s.w);x++){
    const side=cell(x+.5,y+.5,s);
    if(side===null)continue;
    const q=4*(y*WIDTH+x),v=bit===null?115:side===bit?210:30;
    rgba[q]=rgba[q+1]=rgba[q+2]=v;
   }
  }
  const x=sx.frame(rgba,t),y=tx.frame(rgba,t),trace=y._testOnly;
  assert(eq(x.packet,y.packet)&&eq(x.reading,y.reading)&&eq(x.hint,y.hint),'instrumentation must preserve all outputs');
  if(x.hint?.locked)hintHistory.push({t,id:trace.hintProducer,...x.hint});
  if(!x.packet)continue;
  const p=x.packet, prod=trace.producer, expected=src.find(g=>eq(g.key,p.tag));
  assert(prod&&prod.tag===p.tag.join('.'),'producer attached to returned ordinary packet');
  if(!expected||p.offset!==0||p.total!==exactText(expected.txt).length||!eq(Array.from(exactText(expected.txt)),p.data))noExact++;
  const recent=hintHistory.filter(h=>t-h.t<300).at(-1);
  const sourceShape=expected?prod.points.map(k=>belongs(k,expected)):null;
  const e={t:+t.toFixed(3),tag:p.tag.join('.'),expected:expected?.name,kind:prod.kind,id:prod.id,
   midpoint:[+(prod.x*WIDTH).toFixed(2),+(prod.y*HEIGHT).toFixed(2)],sourceShape,
   simultaneousEmitters:trace.emitted.map(q=>[q.id,q.kind,q.tag]),
   recentLocked:recent?{id:recent.id,d:+d(recent,prod).toFixed(2),t:+(t-recent.t).toFixed(3),lastPulseAge:+(t-recent.stamp).toFixed(3),emitter:src.find(s=>belongs([recent.x,recent.y],s)!==null)?.name??null}:null};
  if(recent&&recent.id!==prod.id)seenDualPicks++;
  events.push(e);
 }
 return {configuration:plan.id,lag:plan.lag,control:plan.control,equalLength:!!plan.equalLength,events,noExact,seenDualPicks};
}
assert.equal(WIDTH,160);
assert.equal(HEIGHT,120);
const result=plans.map(scene);
assert.equal(result.filter(r=>r.control==='only-A').flatMap(r=>r.events).length,1);
assert.equal(result.filter(r=>r.control==='only-B').flatMap(r=>r.events).length,1);
assert.equal(result.filter(r=>r.control==='neither').flatMap(r=>r.events).length,0);
assert.equal(result.reduce((s,r)=>s+r.noExact,0),0);
console.log(JSON.stringify(result,null,2));
