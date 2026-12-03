const assert=require('node:assert/strict'),fs=require('node:fs');
const FrameHealth=new Function(fs.readFileSync('dist/capture.js','utf8')+'\nreturn FrameHealth')();
const empty={frames:0,native:0,poll:0,mediaGapP50:null,mediaGapP95:null,mediaGapMax:null,processingP95:null,queueP95:null};
const clean=new FrameHealth();
assert.deepEqual(clean.summary(),empty);
[0,33.3,66.7,100].forEach((t,i)=>clean.observe(t,i===2?'poll':'native'));
clean.complete(7.4);
assert.deepEqual(clean.summary(),{frames:4,native:3,poll:1,mediaGapP50:33,mediaGapP95:33,mediaGapMax:33,processingP95:7,queueP95:0});
const jitter=new FrameHealth();let t=0;jitter.observe(t);
for(let i=0;i<20;i++){
 const gap=i===19?70:i===18?56:31;
 jitter.observe(t+=gap);jitter.complete(i===19?52:i===18?28:11,i===19?44:i===18?16:1);
 jitter.beforeDecode(i===19?100:i===18?40:5);
}
assert.deepEqual(jitter.summary(),{frames:21,native:21,poll:0,mediaGapP50:31,mediaGapP95:56,mediaGapMax:70,processingP95:28,queueP95:16});
assert.equal(jitter.preparationP95(),40);
const invalid=new FrameHealth();
for(const t of [NaN,Infinity,10,10,9,40])invalid.observe(t);
invalid.complete(NaN,Infinity);invalid.complete(-4,-9);
assert.deepEqual(invalid.summary(),{...empty,frames:2,native:2,mediaGapP50:30,mediaGapP95:30,mediaGapMax:30});
assert.equal(invalid.invalidClock,4);
invalid.observe(5000);invalid.observe(5031);
assert.equal(invalid.longGaps,1);
assert.deepEqual(invalid.summary(),{...empty,frames:4,native:4,mediaGapP50:30,mediaGapP95:31,mediaGapMax:31});
const window=new FrameHealth(3);t=0;window.observe(t);
for(const n of [9,8,1,2]){window.observe(t+=n);window.complete(n,n*2);}
assert.equal(window.summary().mediaGapMax,8);
window.observe(t+3);window.complete(3,6);
assert.deepEqual(window.summary(),{frames:6,native:6,poll:0,mediaGapP50:2,mediaGapP95:3,mediaGapMax:3,processingP95:3,queueP95:6});
const log=new Function(fs.readFileSync('dist/feedback.js','utf8')+'\nreturn AttemptLog')();
const attempt=new log(0);attempt.frameHealth=jitter;attempt.finish(600,'stopped');
assert.match(attempt.report('trace-1'),/Media gaps \(recent\): p50=31ms · p95=56ms · max=70ms/);
assert.match(attempt.report('trace-1'),/preparation=40ms · decoder=28ms · queue=16ms/);
assert.doesNotMatch(attempt.report('trace-1'),/payload|points|rgba/i);
console.log('Frame health: cadence, bounded windows, staged timing and report output PASS');
