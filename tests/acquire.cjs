const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n');
const api=vm.runInNewContext(src+'\n({CalibratedScreenReader,screenPackets,transmitScreenPackets,SCREEN_COLORS})',{TextEncoder,TextDecoder});
const colors=api.SCREEN_COLORS.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
function receive(symbols){
 const r=new api.CalibratedScreenReader();let time=0,packet;
 for(const symbol of symbols){
   for(let j=0;j<7;j++){
     const read=r.observe(j<4 && symbol>=0?colors[symbol]:null,time);
     if(read)packet=read;
     time+=32;
   }
 }
 return packet;
}
for(const encoder of [api.screenPackets,api.transmitScreenPackets]){
 const payload=new TextEncoder().encode('수신'),tag=[7,1,9,3];
 const sequence=Array.from(encoder(payload,tag)[0]);
 for(let omitted=0;omitted<=10;omitted++){
   const result=receive([1,3,2,1,3,0,2,0,1,3,3,0,1,1,0,...sequence.slice(omitted)]);
   assert(result,'missing '+omitted);assert.deepEqual(Array.from(result.data),Array.from(payload));
 }
 for(let i=0;i<10;i++){
   const damaged=sequence.slice();damaged[i]=-1;
   assert(receive(damaged),'lost sync pulse '+i);
 }
 const invalid=sequence.slice(10);invalid[28]^=1;
 assert.equal(receive(invalid),undefined);
}
assert.equal(receive(Array.from({length:500},(_,i)=>i%2)),undefined);
console.log('Acquisition with 0–10 leading sync pulses missing, 10 individual missed positions, invalid checksum and lamp rejection PASS');
