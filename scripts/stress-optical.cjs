'use strict';
// Deterministic simulation, 160x120 native decoder grid. Optical model is
// explanatory, not calibrated to a physical device or a distance.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const srcdir=process.argv[2]||path.join(__dirname,'..','dist');
const modules=['codec','tracker','fec','screen','calibration','glow','dual'];
if(fs.existsSync(path.join(srcdir,'weak.js')))modules.push('weak');
const src=modules.map(f=>fs.readFileSync(path.join(srcdir,f+'.js'),'utf8')).join('\n');
const api=new Function(src+`\nreturn {WIDTH,HEIGHT,ScreenTracker,DualTracker,transmitScreenPackets,dualPackets,screenTiming,DUAL_ON,DUAL_PERIOD,SCREEN_COLORS,GlowTracker,Weak:typeof WeakLightFinder==="undefined"?null:WeakLightFinder}`)();
const {WIDTH:W,HEIGHT:H}=api;
const seeds=(process.env.LUMA_SEEDS||'7,29,61').split(',').map(Number);
const options={
  control:{},timing:{timing:true},washout:{wash:true},movement:{move:true},
  mid:{timing:true,wash:true,move:true,moderate:true},
  combined:{timing:true,wash:true,move:true},
  small:{timing:true,wash:true,move:true,moderate:true,small:true},
  'heavy-clip':{complete:true},
  clipped:{complete:true,discard:true,negative:true},
  'false-cadence':{timing:true,wash:true,moderate:true,wrongClock:true,negative:true},
  reflection:{timing:true,wash:true,move:true,moderate:true,reflection:true},
  'no-source':{timing:true,wash:true,move:true,moderate:true,empty:true,negative:true},
  'one-lobe':{one:true,negative:true,only:'dual'},
  'in-phase':{merged:true,negative:true,only:'dual'}
};
const message='안녕', msg=new TextEncoder().encode(message);
const palette=api.SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
function run(mode,opt,seed){
  const full=process.env.LUMA_FULL==='1';
  let rng=seed;
  function rand(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296}
  const partTag=[37,41,seed,53], dual=mode==='dual',
    code=(dual?api.dualPackets:api.transmitScreenPackets)(msg,partTag)[0],
    [on,period]=dual?[api.DUAL_ON,api.DUAL_PERIOD]:(()=>{const [a,b]=api.screenTiming('normal');return [a,a+b]})(),
    screen=new api.ScreenTracker(),zones=dual?new api.DualTracker():null,
    wide=full&&!dual?new api.GlowTracker():null,pilot=full&&!dual&&api.Weak?new api.Weak():null;
  const w=opt.small?dual?16:8:dual?32:17, h=opt.small?dual?11:6:dual?21:12,
    tx0=530+rand()*70, stop=tx0+code.length*period+850,
    rgba=new Uint8ClampedArray(W*H*4), bg=new Uint8ClampedArray(rgba.length);
  for(let p=0;p<W*H;p++) bg[p*4+3]=255;
  let prev=-1,maxGap=0,frames=0,stage=0,exact=false,wrong=0,at=null,clipped=0,activeFrames=0;
  const cols=[1.03,.91,1.06];
  for(let t=0,i=0;t<=stop;i++,t+=1000/(opt.timing?(opt.moderate?26:24):30)+(rand()-.5)*(opt.timing?15:3)){
    // Simulated ISP/JS delivery loss. Timestamps of surviving frames are never filled in.
    const shift=seed%5*17+(opt.moderate?115:0);
    if(opt.timing&&((t+shift>tx0+period*4+31&&t+shift<tx0+period*4+(opt.moderate?100:218))||
      (t+shift>tx0+period*28+37&&t+shift<tx0+period*28+(opt.moderate?122:280))||
      (i+seed)%143===0))continue;
    maxGap=prev<0?0:Math.max(maxGap,t-prev);prev=t; frames++;
    // Recalculate sensor-like ambient at per-frame cadence, with plausible moving
    // broad shadow and PWM-like flicker. AWB shifts slowly, not per-pulse.
    const strength=opt.moderate?.48:1;
    const gain=opt.wash?1.00+strength*(.28*Math.sin(t/2800)+.32*(1+Math.tanh((t-4050)/320))/2):opt.complete?2.5:.83;
    const floor=(opt.complete?110:29)+(opt.wash?strength*(32+17*Math.sin(t/2500)+6*Math.sin(t*2*Math.PI*.1)):4*Math.sin(t/3100));
    const fl=rand()*3-1.5;
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const a=(y*W+x)*4, rx=99+4*Math.sin(t/760), ry=48+3*Math.cos(t/730),
        spec=opt.reflection&&Math.hypot(rx-x,ry-y)<4.5&&(t+seed*11)%233<154?85:0, seat=fl+((i*13+x*11+y*19)%11-5)*.34+.034*x+.045*y;
      for(let c=0;c<3;c++)bg[a+c]=floor+seat+[0,2,5][c]+spec*[1,.69,.99][c]+(x>113&&y<48?7:0);
    }
    rgba.set(bg);
    // At this small grid, rendered target has soft edges and rolling shutter.
    const drift=opt.move?(opt.moderate?3.0:8.0):0,
      ax=66.8+seed%5+drift*(Math.sin(t/820)+.36*Math.sin(t/242+seed)),
      ay=56.4+drift*(.66*Math.sin(t/650+seed)+.26*Math.cos(t/160)),
      angle=.12+drift*.018*Math.cos(t/630+seed), cs=Math.cos(angle), sn=Math.sin(angle),
      exposure=opt.wash?(opt.moderate?20:29):11;
    let sat=0,total=0;
    function led(tp,side) {
      const slot=Math.floor((tp-tx0)/period),phase=tp-tx0-slot*period;
      const symbol=slot>=0&&slot<code.length&&phase<on?(opt.wrongClock?(slot%4<2?1:0):code[slot]):null;
      if(opt.discard) return symbol===null&&!dual?[8,8,8]:[255,255,255];
      if(dual){if(symbol===null)return [121,121,123];const g=(symbol===(opt.merged?0:side))?241:14;return [g,g,g]}
      return symbol===null?[8,8,8]:palette[symbol];
    }
    if(!opt.empty)for(let y=Math.max(0,Math.floor(ay-w));y<=Math.min(H-1,ay+w);y++){
      // Finite exposure sampling; rolling readout changes pulse phase by row.
      const rowTime=t+7*(y/(H-1)-.5);
      const row=Array.from({length:2},(_,side)=>[0,1,2,3,4].map(k=>led(rowTime+(k-2)*exposure/4,side)));
      for(let x=Math.max(0,Math.floor(ax-w));x<=Math.min(W-1,ax+w);x++){
        const u=cs*(x+.5-ax)+sn*(y+.5-ay),v=-sn*(x+.5-ax)+cs*(y+.5-ay);
        const cover=Math.max(0,Math.min(1,(w/2-Math.abs(u)+.65)/1.3,(h/2-Math.abs(v)+.65)/1.3));
        if(!cover||dual&&opt.one&&u>=0)continue;
        const a=(y*W+x)*4, mix=dual?Math.max(0,Math.min(1,.5+u/1.2)):0;
        // Common veiling glare lifts darker color components more severely.
        const glare=opt.wash?strength*(.16+.14*Math.sin(t/1310+seed)**2)*(1-.4*Math.abs(u)/w):0;
        let white=true;
        for(let c=0;c<3;c++){
          const L=side=>row[side].reduce((s,p)=>s+p[c],0)/5;
          const value=L(0)*(1-mix)+L(1)*mix;
          const v=(value*(1-glare)+glare*210)*gain*cols[c];
          rgba[a+c]+=cover*v;
          if(rgba[a+c]<250)white=false;
        }
        if(cover>.7){total++;if(white)sat++}
      }
    }
    if(total>0&&sat/total>.15)clipped++;
    if(total>0&&t>=tx0&&t<tx0+code.length*period)activeFrames++;
    let out;
    if(dual){
      const q=zones.frame(rgba,t);
      stage=Math.max(stage,q.reading?.locked?3:q.reading?.period?2:zones.lanes.length?1:0);
      if(q.packet)out=screen.collect(q.packet,t);
    }else{
      const g=wide?.frame(rgba,t);
      const q=pilot&&(!g?.reading?.locked||pilot.lanes.length)?pilot.frame(rgba,t):null;
      for(const packet of [g?.packet,q?.packet]){
        if(!packet)continue;
        out=screen.collect(packet,t);
        if(out.message!==undefined)break;
      }
      if(out?.message===undefined)out=screen.frame(rgba,t);
      stage=Math.max(stage,out.locked||g?.reading?.locked||q?.hint?.locked?3:out.period||g?.reading?.period?2:out.activity||out.candidate||q?.hint?1:0);
    }
    if(out?.message!==undefined){
      if(out.message===message&&out.receipt?.join()===partTag.join()&&!opt.negative){
        stage=4;exact=true;at=Math.round(t-tx0);break;
      }
      wrong++;
    }
  }
  return {seed,footprint:[w,h],frames,maxGap:+maxGap.toFixed(1),clipFrames:clipped,activeFrames,stage,exact,wrong,at};
}
for(const mode of ['4-color','dual'])for(const [name,opt] of Object.entries(options)){
  if(opt.only&&opt.only!==mode||process.env.LUMA_MODE&&process.env.LUMA_MODE!==mode||
     process.env.LUMA_CASE&&!new RegExp(process.env.LUMA_CASE).test(name))continue;
  const runs=seeds.map(seed=>run(mode,opt,seed));
  console.log(JSON.stringify({mode,name,runs}));
  assert.equal(runs.reduce((s,r)=>s+r.wrong,0),0,mode+' '+name+' false accepts');
  if(name==='control')assert(runs.every(r=>r.exact),mode+' control must decode');
}
