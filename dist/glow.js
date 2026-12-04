// A pixel at the source supplies pulse timing. Its surroundings retain color
// when the center clips to white, including light reflected from a bezel.
class GlowSample {
  constructor(x,y,radius,holdGap=false,requireParity=false){
    Object.assign(this,{x,y,radius,holdGap,requireParity});
    this.levels=[];this.peak=null;this.reader=new CalibratedScreenReader();
    this.syncPulses=[];this.recovery=null;
  }
  observe(rgb,level,now){
    if(this.observedAt!==undefined && now-this.observedAt>2500){
      this.levels=[];this.peak=null;this.gap=null;this.reader=new CalibratedScreenReader();
      this.syncPulses=[];this.recovery=null;
    }
    this.observedAt=now;
    this.levels.push({time:now,level});
    while(this.levels[0].time<now-720)this.levels.shift();
    let low=255,high=0;
    for(const p of this.levels){low=Math.min(low,p.level);high=Math.max(high,p.level)}
    const sortedLevels=this.levels.map(p=>p.level).sort((a,b)=>a-b);const p20=sortedLevels[Math.floor(sortedLevels.length*.2)],p80=sortedLevels[Math.floor(sortedLevels.length*.8)];const adaptiveRatio=(p80-p20)>=30?Math.min(.6,Math.max(.35,(p80-p20)/(high-low||1)*.5)):.43;if(level-low>Math.max(6,(high-low)*adaptiveRatio)){
      this.gap=null;
      if(!this.peak){this.peak=rgb.slice();this.start=now}
      else this.peak=this.peak.map((v,i)=>Math.max(v,rgb[i]));
      return;
    }
    if(!this.peak)return;
    if(this.holdGap){
      if(!this.gap){this.gap={time:now,rgb:rgb.slice()};return}
      if(now-this.gap.time<22)return;
      ({time:now,rgb}=this.gap);
      this.gap=null;
    }
    const delta=this.peak.map((v,i)=>Math.max(0,v-rgb[i]));
    this.peak=null;
    const max=Math.max(...delta);
    const width=now-this.start;
    if(width<8 || width>440 || max<6)return;
    const brief=width<38; // turbo 35ms pulses are brief by design
    if(brief){
      // Weak light or white clipping can create a false color. Brief samples
      // must have real channel separation and go only to the timed decoder.
      const separation=max-Math.min(...delta);
      if(!this.recovery?.active||max<10||separation<Math.max(7,max*.23))return;
    }
    const [r,g,b]=delta.map(v=>v/max);
    let symbol=2;
    if(g>=Math.max(r,b))symbol=1;
    else if(r>=b && b<r*.92)symbol=0;
    else if(r>g+.035)symbol=3;
    if(brief){
      const packet=this.recovery.sample(symbol,this.start,true);
      if(packet){this.recovery=null;this.syncPulses=[]}
      return packet;
    }
    // Keep the existing decoder, and use preamble timing to identify holes
    // when a distant/clipped source loses a pulse entirely.
    const repaired=this.recover(symbol,this.start);
    if(this.requireParity)return repaired;
    const reader=this.reader;
    reader.pulseStart=this.start;
    reader.lastPulse=now;
    reader.observeTiming(symbol);
    const clean=reader.scanBody(symbol);
    const header=reader.fallback.frame?undefined:reader.rollingHeader();
    if(header!==undefined){
      reader.fallback.startFrame(true);
      reader.fallback.frame.push(header);
      reader.fallback.last=now;
      return clean||repaired;
    }
    reader.fallback.sample(-1,now);
    return reader.fallback.sample(symbol,now)||clean||repaired;
  }
  recover(symbol,start){
    const packet=this.recovery?.sample(symbol,start);
    if(packet){this.recovery=null;this.syncPulses=[];return packet}
    if(this.recovery?.active)return;
    const history=this.syncPulses;
    history.push({symbol,start});
    if(history.length>SCREEN_STRONG_SYNC.length)history.shift();
    const observed=history.slice(1-SCREEN_STRONG_SYNC.length);
    const partial=matchedPreambleWithHole(observed,SCREEN_STRONG_SYNC,30,550);
    if(partial){
      this.recovery=new TimedScreenRecovery(partial.onsets,true,this.requireParity);history.length=0;return;
    }
    if(history.length!==SCREEN_STRONG_SYNC.length)return;
    let errors=0;
    for(let i=0;i<history.length;i++)if(history[i].symbol!==SCREEN_STRONG_SYNC[i])errors++;
    if(errors>(this.requireParity?0:1))return;
    const next=new TimedScreenRecovery(history.map(p=>p.start),false,this.requireParity);
    if(next.active){this.recovery=next;history.length=0}
  }
}
class GlowTracker {
  constructor(region){
    this.lanes=[];
    const span=region ? .16 : .46;
    for(const radius of [.13,.234])for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
      const x=(region?.x??.5)+i*span/2,y=(region?.y??.5)+j*span/2;
      if(x>=0&&x<=1&&y>=0&&y<=1)this.lanes.push(new GlowSample(x,y,radius));
    }
    this.sum=new Float64Array(33*25*3);
    this.grid=new LocalPulseGrid(region);
    this.patches=new PatchPulseGrid(region);
  }
  frame(rgba,now){
    const sum=this.sum;
    for(let y=1;y<=24;y++){
      let r=0,g=0,b=0;
      const row=Math.floor((y-.5)*HEIGHT/24)*WIDTH;
      for(let x=1;x<=32;x++){
        const p=4*(row+Math.floor((x-.5)*WIDTH/32));
        r+=rgba[p];g+=rgba[p+1];b+=rgba[p+2];
        const k=3*(y*33+x),up=k-99;
        sum[k]=sum[up]+r;sum[k+1]=sum[up+1]+g;sum[k+2]=sum[up+2]+b;
      }
    }
    let reading=null,hint=null,hintScore=0,score=0,packet;
    const prefer=(lane,rgb,x=lane.x,y=lane.y)=>{
      const reader=lane.reader,frame=reader.fallback.frame||reader.validatedBody?.bytes;
      const rank=reader.timingLocked(now)?(frame?100+frame.length:1):0;
      const pulses=reader.recent, stamp=pulses.at(-1)?.time;
      if(stamp!==undefined&&now-stamp<510){
        let early=false;
        if(!rank&&pulses.length>=4){
          const a=pulses.at(-4),b=pulses.at(-3),c=pulses.at(-2),d=pulses.at(-1);
          const q=b.time-a.time,r=c.time-b.time,u=d.time-c.time;
          early=q>=150&&q<=570&&r>=150&&r<=570&&u>=150&&u<=570&&Math.abs(q-r)<60&&Math.abs(q-u)<60&&new Set([a.symbol,b.symbol,c.symbol,d.symbol]).size>=3;
        }
        const signal=rank||Number(early);
        if(signal&&signal+(1-Math.min(.9,lane.radius))>hintScore){
          hintScore=signal+1-Math.min(.9,lane.radius);
          hint={x,y,radius:lane.radius,stamp,kind:'screen',locked:!!frame};
        }
      }
      if(rank>score){
        score=rank;reading={x,y,radius:lane.radius,rgb,period:reader.period,locked:!!frame,
          packetBytes:frame?.length||0,packetTotal:reader.packetTotal||(frame?22:0)};
      }
    };
    for(const lane of this.lanes){
      const {x,y,radius}=lane;
      const x0=Math.max(0,Math.floor((x-radius)*32)),x1=Math.min(32,Math.ceil((x+radius)*32));
      const y0=Math.max(0,Math.floor((y-radius*.55)*24)),y1=Math.min(24,Math.ceil((y+radius*.55)*24));
      const a=3*(y0*33+x0),b=3*(y0*33+x1),c=3*(y1*33+x0),d=3*(y1*33+x1);
      const area=(x1-x0)*(y1-y0);
      const rgb=[0,1,2].map(i=>(sum[d+i]-sum[b+i]-sum[c+i]+sum[a+i])/area);
      const pt=4*(Math.round(y*(HEIGHT-1))*WIDTH+Math.round(x*(WIDTH-1)));
      const result=lane.observe(rgb,Math.max(rgba[pt],rgba[pt+1],rgba[pt+2]),now);
      if(result)packet=result;
      prefer(lane,rgb);
    }
    const localPacket=this.grid.frame(rgba,now,prefer);
    const patchPacket=this.patches.frame(rgba,now,prefer);
    packet=packet||localPacket||patchPacket;
    return {packet,reading,hint};
  }
}
// Local luminance changes, not fixed central pixels, drive these additional
// acquisition lanes. A slowly moving baseline ignores lamps that are steady.
class LocalPulseGrid {
  constructor(region){
    this.width=Math.ceil(WIDTH/2);
    this.height=Math.ceil(HEIGHT/2);
    this.base=new Float32Array(this.width*this.height);
    this.lanes=[];
    for(let ty=0;ty<6;ty++)for(let tx=0;tx<8;tx++){
      const x=(tx+.5)/8,y=(ty+.5)/6;
      if(region&&Math.hypot(x-region.x,y-region.y)>.26)continue;
      this.lanes.push({lane:new GlowSample(x,y,.07,true),
        x0:Math.floor(tx*this.width/8),x1:Math.floor((tx+1)*this.width/8),
        y0:Math.floor(ty*this.height/6),y1:Math.floor((ty+1)*this.height/6)});
    }
  }
  frame(rgba,now,prefer){
    const previous=this.last;
    const dt=now-previous;
    this.last=now;
    if(previous!==undefined && dt<=0)return;
    const alpha=1-Math.exp(-Math.min(dt,240)/1100);
    let packet;
    for(const {lane,x0,x1,y0,y1} of this.lanes){
      let best=0,bx=x0,by=y0;
      let r=0,g=0,b=0,weight=0;
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        let i=(y*this.width+x),p=(2*y*WIDTH+2*x)*4;
        const R=rgba[p],G=rgba[p+1],B=rgba[p+2];
        const v=Math.max(R,G,B);
        const low=this.base[i];
        if(previous===undefined||dt>2500||v<low){this.base[i]=v;continue}
        const rise=v-low;
        this.base[i]=low+alpha*rise;
        if(rise>best){best=rise;bx=x;by=y}
        if(rise<14)continue;
        // Weight colorful edges more than a white clipped pulse center.
        const w=rise*(v-Math.min(R,G,B))/255;
        r+=w*R;g+=w*G;b+=w*B;weight+=w;
      }
      const rgb=weight?[r/weight,g/weight,b/weight]:[0,0,0];
      if(best>=14){lane.lastX=(2*bx+.5)/WIDTH;lane.lastY=(2*by+.5)/HEIGHT}
      const decoded=lane.observe(rgb,best>=14?best:0,now);
      if(decoded&&!packet)packet=decoded;
      prefer(lane,rgb,lane.lastX??lane.x,lane.lastY??lane.y);
    }
    return packet;
  }
}
// Fixed-size local averages retain timing and hue if one part of a broad
// screen pulse clips to white. Coarse cells can otherwise mix the signal with
// the surrounding screen or a persistent reflection.
class PatchPulseGrid {
  constructor(region=null,dense=false){
    this.step=dense?4:Math.max(4,Math.round(Math.min(WIDTH,HEIGHT)/17));
    this.width=Math.ceil(WIDTH/2);this.height=Math.floor(HEIGHT/2);this.pitch=this.width+1;
    this.sum=new Uint32Array((this.height+1)*this.pitch*3);
    this.patches=[];
    const radius=dense?2:Math.max(3,Math.round(this.step*.57));
    for(let y=this.step-1;y<HEIGHT;y+=this.step)for(let x=this.step-1;x<WIDTH;x+=this.step){
      if(region&&Math.hypot((x+.5)/WIDTH-region.x,(y+.5)/HEIGHT-region.y)>.26)continue;
      const x0=Math.max(0,Math.ceil((x-radius)/2)),x1=Math.min(this.width,Math.floor((x+radius)/2)+1);
      const y0=Math.max(0,Math.ceil((y-radius-1)/2)),y1=Math.min(this.height,Math.floor((y+radius-1)/2)+1);
      if(x1<=x0||y1<=y0)continue;
      const [a,b,c,d]=[y0*this.pitch+x0,y0*this.pitch+x1,y1*this.pitch+x0,y1*this.pitch+x1].map(v=>v*3);
      this.patches.push({a,b,c,d,area:(x1-x0)*(y1-y0),low:Infinity,high:-Infinity,lane:null,
        x:(x+.5)/WIDTH,y:(y+.5)/HEIGHT});
    }
  }
  frame(rgba,now,prefer){
    const {sum,pitch,height,width}=this,stride=pitch*3;
    for(let y=1;y<=height;y++){
      let r=0,g=0,b=0;
      for(let x=1;x<=width;x++){
        const p=((2*y-1)*WIDTH+2*(x-1))*4,i=(y*pitch+x)*3,j=i-stride;
        r+=rgba[p];g+=rgba[p+1];b+=rgba[p+2];
        sum[i]=sum[j]+r;sum[i+1]=sum[j+1]+g;sum[i+2]=sum[j+2]+b;
      }
    }
    let packet;
    for(const p of this.patches){
      const sample=i=>(sum[p.d+i]-sum[p.b+i]-sum[p.c+i]+sum[p.a+i])/p.area;
      const r=sample(0),g=sample(1),b=sample(2),level=(r+g+b)/3;
      if(!p.lane){
        p.low=Math.min(level,p.low+.35);
        p.high=Math.max(level,p.high-.35);
        if(p.high-p.low<13)continue;
        p.lane=new GlowSample(p.x,p.y,this.step/WIDTH);
        p.lane.observe([p.low,p.low,p.low],p.low,now-1);
      }
      const rgb=[r,g,b],result=p.lane.observe(rgb,level,now);
      if(result&&!packet)packet=result;
      prefer(p.lane,rgb);
      // Release quiet history; suppress always-on sources after acquisition.
      if(p.lane.levels.length>5 && !p.lane.peak && now-(p.lane.reader.lastPulse??0)>2300){
        const levels=p.lane.levels;
        let low=255,high=0;
        for(const v of levels){low=Math.min(low,v.level);high=Math.max(high,v.level)}
        if(high-low<9){p.lane=null;p.low=level;p.high=level}
      }
    }
    return packet;
  }
}

// A flashlight is a small, near-white hotspot with no colour to follow. Track
// the brightest cell that is also changing instead of averaging the frame, so
// the pulse reader and the live overlay both sit on the actual light.
class HotspotFinder {
  constructor(){
    this.cols=16;this.rows=12;
    this.base=null;this.mean=null;this.frames=0;
    this.x=.5;this.y=.5;this.radius=.06;
    this.level=0;this.rise=0;this.lane=new GlowSample(.5,.5,.06,true);
    this.held=0;
  }
  frame(rgba,now){
    const cols=this.cols,rows=this.rows,cw=WIDTH/cols,ch=HEIGHT/rows,total=cols*rows;
    if(!this.base){this.base=new Float32Array(total);this.mean=new Float32Array(total);this.frames=0}
    this.frames++;
    let bestIndex=-1,bestScore=-1,bestPeak=0;
    for(let cy=0;cy<rows;cy++){
      const y0=Math.floor(cy*ch),y1=Math.max(y0+1,Math.floor((cy+1)*ch));
      for(let cx=0;cx<cols;cx++){
        const x0=Math.floor(cx*cw),x1=Math.max(x0+1,Math.floor((cx+1)*cw));
        let sum=0,count=0,peak=0;
        for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
          const p=4*(y*WIDTH+x),v=Math.max(rgba[p],rgba[p+1],rgba[p+2]);
          sum+=v;count++;if(v>peak)peak=v;
        }
        const mean=count?sum/count:0,i=cy*cols+cx,low=this.base[i];
        const rise=mean-low;
        if(this.frames<=2||mean<low)this.base[i]=mean;
        else this.base[i]=low+rise*.06;
        this.mean[i]=mean;
        const score=rise*1.6+peak*.22;
        if(score>bestScore){bestScore=score;bestIndex=i;bestPeak=peak}
      }
    }
    if(bestIndex>=0&&bestPeak>=70&&bestScore>=this.held*0.82){
      const cx=bestIndex%cols,cy=Math.floor(bestIndex/cols);
      const x0=Math.floor(cx*cw),x1=Math.max(x0+1,Math.floor((cx+1)*cw));
      const y0=Math.floor(cy*ch),y1=Math.max(y0+1,Math.floor((cy+1)*ch));
      let peak=-1,peakPx=0;
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        const p=4*(y*WIDTH+x),v=Math.max(rgba[p],rgba[p+1],rgba[p+2]);
        if(v>peak){peak=v;peakPx=p}
      }
      const px=peakPx/4;
      this.x=(px%WIDTH+.5)/WIDTH;this.y=(Math.floor(px/WIDTH)+.5)/HEIGHT;
      this.radius=Math.max(cw,ch)/WIDTH*.9;
      this.held=bestScore;this.level=peak;
      this.rise=this.mean[bestIndex]-this.base[bestIndex];
    }else{
      this.held*=0.9;this.level=0;this.rise=0;
    }
    const pt=4*(Math.min(HEIGHT-1,Math.round(this.y*HEIGHT-.5))*WIDTH+Math.min(WIDTH-1,Math.round(this.x*WIDTH-.5)));
    const rgb=[rgba[pt],rgba[pt+1],rgba[pt+2]];
    const level=Math.max(rgb[0],rgb[1],rgb[2]);
    const packet=this.lane.observe(rgb,level,now);
    const hint=level>=45||this.lane.reader.frame?{x:this.x,y:this.y,radius:this.radius,kind:'hotspot',locked:!!this.lane.reader.frame||this.lane.reader.timingLocked(now),stamp:now,level}:null;
    return {packet,hint,rgb,level,rise:Math.round(this.rise)};
  }
}
