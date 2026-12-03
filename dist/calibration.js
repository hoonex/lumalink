function basicScreenColor(rgb) {
  const [r,g,b] = rgb;
  const peak = Math.max(r,g,b);
  if (g > r*1.35 && g > b*1.35) return 1;
  if (r > peak*.43 && b > peak*.43 && g < peak*.48) return 3;
  return r > b ? 0 : 2;
}

function colorFeature(rgb) {
  const floor = Math.min(...rgb);
  const channels = rgb.map(value => value - floor);
  const sum = channels.reduce((total, value) => total + value, 0);
  return sum < 18 ? null : channels.map(value => value / sum);
}

function colorDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function medianColor(samples) {
  return [0, 1, 2].map(channel => {
    const values = samples.map(sample => sample[channel]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
}

function learnPalette(history, pattern = SCREEN_SYNC) {
  if (history.length !== pattern.length || [0,1,2,3].some(symbol=>!pattern.includes(symbol))) return null;
  const palette = [0, 1, 2, 3].map(symbol => {
    const observations = history.filter((_, index) => pattern[index] === symbol);
    return [0, 1, 2].map(channel =>
      observations.reduce((sum, sample) => sum + sample[channel], 0) / observations.length
    );
  });
  // A sync sequence must contain four distinguishable, repeatable colors.
  for (let index = 0; index < history.length; index++) {
    if (colorDistance(history[index], palette[pattern[index]]) > 0.13) return null;
  }
  for (let first = 0; first < palette.length; first++) {
    for (let second = first + 1; second < palette.length; second++) {
      if (colorDistance(palette[first], palette[second]) < 0.22) return null;
    }
  }
  return palette;
}

function learnPaletteWithOutlier(history,pattern){
  if(history.length!==pattern.length)return null;
  const candidates=[];
  for(let omit=0;omit<history.length;omit++){
    // Keep at least two real observations of every color after excluding noise.
    if(pattern.filter(symbol=>symbol===pattern[omit]).length<3)continue;
    const palette=learnPalette(history.filter((_,index)=>index!==omit),pattern.filter((_,index)=>index!==omit));
    if(palette)candidates.push(palette);
  }
  return candidates.length===1?candidates[0]:null;
}

class CalibratedScreenReader {
  constructor() {
    this.decoder = new ScreenReader();
    this.fallback = new ScreenReader();
    this.palette = null;
    this.history = [];
    this.samples = [];
    this.last = 0;
    this.rejected = 0;
    this.darkSince = null;
    this.lastBright = null;
    this.lastPulse = null;
    this.failedPackets = 0;
    this.onsets = [];
    this.timed = null;
    this.gapTimed=null;this.gapSync=[];
    this.pulseStart = null;
    this.candidates = [];
    this.recent = [];
    this.period = 0;
  }

  get frame() { return this.decoder.frame || this.fallback.frame; }
  get sync() { return this.history; }
  get calibrated() { return this.palette !== null; }

  timingLocked(now) {
    return this.period>0 && now-this.lastPulse < this.period*2.5;
  }

  observeTiming(symbol) {
    const pulses=this.recent;
    pulses.push({symbol,time:this.pulseStart});
    if(pulses.length>14)pulses.shift();
    const tail=pulses.slice(-5);
    if(tail.length<5)return;
    const gaps=tail.slice(1).map((pulse,i)=>pulse.time-tail[i].time);
    const period=gaps.slice().sort((a,b)=>a-b)[2];
    const regular=period>=135 && period<=575 &&
      gaps.every(gap=>Math.abs(gap-period)<=Math.max(45,period*.25));
    if(!regular){this.period=0;return}
    // Retain an established clock across runs of identical data symbols.
    if(this.period || new Set(tail.map(p=>p.symbol)).size>=3)this.period=period;
  }

  // Without a preamble, require both the unmodified CRC and all parity bytes.
  // Independent candidates cannot take over a synchronized reader.
  scanBody(symbol) {
    const pulses=this.recent, time=this.pulseStart;
    const active=[];
    for(const c of this.candidates){
      const gap=time-c.last;
      if(Math.abs(gap-c.period)>Math.max(52,c.period*.33))continue;
      c.period=.9*c.period+.1*gap;c.last=time;
      c.byte=(c.byte<<2)|symbol;
      if(++c.parts===4){
        c.bytes.push(c.byte);c.parts=0;c.byte=0;
        if(c.bytes[0]===0xd3 && c.bytes.length===8){
          const [total,offset,count]=c.bytes.slice(5);
          if(!total || total>LIMIT || offset%SCREEN_CHUNK ||
            count!==Math.min(SCREEN_CHUNK,total-offset) || !count)continue;
          c.headerValid=true;
        }
        if(c.bytes.length===c.length){
          const body=c.bytes.slice(0,-4);
          const packet=c.bytes[0]===0xd3?readStrongPacket(body):shortPacket(body);
          if(packet && fecEncode(body).every((v,i)=>v===c.bytes[i])){
            this.candidates=[];
            return packet;
          }
          continue;
        }
      }
      active.push(c);
    }
    if(pulses.length>=4){
      const head=pulses.slice(-4);
      const header=head.reduce((v,p)=>(v<<2)|p.symbol,0);
      const period=(time-head[0].time)/3;
      if((header===0xd3 || (header>=0xe1 && header<=0xe8)) &&
        period>=135 && period<=575 && head.slice(1).every((p,i)=>
          Math.abs(p.time-head[i].time-period)<=Math.max(44,period*.25))){
        active.push({bytes:[header],length:header===0xd3?22:11+header-0xe0,
          period,last:time,parts:0,byte:0});
      }
    }
    // At most one new header per pulse, and every candidate expires in 84.
    this.candidates=active;
  }

  get validatedBody() {
    return this.candidates.find(c=>c.headerValid);
  }

  rollingHeader() {
    const pulses=this.recent;
    if(pulses.length<7)return;
    const head=pulses.slice(-4), last=head[3].time;
    const header=head.reduce((v,p)=>(v<<2)|p.symbol,0);
    if(header!==0xd3 && (header<0xe1 || header>0xe8))return;
    const period=(last-head[0].time)/3;
    if(period<135 || period>575 || head.slice(1).some((p,i)=>
      Math.abs(p.time-head[i].time-period)>Math.max(44,period*.25)))return;
    const suffix=pulses.slice(-7,-4);
    const exactSuffix=suffix.every((p,i)=>p.symbol===SCREEN_STRONG_SYNC[7+i] &&
      Math.abs((last-p.time)/period-(6-i))<.4);
    // Align observations to their time slots. A missed preamble color leaves a
    // hole instead of shifting every following color into the wrong slot.
    let matches=0, errors=0, previous=3;
    for(let i=pulses.length-5;i>=0;i--){
      const age=(last-pulses[i].time)/period, slot=Math.round(age);
      if(slot>13 || slot<=previous || Math.abs(age-slot)>.4)break;
      previous=slot;
      if(pulses[i].symbol===SCREEN_STRONG_SYNC[13-slot])matches++;
      else errors++;
    }
    if((matches>=5 && errors<=1) || (exactSuffix && (pulses.length===7 || header===0xd3)))return header;
  }

  get packetTotal() {
    const reader=this.decoder.frame?this.decoder:this.fallback;
    return !reader.frame?0:reader.strong?(reader.frame[0]>=0xe1&&reader.frame[0]<=0xe8?11+reader.frame[0]-0xe0:22):reader.frame.length>=8?reader.frame[7]+10:0;
  }

  // A camera can skip most of the dark phase. A sampled dark frame bracketed
  // by bright frames at valid symbol spacing still marks a real edge.
  isNextPulse(now) {
    const age=now-this.pulseStart;
    if(age<126 || this.lastBright===null || now-this.lastBright<50)return false;
    if(!this.period)return age<=580;
    const slots=Math.round(age/this.period);
    return slots>=1 && slots<=5 && Math.abs(age-slots*this.period)<=Math.max(48,Math.min(68,(now-this.lastBright)*.55),this.period*.3);
  }

  // Do not split an exposure dropout that ends inside the current slot.
  observe(rgb, now) {
    if (this.lastPulse !== null && now - this.lastPulse > 2500) {
      this.decoder.reset();this.fallback.reset();this.history=[];this.samples=[];
      this.period=0;this.recent=[];this.candidates=[];this.palette=null;this.lastPulse=null;this.darkSince=null;this.onsets=[];this.timed=null;this.gapTimed=null;this.gapSync=[];this.lastBright=null;
    }
    const reading=!!this.frame;
    let packet;
    if (rgb) {
      if (this.darkSince !== null && this.samples.length &&
          (now-this.darkSince>=100 || this.isNextPulse(now))) {
        packet = this.sample(null, now);
      }
      this.darkSince = null;
      this.lastBright = now;
      this.sample(rgb, now);
    } else {
      if (this.darkSince === null) this.darkSince = now;
      if (now - this.darkSince >= 40) packet = this.sample(null, now);
    }
    if(reading&&!this.frame&&!packet)this.failedPackets++;
    return packet;
  }

  sample(rgb, now) {
    if (now - this.last > 2500) {
      this.decoder.reset();
      this.fallback.reset();
      this.history = [];
      this.samples = [];
      this.onsets = [];
      this.timed = null;
      this.gapTimed=null;this.gapSync=[];
    }
    this.last = now;
    if (rgb) {
      const feature = colorFeature(rgb);
      if (feature) {
        if (!this.samples.length) this.pulseStart = now;
        // Bound a bright run, including a steady lamp that never blinks.
        this.samples.push(feature);
        if (this.samples.length > 15) this.samples.shift();
      }
      return;
    }
    if (!this.samples.length) return;
    this.lastPulse = now;
    const feature = medianColor(this.samples);
    this.samples = [];
    this.history.push(feature);
    this.onsets.push(this.pulseStart);
    if (this.history.length > SCREEN_SYNC.length) {
      this.history.shift();
      this.onsets.shift();
    }

    const raw = basicScreenColor(feature);
    const gapPacket=this.gapTimed?.sample(raw,this.pulseStart);
    if(gapPacket){
      this.gapTimed=null;this.gapSync=[];this.decoder.reset();this.fallback.reset();
      this.timed=null;this.candidates=[];this.history=[];this.onsets=[];
      return gapPacket;
    }
    if(!this.gapTimed?.active){
      const history=this.gapSync;
      history.push({symbol:raw,start:this.pulseStart});
      if(history.length>=SCREEN_STRONG_SYNC.length)history.shift();
      const partial=matchedPreambleWithHole(history,SCREEN_STRONG_SYNC,140,550);
      if(partial){this.gapTimed=new TimedScreenRecovery(partial.onsets,true);history.length=0}
    }
    this.observeTiming(raw);
    const scanned=this.scanBody(raw);

    const header=this.frame ? undefined : this.rollingHeader();
    if(header!==undefined){
      this.fallback.startFrame(true);
      this.fallback.frame.push(header);
      this.fallback.last=now;
      return;
    }
    this.fallback.sample(-1, now);
    const fallbackPacket = this.fallback.sample(basicScreenColor(feature), now);
    if (!this.decoder.frame) {
      let strong = true;
      let learned = learnPalette(this.history, SCREEN_STRONG_SYNC)||learnPaletteWithOutlier(this.history,SCREEN_STRONG_SYNC);
      if (!learned) { strong = false; learned = learnPalette(this.history); }
      if (learned) {
        this.palette = learned;
        this.timed = strong ? new TimedScreenRecovery(this.onsets) : null;
        this.history = [];
        this.onsets = [];
        this.decoder.startFrame(strong);
        this.decoder.last = now;
      }
      if(fallbackPacket)this.candidates=[];
      return fallbackPacket||scanned;
    }

    const distances = this.palette.map((reference, symbol) => ({
      symbol, distance: colorDistance(feature, reference)
    })).sort((a, b) => a.distance - b.distance);
    const nearest = distances[0], runnerUp = distances[1];
    if (nearest.distance > 0.24 || nearest.distance > runnerUp.distance * 0.65) {
      this.rejected++;
      // Keep symbol alignment. Packet-level parity checks uncertain colors.
    }

    // Slowly follow exposure/color drift while retaining the learned palette.
    if (nearest.distance < 0.08) {
      const reference = this.palette[nearest.symbol];
      this.palette[nearest.symbol] = reference.map((value, index) =>
        value * 0.98 + feature[index] * 0.02
      );
    }
    this.decoder.sample(-1, now);
    const packet = this.decoder.sample(nearest.symbol, now);
    const timedPacket = this.timed?.sample(nearest.symbol, this.pulseStart);
    const complete = packet || fallbackPacket || timedPacket || scanned;
    if (complete) {
      this.candidates=[];
      this.decoder.reset();
      this.fallback.reset();
      this.timed = null;
      this.gapTimed=null;this.gapSync=[];
    }
    if (!this.decoder.frame) {
      this.history = [];
      this.onsets = [];
    }
    return complete;
  }
}
