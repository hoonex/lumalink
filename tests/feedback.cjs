const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=['codec','tracker','fec','screen','calibration','feedback'].map(name=>fs.readFileSync('dist/'+name+'.js','utf8')).join('\n');
const api=vm.runInNewContext(source+'\n({CalibratedScreenReader,ScreenTracker,ReceptionFeedback,receptionText,screenPackets,SCREEN_COLORS})',{TextEncoder,TextDecoder});
const reader=new api.CalibratedScreenReader(),collector=new api.ScreenTracker(),feedback=new api.ReceptionFeedback();
const text='보정 테스트',chunks=api.screenPackets(new TextEncoder().encode(text),[1,4,9,16]);
assert.equal(chunks.length,2);
const colors=api.SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
let now=0,verified=0,result,showedReading=false,showedRetry=false;
function hold(symbol,duration){
 const end=now+duration;
 while(now<end){
  const packet=reader.observe(symbol<0?null:colors[symbol],now);
  if(packet){const f=collector.collect(packet,now);if(f.message!==undefined)result=f.message;else verified=f.bytes}
  const state=feedback.update({locked:!!reader.frame,packetBytes:reader.frame?.length||0,packetTotal:reader.packetTotal,failures:reader.failedPackets,bytes:verified,total:new TextEncoder().encode(text).length},now);
  if(state.state==='reading'){showedReading=true;assert.equal(state.packetTotal,22);assert(state.packetBytes<state.packetTotal)}
  if(state.state==='retry'){showedRetry=true;assert.equal(state.verified,8)}
  now+=1000/30;
 }
}
function send(symbols){for(const symbol of symbols){hold(symbol,140);hold(-1,140)}}
send(chunks[0]);assert.equal(verified,8);assert.equal(result,undefined);
const damaged=Array.from(chunks[1]);
for(const byte of [1,8,12])for(let pair=0;pair<4;pair++)damaged[10+byte*4+pair]^=3;
send(damaged);assert.equal(reader.failedPackets,1);assert.equal(result,undefined);assert.equal(verified,8);
send(chunks[1]);assert.equal(result,text);assert.equal(reader.failedPackets,1);assert(showedReading);assert(showedRetry);
console.log('Real damaged packet triggers retry feedback, preserves verified bytes, and completes on retransmission PASS');
const quiet=new api.ReceptionFeedback();
assert.equal(quiet.update({activity:true},0).state,'aligning');
assert.equal(quiet.update({},100).state,'aligning');
assert.equal(quiet.update({},600).state,'searching');
assert.equal(quiet.update({locked:true,reacquiring:true},700).state,'reacquiring');
assert.equal(quiet.update({locked:true},800).state,'reading');
const en=api.receptionText({state:'reading',packetTotal:22,packetBytes:17,verified:8,total:16},'en');
assert(!en.meta.includes('17 / 22'));assert(en.meta.includes('8 / 16 B'));
console.log('Reception feedback holds brief dark gaps, exposes loss, and reports actual packet progress PASS');

assert.equal(quiet.update({bytes:8,total:16},1500).state,'waiting');
console.log('Verified partial data gets an explicit waiting state during quiet gaps PASS');

const uncertain=quiet.update({locked:true,packetBytes:15,packetTotal:14,bytes:0},1700);
assert.equal(uncertain.state,'checking');
assert.equal(api.receptionText(uncertain,'ko').meta,'');
assert.equal(api.receptionText(uncertain,'ko').title,'메시지 검증 중');
assert.equal(quiet.update({locked:true,packetBytes:21,packetTotal:22,bytes:8,total:16},1800).verified,8);
console.log('Unverified lengths never produce impossible progress or completion PASS');

assert.equal(quiet.update({bytes:4},2600).state,'searching');
for(const frame of [{bytes:9,total:8},{bytes:8,total:2.5},{bytes:8,total:'16'},{bytes:2.5,total:8}]){
 const state=quiet.update({...frame,locked:true},2700);
 assert.equal(state.verified,0);assert.equal(api.receptionText(state,'en').meta,'');
}
assert.equal(api.receptionText(quiet.update({bytes:8,total:15},2800),'ko').meta,'확인됨 8 / 15 B');
