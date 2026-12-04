const WIDTH = 160, HEIGHT = 120;
const SYNC = [2, 1, 2, 2, 1, 1, 2, 1];
const TRAINING = [1, 1, 1, 1, 1, 1, 1, 1];
const validLightPeriod=period=>period>=MONO_UNIT*.76&&period<=MONO_UNIT*1.35 || period>=UNIT*.76&&period<=UNIT*1.35;

// Each region keeps its own brightness envelope and pulse decoder.
class LightChannel {
  constructor(x,y) {
    this.x=x;this.y=y;this.low=null;this.high=0;this.level=false;
    this.edge=0;this.fall=null;this.sync=0;this.period=UNIT;
    this.decoder=new Receiver();this.receiving=false;this.pending=null;this.history=[];
  }
  sample(value,now,dt) {
    if(this.low===null){this.low=this.high=value;this.edge=now;return}
    const decay=1-Math.exp(-dt/12000);
    this.low=Math.min(value,this.low+(value-this.low)*decay);
    this.high=Math.max(value,this.high+(value-this.high)*decay);
    const range=this.high-this.low;
    this.contrast=range;
    if(range<10)return;
    const next=value>this.low+range*(this.level?.32:.50);
    if(next!==this.level){
      const at=now,duration=at-this.edge;
      this.edge=at;this.level=next;
      if(next){
        if(this.fall!==null&&(duration<(this.receiving?this.period:MONO_UNIT)*.45||duration>(this.receiving?this.period:UNIT)*3.2))this.reset();
      }else{
        this.fall=at;
        if(this.receiving){
          const units=duration/this.period;
          if(units<.2||units>6){this.reset();return}
          const message=this.decoder.pulse((units>1.5?2:1)*UNIT);
          if(message!==undefined){
            const receipt=this.decoder.receipt;this.reset();
            return message===null?{lost:true}:{message,receipt};
          }
          if(!this.decoder.frame)this.reset();
        }else{
          this.history.push(duration);
          if(this.history.length>SYNC.length)this.history.shift();
          this.sync=0;
          for(let count=1;count<=this.history.length;count++){
            const window=this.history.slice(-count);
            const period=window.reduce((sum,w,i)=>sum+w/SYNC[i],0)/count;
            if(validLightPeriod(period)&&window.every((w,i)=>Math.abs(w/period-SYNC[i])<.49))this.sync=count;
          }
          if(this.sync===SYNC.length){
            this.period=this.history.reduce((sum,w,i)=>sum+w/SYNC[i],0)/SYNC.length;
            this.sync=0;this.history=[];this.receiving=true;this.decoder.pulse(UNIT*5);
          }
        }
      }
    }
    if(this.receiving&&now-this.edge>this.period*6)this.reset();
  }
  reset(){this.history=[];this.receiving=false;this.sync=0;this.decoder.reset()}
}
class OpticalTracker {
  constructor(){
    this.channels=[];
    for(let y=1;y<HEIGHT;y+=6)for(let x=1;x<WIDTH;x+=6)this.channels.push(new LightChannel((x+.5)/WIDTH,(y+.5)/HEIGHT));
    this.colors=this.channels.map(()=>new ColorChannel());
    this.screen=new ScreenTracker();this.last=null;this.region=null;
  }
  select(x,y){this.screen.select(x,y);this.region={x,y};for(const c of this.channels)c.reset();this.colors=this.channels.map(()=>new ColorChannel())}
  clearSelection(){this.region=null;this.screen.region=null;this.screen.follow=null;this.screen.resetProbes()}
  debugView(result){
    const debug={...this.screen.debug};
    if(!result.screen&&result.x!==undefined)debug.target={x:Math.max(0,result.x-.025),y:Math.max(0,result.y-.025),w:.05,h:.05,xCenter:result.x,yCenter:result.y,locked:!!result.locked,seen:true,rgb:result.rgb};
    return debug;
  }
  frame(gray,now,rgba){
    let optical;
    if(rgba){
      optical=this.screen.frame(rgba,now);
      if(this.screen.region)this.region={...this.screen.region};
      if(optical.message!==undefined)return optical;
    }
    const dt=this.last===null?33:now-this.last;this.last=now;
    if(dt<=0||dt>3000){for(const c of this.channels)c.reset()}
    let best=null;
    for(const [index,c] of this.channels.entries()){
      if(this.region&&Math.hypot(c.x-this.region.x,c.y-this.region.y)>(this.region.radius||.22))continue;
      const x=Math.floor(c.x*WIDTH),y=Math.floor(c.y*HEIGHT);
      if(rgba){
        const pixel=(y*WIDTH+x)*4,channel=this.colors[index];
        c.rgb=[rgba[pixel],rgba[pixel+1],rgba[pixel+2]];
        const result=channel.sample(rgba[pixel],rgba[pixel+1],rgba[pixel+2],now);
        if(result)return result;
        if(channel.receiving){const score=2000+(channel.decoder.frame?.length||0);if(!best||score>best.score)best={c,score,color:channel}}
      }
      let value=0;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)value+=gray[Math.min(HEIGHT-1,Math.max(0,y+dy))*WIDTH+Math.min(WIDTH-1,Math.max(0,x+dx))];
      const result=c.sample(value/9,now,Math.max(0,dt));
      if(result?.message!==undefined){for(const other of this.channels)other.reset();return result}
      const score=(c.receiving?1000:c.sync*100)+(c.contrast||0);
      if(!best||score>best.score)best={c,score};
    }
    if(optical?.locked||optical?.calibrated||optical?.bytes>0)return optical;
    if(optical?.period && !best?.color && !best?.c.receiving)return optical;
    if(!best)return {};
    const c=best.c;
    if(best.color)return {x:c.x,y:c.y,contrast:Math.round(c.contrast||0),activity:true,locked:true,sync:0,bytes:best.color.decoder.frame?.length||0,rgb:c.rgb,live:monoLive(best.color.decoder)};
    return {x:c.x,y:c.y,contrast:Math.round(c.contrast||0),activity:(c.contrast||0)>12,locked:c.receiving,sync:c.sync,bytes:c.decoder.frame?.length||0,level:c.level,rgb:c.rgb,live:monoLive(c.decoder)};
  }
}

// Screen pulses carry the bit in hue, so a delayed frame cannot turn 0 into 1.
class ColorChannel {
  constructor(){this.on=false;this.history=[];this.decoder=new Receiver();this.receiving=false;this.last=0}
  sample(r,g,b,now){
    const color=Math.max(g,b)-r>24&&Math.abs(g-b)>24?(g>b?2:1):0;
    if(!color){this.on=false;return}
    if(this.on)return;
    this.on=true;
    if(now-this.last>3000){this.receiving=false;this.history=[];this.decoder.reset()}
    this.last=now;
    if(this.receiving){
      const message=this.decoder.pulse(color*UNIT);
      if(message!==undefined){
        const receipt=this.decoder.receipt;this.receiving=false;this.history=[];
        if(message!==null)return {message,receipt};
      }
      if(!this.decoder.frame)this.receiving=false;
    }else{
      this.history.push(color);
      if(this.history.length>SYNC.length)this.history.shift();
      if(this.history.length===SYNC.length&&this.history.every((v,i)=>v===SYNC[i])){
        this.receiving=true;this.history=[];this.decoder.pulse(UNIT*5);
      }
    }
  }
}

// Live view for the pulse reader: the bytes it has collected so far.
function monoLive(decoder){
  if(!decoder||!decoder.frame)return null;
  return {bytes:decoder.frame.slice(0,22),symbols:[],bits:decoder.bits||0,partialByte:decoder.byte||0,corrected:!!decoder.corrected};
}
function readOpticalFrame(receiver,gray,time,pixels,packets=[]){  for(const packet of packets){
    const result=receiver.screen.collect(packet,time);
    if(result.message!==undefined)return {...result,screen:true};
  }
  return receiver.frame(gray,time,pixels);
}
