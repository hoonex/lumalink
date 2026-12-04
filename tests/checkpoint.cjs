const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=['codec','tracker','fec','screen','calibration','feedback'].map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n');
const api=vm.runInNewContext(source+'\n({screenPackets,ScreenReader,ScreenTracker,ReceiveMemory,AttemptLog})',{TextEncoder,TextDecoder});
const text='동기화 확인',bytes=new TextEncoder().encode(text),chunks=api.screenPackets(bytes,[3,5,7,11]);
assert.equal(chunks.length,2);
function packet(symbols){const r=new api.ScreenReader();let t=0,result;for(const s of symbols){r.sample(-1,t);const p=r.sample(s,t+=120);if(p)result=p;t+=100}return result}
const original=new api.ScreenTracker();const partial=original.collect(packet(chunks[0]),27000);assert.equal(partial.bytes,8);
const saved=JSON.parse(JSON.stringify(original.checkpoint()));assert(saved);assert.equal(saved.total,bytes.length);
const resumed=new api.ScreenTracker();assert(resumed.restore(saved,0));
assert.equal(resumed.collect(packet(chunks[1]),22000).message,text);assert.equal(resumed.checkpoint(),null);
assert.equal(saved.seen.reduce((a,b)=>a+b),8,'restoring must copy the saved state');
for(const invalid of [null,{...saved,total:65},{...saved,tag:[1,2,3]},{...saved,data:[999]},{...saved,seen:Array(saved.total).fill(1)},{...saved,seen:Array(saved.total).fill(0)},{...saved,version:2}])assert.equal(new api.ScreenTracker().restore(invalid),false);
const other=packet(api.screenPackets(new TextEncoder().encode('새 메시지'),[2,4,6,8])[0]);
const isolated=new api.ScreenTracker();isolated.restore(saved);isolated.collect(other,200);assert.equal(isolated.assembly.key,'2.4.6.8');
console.log('Verified fragments restore on a fresh decoder, finish from remaining packet, and isolate message tags PASS');
const memory=new api.ReceiveMemory(1000);assert(memory.save(saved,0));assert(!memory.save(saved,500));assert(memory.get(999));assert.equal(memory.get(1000),null);assert(!memory.save(saved,1001),'old repeated snapshot must not revive expired state');
const fresh={...saved,data:saved.data.slice(),stamp:28000};assert(memory.save(fresh,1100));fresh.data[0]^=255;assert.notEqual(memory.get(1200).data[0],fresh.data[0]);memory.clear();assert.equal(memory.get(1200),null);
console.log('Pause memory expires, avoids stale refreshes, copies data, and clears on a fresh receive PASS');

const active=new api.ScreenTracker();
assert(active.restore(saved));
const receipt=packet(api.screenPackets(new Uint8Array(),[6,6,6,6])[0]);
assert.equal(active.collect(receipt,200).message,'');
assert.equal(active.checkpoint().seen.reduce((sum,part)=>sum+part,0),8);
assert.equal(active.collect(packet(chunks[1]),300).message,text);
console.log('A stray optical receipt cannot erase a verified partial message PASS');

// Media clocks can be rebased on a new stream; saving the same verified
// coverage during resume must not extend the wall-clock pause timeout.
const retainedMemory=new api.ReceiveMemory(180000);
assert(retainedMemory.save(saved,1000));
const restart=new api.ScreenTracker();
assert(restart.restore(retainedMemory.get(26000),130000));
const same=restart.checkpoint();
assert.equal(same.stamp,saved.stamp,'a media-epoch change is not new verification');
assert(!retainedMemory.save(same,26000));
assert.equal(retainedMemory.get(181000),null);
assert.equal(restart.collect(packet(chunks[1]),197600).message,text);
console.log('Resume preserves progress identity across media epochs and does not renew stale pause memory PASS');

// The diagnostics report takes real validated partial checkpoints, including restored coverage, without payload or tag.
const failed=new api.AttemptLog(0);
failed.mark('packet',100);
failed.observePartial(original.checkpoint());
failed.finish(200,'stopped');
assert.match(failed.report('test'),new RegExp('8/'+bytes.length+' B'));
assert.doesNotMatch(failed.report('test'),new RegExp(text+'|3[.]5[.]7[.]11'));
const continued=new api.AttemptLog(0);
continued.observePartial(same);
continued.finish(10,'stopped');
assert.match(continued.report('test'),/includes resumed/);
assert.match(continued.report('test'),new RegExp('8/'+bytes.length+' B'));
console.log('Copied diagnostics retain validated partial counts without message, tag or claims of fresh receive PASS');
