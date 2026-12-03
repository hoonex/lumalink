// A two-zone symbol is brightness, not hue. White and black trade places;
// both zones use the same gray between bits to mark the next symbol boundary.
const DUAL_ON=132, DUAL_OFF=108, DUAL_PERIOD=DUAL_ON+DUAL_OFF;
function dualPackets(data,tag){
  return transmitScreenPackets(data,tag).map(symbols=>symbols.flatMap(s=>[s>>1,s&1]));
}
function dualDuration(length){
  const packets=dualPackets(new Uint8Array(length),[0,0,0,0]);
  return packets.reduce((ms,part)=>ms+500+part.length*DUAL_PERIOD,0);
}

const DUAL_SYNC_BITS=SCREEN_STRONG_SYNC.flatMap(symbol=>[symbol>>1,symbol&1]);
class TimedDualReader {
  constructor(){this.sync=[];this.frame=null}
  step(bit,time,brief=false){
    const history=this.sync, frame=this.frame;
    if(brief&&(!frame||!shortPulseOnSlot(time,frame.last,frame.period,7)))return;
    if(frame){
      const elapsed=time-frame.last, slots=Math.round(elapsed/frame.period);
      if(slots<1||slots>7||Math.abs(elapsed-slots*frame.period)>frame.period*.30||frame.index+slots>176){
        this.frame=null;history.length=0;
      }else{
        for(let i=1;i<slots;i++){
          frame.missing.add(frame.index>>3);this.writeBit(frame,0);
        }
        if(brief)frame.short.add(frame.index>>3);
        this.writeBit(frame,bit^frame.invert);
        frame.last=time;frame.period=.92*frame.period+.08*elapsed/slots;
        if(frame.missing.size>4){this.frame=null;return}
        if(frame.index%8)return;
        let packet;
        if(frame.missing.size||frame.short.size||frame.incompletePreamble){
          const erasures=[...frame.missing];
          if(frame.bytes.length===22)packet=readStrongPacket(erasures.length?fecDecodeErasures(frame.bytes,erasures):fecDecode(frame.bytes));
          else packet=repairShort(frame.bytes,erasures);
        }
        if(packet){
          packet.erasureBytes=frame.missing.size;packet.shortPulseBytes=frame.short.size;
          if(frame.incompletePreamble)packet.preambleRecovered=true;
          this.frame=null;return packet;
        }
        if(frame.bytes.length===22)this.frame=null;
        return;
      }
    }
    // Preserve a possible one-bit hole (roughly two periods). A longer
    // silence cannot join two separate transmissions into one preamble.
    if(history.length&&time-history.at(-1).time>670)history.length=0;
    history.push({bit,time});
    if(history.length>DUAL_SYNC_BITS.length)history.shift();
    if(history.length===DUAL_SYNC_BITS.length){
      const invert=history[0].bit^DUAL_SYNC_BITS[0];
      const period=(time-history[0].time)/(history.length-1);
      if(period>=195&&period<=290&&history.every((p,i)=>(p.bit^invert)===DUAL_SYNC_BITS[i]&&
        (i===0||Math.abs(p.time-history[i-1].time-period)<=period*.30))){
        this.startFrame(time,period,invert);
        return;
      }
    }
    if(history.length>=DUAL_SYNC_BITS.length-1){
      const pulses=history.slice(1-DUAL_SYNC_BITS.length).map(p=>({symbol:p.bit,start:p.time}));
      const match=matchedPreambleWithHole(pulses,DUAL_SYNC_BITS,195,290,true);
      if(match)this.startFrame(time,match.period,match.invert,true);
    }
  }
  startFrame(last,period,invert,incompletePreamble=false){
    this.frame={last,period,invert,incompletePreamble,missing:new Set(),short:new Set(),bytes:[],index:0,value:0};
    this.sync.length=0;
  }
  writeBit(frame,bit){
    frame.value=(frame.value<<1)|bit;
    if(++frame.index%8===0){frame.bytes.push(frame.value);frame.value=0}
  }
}

class DualLane {
  constructor(a,b,base,now){
    Object.assign(this,{a,b,base,last:now,edge:now});
    this.level=-1;
    this.hit=0;this.turns=0;this.timed=new TimedDualReader();
    this.readers=Array.from({length:4},()=>new ScreenReader());
  }
  take(bit,now){
    const gap=now-this.previous;
    if(Number.isFinite(gap)&&(gap<145||gap>355)){
      this.hit=0;this.turns=0;this.prevBit=undefined;
      for(const r of this.readers)r.reset();
    }
    this.previous=now;
    let packet;
    const repaired=this.timed.step(bit,now);
    if(this.prevBit!==undefined){
      if(bit!==this.prevBit)this.turns++;
      const symbol=(this.prevBit<<1)|bit,phase=(this.hit&1)*2;
      for(let p=0;p<2;p++){
        const reader=this.readers[phase+p];
        // Before lock, only an entirely matching sync run is admitted.
        const s=symbol^(p?3:0);
        if(!reader.frame&&reader.sync.length>=SCREEN_STRONG_SYNC.length-1){
          const history=[...reader.sync.slice(-9),s];
          reader.sync=history.slice(0,-1);
          if(!history.every((v,i)=>v===SCREEN_STRONG_SYNC[i])&&
             !history.every((v,i)=>v===SCREEN_SYNC[i])){
            reader.sync=history;continue;
          }
        }
        reader.sample(-1,now);
        packet=reader.sample(s,now)||packet;
      }
    }
    this.hit++;
    this.prevBit=bit;
    if(packet)this.timed.frame=null;
    return packet||repaired;
  }
  sample(values,now){
    const a=values[this.a],b=values[this.b];
    const contrast=(a-b)/(a+b+24);
    const shift=contrast-this.base;
    const strength=Math.abs(shift);
    const delta=Math.abs(a-b-this.base*(a+b+24));
    const active=strength>(this.level>=0?.075:.12) && delta>13;
    if(active){
      this.last=now;
      const bit=Number(shift>0);
      if(this.level===-1){this.level=bit;this.edge=now;this.edgeStrong=strength>=.22&&delta>=26}
      else if(this.level!==bit){this.level=-2}
      return;
    }
    if(this.level===-1){this.base+=.035*(contrast-this.base);return}
    const bit=this.level,duration=now-this.edge;
    this.level=-1;
    if(bit<0||duration<8||duration>230)return;
    if(duration<36)return this.edgeStrong?this.timed.step(bit,this.edge,true):undefined;
    return this.take(bit,this.edge);
  }
  get frame(){return this.readers.find(r=>r.frame)?.frame||this.timed.frame?.bytes}
}

const dualLuma=(rgba,p)=>rgba[p]+2*rgba[p+1]+rgba[p+2];

function neutralShape(levels,w,h,cx,cy,floor){
  const mask=new Uint8Array(w*h),start=Math.max(0,Math.min(w-1,Math.round(cx)))+
    w*Math.max(0,Math.min(h-1,Math.round(cy)));
  const list=levels[start]>=floor?[start]:[];
  mask[start]=1;
  for(let k=0;k<list.length&&list.length<90;k++){
    const q=list[k], x=q%w, y=Math.floor(q/w);
    for(const [u,v] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){
      if(u<0||u>=w||v<0||v>=h)continue;
      const i=v*w+u;
      if(mask[i]||levels[i]<floor)continue;
      mask[i]=1;list.push(i);
    }
  }
  if(list.length<6||list.length>=90)return;
  let x=0,y=0,average=0;
  for(const k of list){x+=k%w;y+=Math.floor(k/w);average+=levels[k]}
  x/=list.length;y/=list.length;average/=list.length;
  let xx=0,yy=0,xy=0;
  for(const k of list){
    const dx=k%w-x,dy=Math.floor(k/w)-y;
    xx+=dx*dx;yy+=dy*dy;xy+=dx*dy;
  }
  const angle=.5*Math.atan2(2*xy,xx-yy),vx=Math.cos(angle),vy=Math.sin(angle);
  let extent=0,cross=0;
  for(const k of list){
    const dx=k%w-x,dy=Math.floor(k/w)-y;
    extent=Math.max(extent,Math.abs(dx*vx+dy*vy));cross=Math.max(cross,Math.abs(-dx*vy+dy*vx));
  }
  if(extent<1.4||cross<.6||extent/cross>4)return;
  return {x,y,vx,vy,extent,cross,average,area:list.length};
}

class NeutralDualLane{
  constructor(s,floor,now){
    this.geometry=s;this.floor=floor;this.neutralAt=now;
    this.lane=new DualLane(0,1,0,now);
  }
  patch(rgba,x,y){
    const groups=[];
    for(let dy=-2;dy<=2;dy+=2)for(let dx=-2;dx<=2;dx+=2){
      const nx=Math.max(0,Math.min(WIDTH-1,Math.round((x+.5)*WIDTH/32+dx)));
      const ny=Math.max(0,Math.min(HEIGHT-1,Math.round((y+.5)*HEIGHT/24+dy)));
      groups.push(dualLuma(rgba,(ny*WIDTH+nx)*4)*.25);
    }
    groups.sort((a,b)=>a-b);
    return (groups[3]+groups[4]+groups[5])/3;
  }
  samplePair(rgba,g){
    const shift=.52*g.extent;
    return [this.patch(rgba,g.x+shift*g.vx,g.y+shift*g.vy),this.patch(rgba,g.x-shift*g.vx,g.y-shift*g.vy)];
  }
  sample(levels,rgba,now){
    let g=this.geometry;
    const proposed=neutralShape(levels,32,24,g.x,g.y,this.floor);
    let values;
    if(proposed&&proposed.area>=.73*g.area&&proposed.area<=1.32*g.area&&
      Math.hypot(proposed.x-g.x,proposed.y-g.y)<2.25&&
      Math.abs(proposed.vx*g.vx+proposed.vy*g.vy)>.84&&
      Math.abs(proposed.average-g.average)<36){
      if(proposed.vx*g.vx+proposed.vy*g.vy<0){proposed.vx*=-1;proposed.vy*=-1}
      values=this.samplePair(rgba,proposed);
      // Neutral support must be bright in both inferred interiors. An
      // illuminated half alone cannot steer the geometry.
      if(Math.min(...values)>this.floor&&Math.abs(values[0]-values[1])<30){
        this.geometry={...proposed,area:.94*g.area+.06*proposed.area};
        this.neutralAt=now;
        if(this.lane.level===-1)this.lane.base=.92*this.lane.base+
          .08*(values[0]-values[1])/(values[0]+values[1]+24);
        return this.lane.sample(values,now);
      }
    }
    values=this.samplePair(rgba,g);
    return this.lane.sample(values,now);
  }
}

class DualTracker {
  constructor(region=null){
    this.region=region;
    this.w=32;this.h=24;
    const n=this.w*this.h;
    this.previous=new Float32Array(n);
    this.levels=new Float32Array(n);
    this.delta=new Float32Array(n);
    this.lanes=[];this.neutral=[];
  }
  frame(rgba,now){
    const {w,h,levels,previous,delta}=this;
    let sum=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=y*w+x,px=Math.floor((x+.5)*WIDTH/w),py=Math.floor((y+.5)*HEIGHT/h);
      const p=(py*WIDTH+px)*4;
      const row=WIDTH*4;
      levels[i]=(dualLuma(rgba,p)+dualLuma(rgba,p-4)+dualLuma(rgba,p+4)+
        dualLuma(rgba,p-row)+dualLuma(rgba,p+row))*.05;
      delta[i]=levels[i]-previous[i];sum+=delta[i];
    }
    if(this.time===undefined||now-this.time>600){
      this.lanes=[];this.neutral=[];previous.set(levels);this.time=now;return {};
    }
    this.time=now;
    const common=sum/levels.length;
    const pos=[],neg=[];
    for(let i=0;i<delta.length;i++){
      const d=delta[i]-common;
      if(Math.abs(d)<20||Math.abs(delta[i])<14||d*delta[i]<0)continue;
      if(this.region && Math.hypot((i%w+.5)/w-this.region.x,(Math.floor(i/w)+.5)/h-this.region.y)>.25)continue;
      (d>0?pos:neg).push([i,Math.abs(d)]);
    }
    // Limit work to a few spatially distinct, anti-correlated bright regions.
    const diverse=points=>{
      points.sort((a,b)=>b[1]-a[1]);const out=[];
      for(const p of points){
        if(out.every(q=>this.distance(p[0],q[0])>2))out.push(p);
        if(out.length===4)break;
      }
      return out;
    };
    const bright=diverse(pos),dim=diverse(neg);
    this.lanes=this.lanes.filter(l=>now-l.last<850);
    this.neutral=this.neutral.filter(l=>now-l.neutralAt<760);
    let tracked;
    for(const lane of this.neutral)tracked=lane.sample(levels,rgba,now)||tracked;
    for(const [a] of bright)for(const [b] of dim){
      if(this.distance(a,b)<2||this.distance(a,b)>28||this.lanes.length>=16)continue;
      const ratio=(x,y)=>(x-y)/(x+y+24);
      const pre=ratio(previous[a],previous[b]),post=ratio(levels[a],levels[b]);
      if(this.neutral.length<3&&Math.min(Math.abs(pre),Math.abs(post))<.16&&Math.abs(pre-post)>.30){
        const neutral=Math.abs(pre)<Math.abs(post)?previous:levels, xx=(a%w+b%w)/2, yy=(Math.floor(a/w)+Math.floor(b/w))/2;
        const floor=Math.min(neutral[a],neutral[b])*.71;
        const s=neutralShape(neutral,w,h,xx,yy,floor);
        if(s&&!this.neutral.some(l=>Math.hypot(s.x-l.geometry.x,s.y-l.geometry.y)<3)){
          const nx=a%w-b%w,ny=Math.floor(a/w)-Math.floor(b/w);
          if(Math.abs((nx*s.vx+ny*s.vy)/Math.hypot(nx,ny))>.62){
            const lane=new NeutralDualLane(s,floor,now);
            this.neutral.push(lane);
            tracked=lane.sample(levels,rgba,now)||tracked;
          }
        }
      }
      if(Math.min(Math.abs(pre),Math.abs(post))>.23||Math.abs(pre-post)<.18)continue;
      if(this.lanes.some(l=>this.distance(a,l.a)<1.5&&this.distance(b,l.b)<1.5||
        this.distance(a,l.b)<1.5&&this.distance(b,l.a)<1.5))continue;
      this.lanes.push(new DualLane(a,b,Math.abs(pre)<Math.abs(post)?pre:post,now));
    }
    previous.set(levels);
    let reading,packet=tracked,hint,rank=0,hintRank=0;
    for(const lane of this.lanes){
      packet=lane.sample(levels,now)||packet;
      const score=lane.frame?100+lane.frame.length:lane.hit>=7&&now-lane.previous<600?Math.min(lane.hit,30):0;
      const canFocus=lane.frame||lane.hit>=5&&lane.turns>=3;
      if(!canFocus&&score<=rank)continue;
      const x=(lane.a%w+lane.b%w+1)/(2*w),y=(Math.floor(lane.a/w)+Math.floor(lane.b/w)+1)/(2*h);
      const dx=Math.abs(lane.a%w-lane.b%w)/w,dy=Math.abs(Math.floor(lane.a/w)-Math.floor(lane.b/w))/h;
      const radius=Math.max(.045,dx/2,dy/2);
      const nextRank=(score||.5)+1-radius;
      if(canFocus&&nextRank>hintRank&&now-lane.previous<540){
        hintRank=nextRank;hint={x,y,radius:radius+.02,stamp:lane.previous,kind:'dual',locked:!!lane.frame};
      }
      if(score<=rank)continue;
      rank=score;
      reading={x,y,radius:Math.max(.06,dx/2,dy*.9),period:DUAL_PERIOD,locked:!!lane.frame,
        packetBytes:lane.frame?.length||0,packetTotal:lane.frame?(lane.frame[0]>=0xe1&&lane.frame[0]<=0xe8?11+lane.frame[0]-0xe0:22):0};
    }
    return {packet,reading,hint};
  }
  distance(a,b){return Math.hypot(a%this.w-b%this.w,Math.floor(a/this.w)-Math.floor(b/this.w))}
}
