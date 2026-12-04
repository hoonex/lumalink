const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n');
const api=vm.runInNewContext(source+'\n({transmitScreenPackets,screenPackets,ScreenReader,CalibratedScreenReader,SCREEN_COLORS,screenDuration,screenTiming})',{TextEncoder,TextDecoder});
const payload=new TextEncoder().encode('안녕'),original=Array.from(api.screenPackets(payload,[1,4,9,16])[0]);
function parse(symbols){const reader=new api.ScreenReader();let t=0,result,first=-1;for(const [index,s] of symbols.entries()){reader.sample(-1,t);const packet=reader.sample(s,t+=100);if(reader.frame&&first<0)first=index;if(packet)result=packet;t+=120}return{result,first}}
for(let index=0;index<10;index++)for(let change=1;change<4;change++){
 const damaged=original.slice();damaged[index]=(damaged[index]+change)%4;
 const parsed=parse(damaged);assert(parsed.result);assert.equal(parsed.first,9);assert.equal(parsed.result.data.join(','),Array.from(payload).join(','));
}
console.log('All 30 single-color preamble substitutions synchronize in the same pass PASS');
// Two damaged preamble colours are inside the documented two-symbol
// tolerance, so a packet may still synchronize; its CRC must still match.
for(let a=0;a<10;a++)for(let b=a+1;b<10;b++){
 const damaged=original.slice();damaged[a]=(damaged[a]+1)%4;damaged[b]=(damaged[b]+1)%4;
 const parsed=parse(damaged).result;
 if(parsed)assert.equal(parsed.data.join(','),Array.from(payload).join(','));
}
console.log('Two-color preamble damage decoded only when the CRC confirms the payload PASS');
const colors=api.SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
for(const fps of [15,24,30,60,120]){
 const reader=new api.CalibratedScreenReader();let now=0,end=0,result;
 function hold(symbol,duration){end+=duration;while(now<end){const packet=reader.observe(symbol<0?null:colors[symbol],now);if(packet)result=packet;now+=1000/fps}}
 hold(-1,500);
 for(const [index,symbol] of original.entries()){hold(index===0?2:symbol,120);hold(-1,100)}
 hold(-1,500);
 assert(result,'new standard at '+fps+'fps');assert.equal(result.data.join(','),Array.from(payload).join(','));
 console.log('Shorter standard pulses + wrong first color at '+fps+'fps PASS');
}
for(let length=1;length<=64;length++)for(const mode of ['normal','fast','steady']){
 const plan=api.screenDuration(length,mode),packets=api.transmitScreenPackets(new Uint8Array(length),[0,0,0,0]);
 assert.equal(plan.symbols,packets.reduce((n,p)=>n+p.length,0));
 const timing=api.screenTiming(mode);assert.equal(plan.milliseconds,plan.symbols*(timing[0]+timing[1])+packets.length*500);
}
const old=98*280+500,current=api.screenDuration(6,'normal').milliseconds;
assert(current<old);assert.deepEqual(Array.from(api.screenTiming('steady')),[240,200]);
console.log('Nominal standard pass: '+old+'ms -> '+current+'ms ('+Math.round(100*(1-current/old))+'% shorter); explicit steady timing retained PASS');
