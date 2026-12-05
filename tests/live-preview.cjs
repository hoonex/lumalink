const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const app=fs.readFileSync('dist/app.js','utf8');
const start=app.indexOf('function liveDecode(');
const end=app.indexOf('let livePaintedAt=0;');
assert(start>=0&&end>start,'live preview helpers present');
const helpers=app.slice(start,end);
const engine=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync('dist/'+n+'.js','utf8')).join('\n');
const api=vm.runInNewContext(engine+'\n'+helpers+'\n({previewPartial,ScreenTracker,liveDecode})',{TextDecoder,TextEncoder});

// 1. A growing multi-chunk assembly: seen bytes are shown, unseen are placeholders.
const head=Array.from(new TextEncoder().encode('빛으로'));
const cp={data:[...head,...Array(16-head.length).fill(0)],seen:[...Array(head.length).fill(1),...Array(16-head.length).fill(0)],total:16};
let part=api.previewPartial(cp,null);
assert.equal(part.text,'빛으로'+'·'.repeat(16-head.length));
assert.equal(part.filled,head.length);
assert.equal(part.total,16);

// 2. A single short packet straight off the wire (0xe0 + length header).
const short=[0xe3,1,2,3,4,...new TextEncoder().encode('ABC'),0,0];
part=api.previewPartial(null,short);
assert.equal(part.text,'ABC');

// 3. A strong 0xd3 body: data lives after the eight-byte header.
const body=[0xd3,9,9,9,9,12,0,12,...new TextEncoder().encode('안녕하세')];
part=api.previewPartial(null,body);
assert.equal(part.text,'안녕하세');

// 4. The monochrome pulse format starts with its length byte (tagged).
const mono=[0x80|5,7,7,7,7,...new TextEncoder().encode('SOS')];
part=api.previewPartial(null,mono);
assert.equal(part.text,'SOS');

// 5. Nothing verified yet is not an error.
assert.equal(api.previewPartial(null,[]),null);

// 5b. Camera noise is masked: only printable characters survive, invalid or
// control bytes collapse to one middle dot, valid UTF-8 is untouched.
assert.equal(api.liveDecode([0xff,0x41,0x00,0x42]),'\u00b7A\u00b7B');
assert.equal(api.liveDecode([0xff,0xfe,0xfd]),'\u00b7');
assert.equal(api.liveDecode(Array.from(new TextEncoder().encode('빛A'))),'빛A');
const noisy=[0xe4,1,2,3,4,0xff,65,66,67];
part=api.previewPartial(null,noisy);
assert.equal(part.text,'\u00b7ABC');
assert.equal(part.total,4);

// 6. The tracker exposes the reader's live symbols and growing bytes.
const tracker=new api.ScreenTracker();
const reader={
  decoder:{frame:[0xe3,1,2,3,4,65,66],parts:2,byte:0b11000000},
  fallback:{},
  recent:[{symbol:1},{symbol:2},{symbol:3},{symbol:0}],
  palette:[[1,0,0]],period:130,rejected:4,candidates:[{bytes:[0xd3,1],headerValid:false,length:22}]
};
const live=tracker.liveView(reader);
assert.deepEqual(live.bytes,[0xe3,1,2,3,4,65,66]);
assert.deepEqual(live.symbols,[1,2,3,0]);
assert.equal(live.parts,2);
assert.equal(live.calibrated,true);
assert.equal(live.period,130);
assert.equal(live.rejected,4);
assert.equal(live.candidate.header,false);
assert.equal(tracker.liveView(null),null);
console.log('PASS live preview assembles text per packet format, masks camera noise, and exposes reader symbols/bytes');
