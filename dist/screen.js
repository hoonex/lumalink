const SCREEN_COLORS = ['#ff3040','#40ff60','#4050ff','#ff40ff'];
const SCREEN_SYNC = [0,1,2,3,0,3,1,2,1,3];
const SCREEN_STRONG_SYNC = [0,1,2,3,2,0,3,1,0,2];
const SCREEN_ON = 120, SCREEN_OFF = 100, SCREEN_CHUNK = 8;// Ultra Turbo: 35ms on + 15ms off = 50ms symbol period (goal 35-50ms). 4-level modulation already carries 2 bits/symbol (halves symbol count). Turbo preamble = 4-symbol high-speed beacon (<0.3s start delay).
const TURBO_ON = 35, TURBO_OFF = 15, TURBO_PRE_BEEP = 4;const TURBO_SYNC = [0,1,2,3];const TURBO_PERIOD_MIN = 30, TURBO_PERIOD_MAX = 90;
function screenPackets(data,tag) {
  const packets=[];
  for(let offset=0;offset<Math.max(1,data.length);offset+=SCREEN_CHUNK){
    const chunk=Array.from(data.slice(offset,offset+SCREEN_CHUNK));
    const strong=data.length>0;
    const bytes=[strong?0xd3:0xd2,...tag,data.length,offset,chunk.length,...chunk];
    if(strong)while(bytes.length<16)bytes.push(0);
    const check=crc(bytes);bytes.push(check>>8,check&255);
    const encoded=strong?fecEncode(bytes):bytes;
    const symbols=(strong?SCREEN_STRONG_SYNC:SCREEN_SYNC).slice();
    for(const byte of encoded)for(let shift=6;shift>=0;shift-=2)symbols.push((byte>>shift)&3);
    packets.push(symbols);
  }
  return packets;
}
// A single-chunk message carries its length in the header. Its CRC precedes
// the extra parity so a clean synchronized receiver can finish immediately.
function transmitScreenPackets(data, tag) {
  if (!data.length || data.length > SCREEN_CHUNK) return screenPackets(data, tag);
  const body = [0xe0 + data.length, ...tag, ...data];
  const check = crc(body);
  const bytes = fecEncode([...body, check >> 8, check & 255]);
  const symbols = SCREEN_STRONG_SYNC.slice();
  for (const byte of bytes) {
    for (let shift = 6; shift >= 0; shift -= 2) symbols.push((byte >> shift) & 3);
  }
  return [symbols];
}
function shortPacket(body) {
  if (!body || body.length < 8 || body.length > 15 ||
      body[0] !== 0xe0 + body.length - 7 ||
      crc(body.slice(0,-2)) !== (body.at(-2) << 8 | body.at(-1))) return;
  return {tag:body.slice(1,5), total:body.length-7, offset:0, data:body.slice(5,-2)};
}
function repairShort(bytes, missing=[]) {
  if (bytes.length < 12 || bytes.length > 19) return;
  const pad = 22-bytes.length;
  const padded = [...Array(pad).fill(0), ...bytes];
  const body = missing.length ? fecDecodeErasures(padded, missing.map(i=>i+pad)) : fecDecode(padded);
  if (body && body.slice(0,pad).every(value=>value===0)) return shortPacket(body.slice(pad));
}
function screenTiming(mode){return ({normal:[SCREEN_ON,SCREEN_OFF],turbo:[TURBO_ON,TURBO_OFF],fast:[65,65],steady:[240,200],stable:[130,130],torch:[130,130]})[mode]||[SCREEN_ON,SCREEN_OFF]}
function screenPassTiming(length,pass){
  // Keep the original fast path. Alternate a larger sampling window on
  // retries for longer messages (e.g. phones dropping a camera frame).
  return length>SCREEN_CHUNK && pass%2===0 ? [165,175] : screenTiming('normal');
}
function screenDuration(length,mode){
  if(!Number.isInteger(length)||length<0||length>LIMIT)return null;
  const packets=transmitScreenPackets(new Uint8Array(length),[0,0,0,0]);
  const symbols=packets.reduce((sum,packet)=>sum+packet.length,0),[on,off]=screenTiming(mode);
  var overhead=(mode==='turbo'?TURBO_PRE_BEEP*(TURBO_ON+TURBO_OFF):500);return {on,off,symbols,parts:packets.length,milliseconds:symbols*(on+off)+packets.length*overhead};
}
function syncErrors(history,pattern){return history.reduce((errors,symbol,index)=>errors+(symbol!==pattern[index]),0)}
class ScreenReader {
  constructor(){this.reset();this.on=false;this.last=0}
  reset(){this.sync=[];this.frame=null;this.byte=0;this.parts=0;this.strong=false}
  startFrame(strong=false){this.strong=strong;this.frame=[];this.byte=0;this.parts=0}
  sample(symbol,now){
    if(symbol<0){this.on=false;return}
    if(this.on)return;
    this.on=true;
    if(now-this.last>(this.strong?2500:1200))this.reset(); // adaptive sampling: turbo resets faster
    this.last=now;
    if(!this.frame){
      this.sync.push(symbol);
      if(this.sync.length>SCREEN_SYNC.length)this.sync.shift();
      if(this.sync.length===SCREEN_SYNC.length){
        if(syncErrors(this.sync,SCREEN_STRONG_SYNC)<=2)this.startFrame(true);
        else if(this.sync.every((s,i)=>s===SCREEN_SYNC[i]))this.startFrame();
      }
      return;
    }
    this.byte=(this.byte<<2)|symbol;
    if(++this.parts<4)return;
    this.frame.push(this.byte);this.byte=0;this.parts=0;
    let frame;
    const strong=this.strong;
    if(strong){
      const compact = shortPacket(this.frame) || repairShort(this.frame);
      if(compact){this.reset();return compact}
      if(this.frame.length<22)return;
      frame=fecDecode(this.frame);
      this.reset();
      if(!frame)return;
    }else{
      if(this.frame[0]!==0xd2||this.frame.length>SCREEN_CHUNK+10){this.reset();return}
      if(this.frame.length<8)return;
      const [total,offset,length]=this.frame.slice(5,8);
      if(total>LIMIT||length>SCREEN_CHUNK||offset+length>total||(total>0&&length===0)||(total===0&&(offset!==0||length!==0))){this.reset();return}
      if(this.frame.length!==length+10)return;
      frame=this.frame.slice();this.reset();
    }
    if(strong)return readStrongPacket(frame);
    const valid=()=>crc(frame.slice(0,-2))===(frame.at(-2)<<8|frame.at(-1));
    if(!valid()){
      let repaired=null;
      // The fixed-size header has already passed its structural checks.
      for(let index=1;index<frame.length;index++)for(let bit=0;bit<8;bit++){
        frame[index]^=1<<bit;
        if(valid()){if(repaired)return;repaired=frame.slice()}
        frame[index]^=1<<bit;
      }
      if(!repaired)return;
      frame.splice(0,frame.length,...repaired);
    }
    const [size,start,count]=frame.slice(5,8);
    if(frame[0]!==0xd2||size>LIMIT||count>SCREEN_CHUNK||start+count>size||(size>0&&!count)||count+10!==frame.length)return;
    return {tag:frame.slice(1,5),total:size,offset:start,data:frame.slice(8,8+count)};
  }
}
function readStrongPacket(frame) {
  if (!frame || frame.length !== 18 || frame[0] !== 0xd3 ||
      crc(frame.slice(0, -2)) !== (frame[16] << 8 | frame[17])) return;
  const [total, offset, length] = frame.slice(5, 8);
  if (!total || total > LIMIT || !length || length > SCREEN_CHUNK ||
      offset % SCREEN_CHUNK || length !== Math.min(SCREEN_CHUNK, total - offset)) return;
  return {tag:frame.slice(1,5),total,offset,data:frame.slice(8,8+length)};
}
// Stricter gate for brief, high-contrast observations after synchronization.
function shortPulseOnSlot(onset,last,period,maxSlots) {
  const elapsed=onset-last,slots=Math.round(elapsed/period);
  return slots>=1 && slots<=maxSlots && Math.abs(elapsed-slots*period)<=period*.22;
}
// A single absent interior preamble observation leaves one double-length
// interval. Require all remaining symbols, both anchors and a unique clock.
function matchedPreambleWithHole(pulses,pattern,minPeriod,maxPeriod,invert=false){
  const length=pattern.length;
  if(pulses.length!==length-1||length<5)return null;
  const first=pulses[0].start,last=pulses.at(-1).start;
  const period=(last-first)/(length-1);
  if(!Number.isFinite(period)||period<minPeriod||period>maxPeriod)return null;
  const polarity=invert?(pulses[0].symbol^pattern[0]):0;
  let found=null;
  for(let hole=1;hole<length-1;hole++){
    const around=pulses[hole].start-pulses[hole-1].start;
    if(!Number.isFinite(around)||Math.abs(around-period*2)>period*.29)continue;
    let valid=true,previous=0;
    for(let i=0;i<pulses.length;i++){
      const slot=i+(i>=hole?1:0), observation=pulses[i];
      if((observation.symbol^polarity)!==pattern[slot]||
         !Number.isFinite(observation.start)||
         Math.abs(observation.start-first-slot*period)>period*.30||
         i>0&&Math.abs(observation.start-pulses[i-1].start-(slot-previous)*period)>period*.30){
        valid=false;break;
      }
      previous=slot;
    }
    if(!valid)continue;
    if(found)return null;
    const onsets=pulses.map(p=>p.start);
    onsets.splice(hole,0,(onsets[hole-1]+onsets[hole])/2);
    found={onsets,period,invert:polarity};
  }
  return found;
}
class TimedScreenRecovery {
  constructor(onsets, partialPreamble=false, requireParity=false) {
    this.partialPreamble=partialPreamble;this.requireParity=requireParity;
    const intervals = onsets.slice(1).map((start,index)=>start-onsets[index]);
    const period = (onsets.at(-1) - onsets[0]) / intervals.length;
    this.period = period;
    this.active = intervals.length === SCREEN_STRONG_SYNC.length - 1 &&
      period >= TURBO_PERIOD_MIN && period <= 550 &&
      intervals.every(gap=>Number.isFinite(gap) && Math.abs(gap-period)<=period*.31);
    this.last = onsets.at(-1);
    this.symbols = [];
    this.missing = new Set();
    this.short = new Set();
  }
  sample(symbol, onset, brief=false) {
    if (!this.active) return;
    if(brief&&!shortPulseOnSlot(onset,this.last,this.period,5))return;
    const elapsed = onset - this.last;
    const slots = Math.round(elapsed / this.period);
    // A long blackout or uneven timing is ambiguous. Leave the ordinary decoder running.
    if (slots < 1 || slots > 5 || Math.abs(elapsed-slots*this.period)>this.period*.31 ||
        this.symbols.length+slots>88) {
      this.active = false;
      return;
    }
    this.last = onset;
    this.period = .9*this.period+.1*(elapsed/slots);
    for (let gap=1; gap<slots; gap++) {
      this.missing.add(this.symbols.length >> 2);
      this.symbols.push(0);
    }
    if (this.missing.size > 4) {
      this.active = false;
      return;
    }
    if(brief)this.short.add(this.symbols.length >> 2);
    this.symbols.push(symbol);
    if ((!this.missing.size && !this.short.size && !this.partialPreamble && !this.requireParity) || this.symbols.length % 4 || this.symbols.length < 48) return;
    const bytes = [];
    for (let index=0; index<this.symbols.length; index+=4) {
      bytes.push(this.symbols[index]<<6 | this.symbols[index+1]<<4 |
        this.symbols[index+2]<<2 | this.symbols[index+3]);
    }
    const erasures=[...this.missing];
    const packet = bytes.length === 22 ? readStrongPacket(erasures.length?fecDecodeErasures(bytes,erasures):fecDecode(bytes)) : repairShort(bytes,erasures);
    if(packet || bytes.length===22)this.active=false;
    if (packet) {packet.erasureBytes = this.missing.size;packet.shortPulseBytes=this.short.size;packet.preambleRecovered=this.partialPreamble}
    return packet;
  }
}
function imageMedian(samples) {
  return [0,1,2].map(channel=>samples.map(rgb=>rgb[channel]).sort((a,b)=>a-b)[Math.floor(samples.length/2)]||0);
}
function imagePixel(rgba,x,y) {
  const pixel=(Math.min(HEIGHT-1,Math.max(0,Math.round(y)))*WIDTH+Math.min(WIDTH-1,Math.max(0,Math.round(x))))*4;
  return [rgba[pixel],rgba[pixel+1],rgba[pixel+2]];
}
function borderAmbient(rgba) {
  const samples=[];
  for(let i=0;i<12;i++){
    const x=i*(WIDTH-1)/11,y=i*(HEIGHT-1)/11;
    samples.push(imagePixel(rgba,x,0),imagePixel(rgba,x,HEIGHT-1),imagePixel(rgba,0,y),imagePixel(rgba,WIDTH-1,y));
  }
  return imageMedian(samples);
}
function ringAmbient(rgba,box) {
  const x=box.x*WIDTH,y=box.y*HEIGHT,w=box.w*WIDTH,h=box.h*HEIGHT;
  const samples=[];
  for(let i=0;i<4;i++){
    const step=(i+.5)/4;
    samples.push(imagePixel(rgba,x-2,y+h*step),imagePixel(rgba,x+w+2,y+h*step),imagePixel(rgba,x+w*step,y-2),imagePixel(rgba,x+w*step,y+h+2));
  }
  return imageMedian(samples);
}
function subtractAmbient(rgb,ambient) {return rgb.map((value,index)=>Math.max(0,value-ambient[index]))}
function trackPriority(track) {
  return (track.reader.frame?1000000:0)+(track.reader.calibrated?100000:0)+track.reader.sync.length*1000+Math.min(track.area,999);
}// High-contrast binary flash front-end: adaptive threshold from a sliding
// percentile window instead of a fixed high/low span. Color wash-out (white
// clipping hurts RGB least when only luminance gates the pulse.
function adaptiveThreshold(history){  if(!history.length)return 0;  const s=[...history].sort((a,b)=>a-b);  const lo=s[Math.floor(s.length*.2)],hi=s[Math.floor(s.length*.8)];  return lo+(hi-lo)*.5;}
class ScreenProbe {
  constructor(x,y) {
    this.x=x;this.y=y;this.reader=new CalibratedScreenReader();
    this.high=0;this.low=255;this.history=[];
  }
  sample(rgba,now) {
    const rgb=imagePixel(rgba,this.x*WIDTH,this.y*HEIGHT);
    const peak=Math.max(...rgb);
    this.history.push(peak);if(this.history.length>64)this.history.shift();    this.high=Math.max(peak,this.high-1);
    this.low=Math.min(peak,this.low+1);
    const thr=adaptiveThreshold(this.history);    const span=this.high-this.low;
    const on=span>=30 && peak>Math.max(this.low+span*.48,thr);
    return this.reader.observe(on?rgb:null,now);
  }
}
const SCREEN_ASSEMBLY_TTL=180000, SCREEN_ASSEMBLY_LIMIT=3;
class ScreenTracker {
  constructor(){
    this.tracks=[];this.lastTime=0;this.assembly=null;this.assemblies=new Map();this.region=null;this.follow=null;this.failures=0;
    this.hues=new Int16Array(WIDTH*HEIGHT);this.visited=new Uint8Array(WIDTH*HEIGHT);
    this.queue=new Int32Array(WIDTH*HEIGHT);
    this.previousHues=new Int16Array(WIDTH*HEIGHT).fill(-1);
    this.debug={blobs:[],region:null,target:null};
    this.resetProbes();
  }
  resetProbes(){
    const r=this.region;
    this.probes=[];
    for(const dy of [-1,0,1])for(const dx of [-1,0,1]){
      const step = r ? .08 : .25;
      this.probes.push(new ScreenProbe((r?.x??.5)+dx*step,(r?.y??.5)+dy*step));
    }
  }
  // What the winning reader has collected so far, for the live preview in the
  // app: two-bit symbols, growing packet bytes and the partially built byte.
  liveView(reader){
    if(!reader)return null;
    const decoder=reader.decoder||reader,fallback=reader.fallback;
    const active=decoder?.frame?decoder:fallback;
    const frame=(active?.frame||[]).slice(0,22);
    const recent=(reader.recent||[]).slice(-16).map(pulse=>pulse.symbol&3);
    const candidate=reader.candidates?.[0];
    return {
      symbols:recent,
      bytes:frame,
      parts:active?.parts??0,
      partialByte:active?.byte??0,
      calibrated:!!reader.palette,
      period:Math.round(reader.period||0),
      rejected:reader.rejected||0,
      candidate:candidate?{bytes:(candidate.bytes||[]).slice(0,22),header:!!candidate.headerValid,length:candidate.length||0}:null
    };
  }
  select(x,y){this.region={x,y,radius:.22};this.follow=null;this.tracks=[];this.resetProbes()}
  checkpoint(){
    // Keep the most complete partial; an unrelated one-packet candidate
    // should not replace it merely because it was seen more recently.
    let a=null;
    for(const candidate of this.assemblies.values())
      if(!a||candidate.bytes>a.bytes)a=candidate;
    if(!a)return null;
    return {version:1,tag:a.tag.slice(),total:a.total,data:Array.from(a.data),seen:Array.from(a.seen),stamp:a.progressStamp,repairedBytes:a.repairedBytes||0};
  }
  restore(saved,now=0){
    const byte=value=>Number.isInteger(value)&&value>=0&&value<=255;
    if(!saved||saved.version!==1||!Number.isInteger(saved.total)||saved.total<1||saved.total>LIMIT||!Array.isArray(saved.tag)||saved.tag.length!==4||!saved.tag.every(byte)||!Array.isArray(saved.data)||saved.data.length!==saved.total||!saved.data.every(byte)||!Array.isArray(saved.seen)||saved.seen.length!==saved.total||!saved.seen.every(value=>value===0||value===1))return false;
    const count=saved.seen.reduce((sum,value)=>sum+value,0);
    if(!count||count===saved.total)return false;
    this.assembly={key:saved.tag.join('.'),tag:saved.tag.slice(),total:saved.total,data:Uint8Array.from(saved.data),seen:Uint8Array.from(saved.seen),last:now,progressStamp:Number.isFinite(saved.stamp)?saved.stamp:now,bytes:count,repairedBytes:Number.isInteger(saved.repairedBytes)&&saved.repairedBytes>=0&&saved.repairedBytes<=32?saved.repairedBytes:0};
    this.assemblies.clear();
    this.assemblies.set(saved.tag.join('.')+':'+saved.total,this.assembly);
    return true;
  }
  pruneAssemblies(now){
    for(const [id,a] of this.assemblies){
      if(now-a.last<=SCREEN_ASSEMBLY_TTL)continue;
      if(this.assembly===a)this.assembly=null;
      this.assemblies.delete(id);
    }
    if(!this.assembly)for(const a of this.assemblies.values())
      if(!this.assembly||a.last>this.assembly.last)this.assembly=a;
  }
  feed(track,signal,now){
    const prior=track.reader.failedPackets;
    const packet=track.reader.observe(signal,now);
    this.failures+=track.reader.failedPackets-prior;
    return packet;
  }
  frame(rgba,now){
    this.pruneAssemblies(now);
    const {hues,visited,queue}=this;
    visited.fill(0);
    const ambient=borderAmbient(rgba);
    if(this.region){
      const missing=this.follow?now-this.follow.last:0;
      this.region.radius=.22+Math.min(.43,Math.max(0,missing-400)/3000*.43);
    }
    for(let i=0;i<hues.length;i++){
      const r=Math.max(0,rgba[i*4]-ambient[0]),g=Math.max(0,rgba[i*4+1]-ambient[1]),b=Math.max(0,rgba[i*4+2]-ambient[2]);
      if(this.region&&Math.hypot((i%WIDTH+.5)/WIDTH-this.region.x,(Math.floor(i/WIDTH)+.5)/HEIGHT-this.region.y)>this.region.radius){hues[i]=-1;continue}
      const maximum=Math.max(r,g,b),minimum=Math.min(r,g,b);
      if(maximum-minimum<13){hues[i]=-1;continue}
      hues[i]=basicScreenColor([r-minimum,g-minimum,b-minimum])*2+(maximum>=96?1:0);
    }
    const blobs=[];
    for(let seed=0;seed<hues.length;seed++){
      if(visited[seed]||hues[seed]<0)continue;
      let head=0,tail=1,area=0,sx=0,sy=0,sr=0,sg=0,sb=0,minX=WIDTH,minY=HEIGHT,maxX=0,maxY=0,changed=0;
      queue[0]=seed;visited[seed]=1;
      const hue=hues[seed];
      while(head<tail){
        const pixel=queue[head++],x=pixel%WIDTH,y=Math.floor(pixel/WIDTH);
        if(this.previousHues[pixel]!==hue)changed++;
        minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        area++;sx+=x;sy+=y;sr+=rgba[pixel*4];sg+=rgba[pixel*4+1];sb+=rgba[pixel*4+2];
        if(x>0&&!visited[pixel-1]&&hues[pixel-1]===hue){visited[pixel-1]=1;queue[tail++]=pixel-1}
        if(x<WIDTH-1&&!visited[pixel+1]&&hues[pixel+1]===hue){visited[pixel+1]=1;queue[tail++]=pixel+1}
        if(y>0&&!visited[pixel-WIDTH]&&hues[pixel-WIDTH]===hue){visited[pixel-WIDTH]=1;queue[tail++]=pixel-WIDTH}
        if(y<HEIGHT-1&&!visited[pixel+WIDTH]&&hues[pixel+WIDTH]===hue){visited[pixel+WIDTH]=1;queue[tail++]=pixel+WIDTH}
      }
      if(area>=3){
        const x=(sx/area+.5)/WIDTH,y=(sy/area+.5)/HEIGHT;
        if(!this.region||Math.hypot(x-this.region.x,y-this.region.y)<this.region.radius)blobs.push({x,y,area,hue,rgb:[sr/area,sg/area,sb/area],peak:Math.max(sr,sg,sb)/area,changed:changed/area,box:{x:minX/WIDTH,y:minY/HEIGHT,w:(maxX-minX+1)/WIDTH,h:(maxY-minY+1)/HEIGHT}});
      }
    }
    this.previousHues.set(hues);
    blobs.sort((a,b)=>b.area-a.area);
    this.debug={blobs:blobs.slice(0,24).map(b=>({...b.box,changed:b.changed})),region:this.region?{...this.region}:null,target:null};
    const prepareBlob=blob=>{
      if(!blob.signal){
        blob.signal=subtractAmbient(blob.rgb,ringAmbient(rgba,blob.box));
        blob.peak=Math.max(...blob.signal);
      }
    };
    const used=new Set(),tracks=this.tracks.filter(t=>now-t.seen<2200).sort((a,b)=>trackPriority(b)-trackPriority(a));
    let best=null;
    for(const track of tracks){
      let match=null,distance=Infinity;
      const elapsed=Math.min(250,now-track.seen)/1000;
      const size=Math.sqrt(track.area/(WIDTH*HEIGHT));
      const gate=Math.min(.22,.035+size*.6+Math.min(.1,Math.hypot(track.vx||0,track.vy||0)*elapsed*.5)+(now-track.seen>400?.06:0));
      for(const blob of blobs){
        if(used.has(blob))continue;
        const d=Math.hypot(blob.x-track.x-(track.vx||0)*elapsed,blob.y-track.y-(track.vy||0)*elapsed);
        const ratio=blob.area/track.area;
        const stableNeighbor=blob.changed<.05&&d>Math.max(.025,size*.25);
        if(!(d<gate&&ratio>.12&&ratio<8&&!stableNeighbor))continue;
        const score=d+Math.abs(Math.log(ratio))*.025;
        if(!(score<distance))continue;
        prepareBlob(blob);
        if(blob.peak>=8){distance=score;match=blob}
      }
      // Only bridge when a locked reader has no ordinary match and just one plausible jump.
      if(!match&&track.reader.frame&&now-track.seen<=390){
        let jump=null;
        let ambiguous=false;
        for(const blob of blobs){
          if(used.has(blob)||blob.changed<.5)continue;
          const d=Math.hypot(blob.x-track.x-(track.vx||0)*elapsed,blob.y-track.y-(track.vy||0)*elapsed);
          const ratio=blob.area/track.area;
          if(d<gate||d>=Math.min(.22,gate+.045)||ratio<.33||ratio>2.5)continue;
          prepareBlob(blob);
          if(blob.peak<Math.max(12,Math.min(35,track.peak*.22)))continue;
          if(jump){ambiguous=true;break}
          jump=blob;
        }
        if(!ambiguous)match=jump;
      }
      let packet;
      if(match){
        used.add(match);
        const seconds=Math.max(.03,(now-track.seen)/1000);
        track.vx=(track.vx||0)*.7+(match.x-track.x)/seconds*.3;
        track.vy=(track.vy||0)*.7+(match.y-track.y)/seconds*.3;
        track.peak=track.peak*.8+match.peak*.2;
        track.x=match.x;track.y=match.y;track.area=match.area;track.box=match.box;track.rgb=match.rgb;track.seen=now;
        const signal=match.signal;
        track.on=Math.max(...signal)-Math.min(...signal)>=10;
        packet=this.feed(track,track.on?signal:null,now);
      }else{
        const elapsed=Math.min(250,now-track.seen)/1000;
        const x=Math.max(0,Math.min(1,track.x+(track.vx||0)*elapsed)),y=Math.max(0,Math.min(1,track.y+(track.vy||0)*elapsed));
        const rgb=imagePixel(rgba,x*WIDTH-.5,y*HEIGHT-.5);
        const box={...track.box,x:x-track.box.w/2,y:y-track.box.h/2};
        const signal=subtractAmbient(rgb,ringAmbient(rgba,box));
        track.rgb=rgb;
        track.on=Math.max(...signal)>=Math.max(8,Math.min(24,track.peak*.12))&&Math.max(...signal)-Math.min(...signal)>=10;
        packet=this.feed(track,track.on?signal:null,now);
      }
      if(packet){
        const result=this.collect(packet,now);
        if(result.message!==undefined)return {...result,x:track.x,y:track.y};
        track.received=result.bytes;
      }
      const score=trackPriority(track);
      if(!best||score>best.score)best={track,score};
    }
    for(const blob of blobs){
      if(used.has(blob))continue;
      if(tracks.length>=12){
        let replacement=-1,weakest=Infinity;
        for(let index=0;index<tracks.length;index++){
          const t=tracks[index];
          if(t.reader?.frame||t.reader?.calibrated)continue;
          if((blob.changed>.25||blob.area>t.area*1.2)&&t.area<weakest){weakest=t.area;replacement=index}
        }
        if(replacement<0)continue;
        tracks.splice(replacement,1);
      }
      // A fresh track is still uncalibrated after one observation. Delay
      // sampling and allocating its reader until it survives this frame.
      const track=blob;track.seen=now;track.reader=null;track.on=true;
      tracks.push(track);
      if(!best||!tracks.includes(best.track))best={track,score:Math.min(track.area,999)};
    }
    for(const track of tracks){
      if(track.reader)continue;
      prepareBlob(track);
      track.reader=new CalibratedScreenReader();
      track.reader.observe(track.signal,now);
    }
    this.tracks=tracks;this.debug.failures=this.failures;
    let probe=null, clockProbe=null;
    for(const candidate of this.probes){
      const packet=candidate.sample(rgba,now);
      if(packet){
        const result=this.collect(packet,now);
        if(result.message!==undefined)return {...result,x:candidate.x,y:candidate.y};
      }
      if(candidate.reader.timingLocked(now))clockProbe=candidate;
      if(candidate.reader.frame && (!probe || candidate.reader.frame.length>probe.reader.frame.length))probe=candidate;
    }
    const assembly=this.assembly,bytes=assembly?.bytes||0;
    if(probe && (!best?.track.reader.frame || probe.reader.frame.length>best.track.reader.frame.length)){
      this.debug.target={x:probe.x-.015,y:probe.y-.015,w:.03,h:.03,xCenter:probe.x,yCenter:probe.y,locked:true,seen:true};
      return {screen:true,x:probe.x,y:probe.y,locked:true,activity:true,bytes,total:assembly?.total,packetBytes:probe.reader.frame.length,packetTotal:probe.reader.packetTotal,calibrated:probe.reader.calibrated,live:this.liveView(probe.reader)};
    }
    if(!best?.track.reader.frame){
      const aligned=[...this.probes,...tracks].find(t=>t.reader.validatedBody && t.reader.timingLocked(now));
      if(aligned){
        this.debug.target={x:aligned.x-.015,y:aligned.y-.015,w:.03,h:.03,xCenter:aligned.x,yCenter:aligned.y,locked:true,seen:true};
        return {screen:true,x:aligned.x,y:aligned.y,locked:true,activity:true,bytes,total:assembly?.total,packetBytes:aligned.reader.validatedBody.bytes.length,packetTotal:22};
      }
    }
    const clock=clockProbe || tracks.find(t=>t.reader.timingLocked(now));
    if(clock && !best?.track.reader.frame){
      this.debug.target={x:clock.x-.015,y:clock.y-.015,w:.03,h:.03,xCenter:clock.x,yCenter:clock.y,locked:false,seen:true};
      return {screen:true,x:clock.x,y:clock.y,activity:true,period:clock.reader.period,bytes,total:assembly?.total};
    }
    if(!best)return {screen:true,bytes,total:assembly?.total};
    const t=best.track;
    this.debug.target={...t.box,xCenter:t.x,yCenter:t.y,locked:!!t.reader.frame,seen:now-t.seen<500,rgb:t.rgb,reacquiring:now-t.seen>500};
    if(this.region&&t.reader.frame&&now-t.seen<100){
      this.region={x:t.x,y:t.y,radius:.22};this.follow={x:t.x,y:t.y,last:now};
    }
    return {screen:true,x:t.x,y:t.y,locked:!!t.reader.frame,reacquiring:now-t.seen>500,activity:!!t.reader.frame||(t.reader.sync.length>1&&t.reader.lastPulse!==null&&now-t.reader.lastPulse<800),sync:t.reader.sync.length,contrast:t.area,bytes,total:assembly?.total,packetBytes:t.reader.frame?.length||0,packetTotal:t.reader.packetTotal,failures:this.failures,calibrated:t.reader.calibrated,rejected:t.reader.rejected,live:this.liveView(t.reader)};
  }
  collect(packet,now){
    this.pruneAssemblies(now);
    if(packet.total===0)return {message:'',receipt:packet.tag};
    const key=packet.tag.join('.'),id=key+':'+packet.total;
    const multi=packet.data.length!==packet.total;
    let a=this.assemblies.get(id);
    if(!a){
      a={key,total:packet.total,data:new Uint8Array(packet.total),seen:new Uint8Array(packet.total),bytes:0,last:now,progressStamp:now,tag:packet.tag.slice(),repairedBytes:0};
      // A self-contained message needs no retained slot and cannot evict
      // an unrelated partial. A fourth partial replaces the weakest one.
      if(multi){
        if(this.assemblies.size>=SCREEN_ASSEMBLY_LIMIT){
          let weakest=null;
          for(const entry of this.assemblies){
            const candidate=entry[1],prior=weakest?.[1];
            if(!prior||candidate.bytes<prior.bytes||candidate.bytes===prior.bytes&&candidate.last<prior.last)weakest=entry;
          }
          this.assemblies.delete(weakest[0]);
          if(this.assembly===weakest[1])this.assembly=null;
        }
        this.assemblies.set(id,a);
      }
    }
    // Individually valid packets with the same tag can still disagree.
    // Reject the entire conflicting packet before writing any new bytes.
    for(let i=0;i<packet.data.length;i++){
      const index=packet.offset+i;
      if(a.seen[index]&&a.data[index]!==packet.data[i])return {bytes:a.bytes};
    }
    const prior=a.bytes;
    for(let i=0;i<packet.data.length;i++){
      const index=packet.offset+i;
      if(!a.seen[index]){a.data[index]=packet.data[i];a.seen[index]=1;a.bytes++}
    }
    if(a.bytes>prior){
      a.last=now;a.progressStamp=now;
      a.repairedBytes+=packet.erasureBytes||0;
      if(multi)this.assembly=a;
    }
    if(a.bytes!==a.total)return {bytes:a.bytes};
    this.assemblies.delete(id);
    if(this.assembly===a)this.assembly=null;
    this.pruneAssemblies(now);
    try{return {message:new TextDecoder('utf-8',{fatal:true}).decode(a.data),receipt:a.tag,repairedBytes:a.repairedBytes}}catch{return {bytes:0}}
  }
}// The decoder worker imports this file and has no window object.
if(typeof window!=='undefined'){window.screenTiming=screenTiming; window.TURBO_ON=TURBO_ON; window.TURBO_OFF=TURBO_OFF;}