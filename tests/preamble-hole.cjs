const assert=require('node:assert/strict'),fs=require('node:fs');
const dir=process.env.LUMA_SOURCE_DIR||'dist';
const source=['codec','tracker','fec','screen','calibration','glow','dual'].map(f=>fs.readFileSync(dir+'/'+f+'.js','utf8')).join('\n');
const {GlowSample,DualLane,transmitScreenPackets,dualPackets,SCREEN_COLORS,SCREEN_STRONG_SYNC,DUAL_PERIOD}=new Function(source+
 '\nreturn {GlowSample,DualLane,transmitScreenPackets,dualPackets,SCREEN_COLORS,SCREEN_STRONG_SYNC,DUAL_PERIOD}')();
const tag=[62,19,24,72],text='abc',data=Array.from(new TextEncoder().encode(text)),step=1000/30;
const palette=SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
const dark=[18,18,18],neutral=[115,115],signed=[[30,220],[220,30]];
const modes={
 glow:{period:220,on:120,slots:4,sync:SCREEN_STRONG_SYNC.length,symbols:transmitScreenPackets(Uint8Array.from(data),tag)[0],
   lane:()=>new GlowSample(.5,.5,.05),locked:lane=>!!lane.recovery?.active,
   frame:(lane,symbol,now)=>{const rgb=symbol<0?dark:palette[symbol];return lane.observe(rgb,Math.max(...rgb),now)}},
 dual:{period:DUAL_PERIOD,on:132,slots:8,sync:2*SCREEN_STRONG_SYNC.length,symbols:dualPackets(Uint8Array.from(data),tag)[0],
   lane:()=>new DualLane(0,1,0,0),locked:lane=>!!lane.timed.frame,
   frame:(lane,symbol,now)=>lane.sample(symbol<0?neutral:signed[symbol],now)}
};
function trial(mode,{holes=[],payloadLoss=false,foreign=false,zero=false,stopAtSync=false,mirror=false}={}){
 const {period,on,slots,sync,symbols,frame,locked}=mode,lane=mode.lane();
 const missing=new Set([...holes,...(payloadLoss?[sync+3*slots+1,sync+8*slots+1]:[])]);
 const start=12*step,packets=[];
 const send=(symbol,t)=>{
   const p=frame(lane,mirror&&symbol>=0?symbol^1:symbol,t);
   if(p)packets.push({tag:p.tag,data:p.data,total:p.total,offset:p.offset,erasureBytes:p.erasureBytes||0});
 };
 for(let t=0;t<start;t+=step)send(-1,t);
 let acquired=false;
 symbols.slice(0,stopAtSync?sync:symbols.length).forEach((reference,i)=>{
   let pulse=missing.has(i)?-1:zero&&i<sync?0:foreign&&i<sync?(i%slots?0:1):reference;
   for(let dt=0;dt<period;dt+=step)send(dt<on?pulse:-1,start+i*period+dt);
   if(i===sync-1)acquired=locked(lane);
 });
 return {acquired,packets};
}
for(const [name,mode] of Object.entries(modes)){
 const cases={clean:trial(mode),payloadLoss:trial(mode,{payloadLoss:true}),
   one:trial(mode,{holes:[4],payloadLoss:true}),
   shifted:trial(mode,{holes:[Math.floor(mode.sync*.65)],payloadLoss:true,mirror:name==='dual'}),
   two:trial(mode,{holes:[2,5],stopAtSync:true}),zero:trial(mode,{holes:[4],zero:true,stopAtSync:true}),
   foreign:trial(mode,{holes:[4],foreign:true,stopAtSync:true})};
 console.log(JSON.stringify({name,...cases}));
 if(process.env.LUMA_OBSERVE)continue;
 for(const pass of ['payloadLoss','one','shifted']){
   const result=cases[pass];
   assert(result.acquired,name+': '+pass+' missed the timed preamble');
   assert(result.packets.length>0,name+': '+pass+' missed payload');
   for(const p of result.packets){
     assert.deepEqual({tag:p.tag,data:p.data,total:p.total,offset:p.offset},{tag,data,total:data.length,offset:0},name+': '+pass);
     assert.equal(p.erasureBytes,2,name+': '+pass+' payload repair count');
   }
 }
 for(const reject of ['two','zero','foreign']){
   assert.equal(cases[reject].acquired,false,name+': '+reject+' wrongly acquired the timed preamble');
   assert.deepEqual(cases[reject].packets,[],name+': '+reject);
 }
}
