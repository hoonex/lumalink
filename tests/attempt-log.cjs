const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const AttemptLog=vm.runInNewContext(fs.readFileSync('dist/feedback.js','utf8')+'\nAttemptLog');
const session=new AttemptLog(100);
assert.equal(session.report('edge-1'),'');
session.mark('camera',450);
session.mark('cadence',900);
session.mark('packet',1300,1);
session.mark('signal',1400);
session.mark('packet',2300,2);
session.mark('안녕',2400);
session.detailFrames=7;session.focusStates.add('wide');session.focusStates.add('tracking');
session.frames=22;session.analyzed=16;session.skipped=6;
session.finish(2500,'stopped');session.finish(9100,'verified');
assert.equal(session.report('edge-1'),['Luma Link edge-1','Outcome: stopped · furthest: packet · 2400 ms','Stages (ms): camera=350, signal=1300, cadence=800, packet=1200','Frames: sampled=22, decoded=16, last configured FPS=unknown','Worker-buffer discards=0','Focus: wide → tracking · detail frames=7','Partial assembly (validated, includes resumed): none observed','Invalid packet attempts: 2'].join('\n'));
const verified=new AttemptLog(100);verified.mark('verified',500);verified.finish(500,'verified');
assert.match(verified.report('edge-1'),/Outcome: verified · furthest: verified · 400 ms/);
verified.captureMeter={nativeBreaks:0,nativeCompared:0};
assert.match(verified.report('edge-1'),/unobserved=n\/a, usable intervals=0/);
verified.captureMeter={nativeBreaks:2,nativeCompared:12};verified.callbackGaps=7;verified.workerDrops=5;
assert.match(verified.report('edge-1'),/Worker-buffer discards=5\nCompositor gap accounting: unobserved=7, usable intervals=12, censored segments=2/);
assert.doesNotMatch(verified.report('edge-1'),/Skipped|sensor FPS|안녕/);
// Incomplete raw decoder bytes, malformed checkpoints, and ACK/full checkpoints cannot imply a verified partial.
const make=(count,total)=>({version:1,total,seen:Array.from({length:total},(_,i)=>i<count?1:0),data:'PRIVATE_PAYLOAD',tag:'PRIVATE_TAG'});
const cases=[['camera',null],['signal',null],['cadence',null],['packet',{bytes:8,total:15}],['packet',make(8,15)]];
for(const [stage,checkpoint] of cases){
 const log=new AttemptLog(0);
 log.mark(stage,100);
 log.observePartial(checkpoint);
 log.finish(120,'stopped');
 assert.match(log.report('test'),checkpoint?.seen?/includes resumed\): 8\/15 B/:/includes resumed\): none observed/);
 assert.doesNotMatch(log.report('test'),/PRIVATE_/);
}
const partial=new AttemptLog(0);
partial.observePartial(make(8,15));
partial.observePartial(make(8,64)); // Tie does not swap denominator.
partial.observePartial(make(3,20)); // A different assembly cannot mix counts.
partial.observePartial(make(16,16)); // Already complete.
partial.observePartial({version:1,total:5,seen:[1,1,1,1,'1']});
partial.observePartial(make(20,65));
partial.finish(20,'stopped');
partial.observePartial(make(11,12)); // Late results cannot rewrite a stopped report.
assert.match(partial.report('test'),/8\/15 B/);
assert.deepEqual(JSON.parse(JSON.stringify(partial.partial)),{verified:8,total:15});
assert.doesNotMatch(JSON.stringify(partial),/PRIVATE_/);
assert.match(new AttemptLog(0).report('test'),/^$/);
console.log('Attempt diagnostics: first timestamps, furthest stage, session-local data, stop/success PASS');
const live=new AttemptLog(10);
live.mark('camera',30);
live.frames=7;live.analyzed=6;
live.observePartial(make(8,15));
const taken=live.report('test',60);
assert.match(taken,/Snapshot: receiving · furthest: camera · 50 ms/);
assert.match(taken,/sampled=7, decoded=6/);
assert.match(taken,/8\/15 B/);
assert.doesNotMatch(taken,/PRIVATE_|Outcome: /);
assert.equal(live.last,null);
live.mark('packet',90);
live.frames=10;live.analyzed=8;
assert.match(live.report('test',120),/Snapshot: receiving · furthest: packet · 110 ms/);
assert.match(live.report('test',120),/sampled=10, decoded=8/);
live.finish(130,'stopped');
assert.match(live.report('test',200),/Outcome: stopped · furthest: packet · 120 ms/);
assert.equal(new AttemptLog(10).report('test',NaN),'');
console.log('Live snapshot is nonmutating, preserves privacy, and does not replace final outcome PASS');
