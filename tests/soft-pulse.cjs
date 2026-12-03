const assert=require('node:assert/strict'),fs=require('node:fs');
const src=['codec','tracker','fec','screen','calibration','glow','dual'].map(f=>fs.readFileSync((process.env.LUMA_SOURCE_DIR||'dist')+'/'+f+'.js','utf8')).join('\n');
const {GlowSample,DualLane,transmitScreenPackets,dualPackets,SCREEN_COLORS,SCREEN_STRONG_SYNC,DUAL_PERIOD}=new Function(src+
 '\nreturn {GlowSample,DualLane,transmitScreenPackets,dualPackets,SCREEN_COLORS,SCREEN_STRONG_SYNC,DUAL_PERIOD}')();
const tag=[62,19,24,72],data=Array.from(new TextEncoder().encode('abc'));
const step=1000/30;
const palette=SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
const dark=[18,18,18],white=[240,240,240],neutral=[110,110],signed=[[30,220],[220,30]];
const modes={
 glow:{period:220,on:120,slots:4,sync:SCREEN_STRONG_SYNC.length,symbols:transmitScreenPackets(Uint8Array.from(data),tag)[0],
   lane:()=>new GlowSample(.5,.5,.05),
   frame:(lane,symbol,now)=>{const rgb=symbol===-2?white:symbol<0?dark:palette[symbol];return lane.observe(rgb,Math.max(...rgb),now)}},
 dual:{period:DUAL_PERIOD,on:132,slots:8,sync:2*SCREEN_STRONG_SYNC.length,symbols:dualPackets(Uint8Array.from(data),tag)[0],
   lane:()=>new DualLane(0,1,0,0),
   frame:(lane,symbol,now)=>lane.sample(symbol<0?neutral:signed[symbol],now)}
};
function trial(mode,{soft=0,missing=0,wrong=false,offSlot=false,omitSync=false,gray=false}={}){
 const {period,on,slots,sync,symbols,frame}=mode,lane=mode.lane();
 const softSlots=Array.from({length:soft},(_,i)=>sync+(i+1)*slots+1);
 const lostSlots=Array.from({length:missing},(_,i)=>sync+(i+7)*slots+1);
 const start=12*step,packets=[];
 const send=(symbol,t)=>{const packet=frame(lane,symbol,t);if(packet)packets.push(packet)};
 for(let t=0;t<start;t+=step)send(-1,t);
 for(const [i,symbol] of symbols.entries()){
   const t=start+i*period;
   const brief=softSlots.includes(i),shift=brief&&offSlot?.28*period:0;
   const pulse=lostSlots.includes(i)||omitSync&&i<sync?-1:brief&&gray?-2:brief&&wrong?symbol^1:symbol;
   if(shift)send(-1,t);
   for(let dt=0;dt<period-shift;dt+=step)send(dt<(brief?step:on)?pulse:-1,t+shift+dt);
 }
 return packets.map(p=>({tag:p.tag,data:p.data,total:p.total,offset:p.offset}));
}
for(const [name,mode] of Object.entries(modes)){
 const cases={clear:trial(mode),short:trial(mode,{soft:6}),
   combined:trial(mode,{soft:6,missing:2}),
   missing:trial(mode,{missing:3}),wrong:trial(mode,{soft:6,wrong:true}),
   offSlot:trial(mode,{soft:6,offSlot:true}),unlocked:trial(mode,{soft:6,omitSync:true})};
 if(name==='glow')cases.achromatic=trial(mode,{soft:6,gray:true});
 console.log(JSON.stringify({name,...cases}));
 if(process.env.LUMA_OBSERVE)continue;
 const exact=[{tag,data,total:data.length,offset:0}];
 for(const pass of ['clear','short','combined','missing']){
   assert(cases[pass].length>0,name+': '+pass+' did not recover');
   for(const packet of cases[pass])assert.deepEqual(packet,exact[0],name+': '+pass);
 }
 for(const reject of ['wrong','offSlot','unlocked','achromatic'])
   if(reject in cases)assert.deepEqual(cases[reject],[],name+': '+reject);
}
