const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {CaptureMeter,CaptureClock,videoBounds,videoPoint}=vm.runInNewContext(fs.readFileSync('dist/capture.js','utf8')+'\n({CaptureMeter,CaptureClock,videoBounds,videoPoint})');
const meter=new CaptureMeter();
for(let frame=0;frame<=60;frame++){
  const now=frame*1000/60;
  meter.noteNative(now,{presentedFrames:frame*2,presentationTime:now});
  meter.observe(now);
  if(frame%2===0)meter.complete(now,4);
}
const stats=meter.values(1000);
assert(Math.abs(stats.inputFps-60)<.01);
assert(Math.abs(stats.presentationFps-120)<.01);
assert(Math.abs(stats.analysisFps-30)<.01);
assert.equal(stats.skipped,60);
assert.equal(meter.values(4000).inputFps,0);
const rect={left:100,top:50,width:300,height:400};
const bounds=videoBounds(300,400,640,480);
assert(Math.abs(bounds.y-87.5)<.01);
assert.equal(videoPoint(250,100,rect,640,480),null);
const center=videoPoint(250,250,rect,640,480);
assert.equal(center.x,.5);assert.equal(center.y,.5);
console.log('Capture FPS, analyzed FPS, callback gaps, stale input, letterbox coordinates PASS');

const clock=new CaptureClock(0),video={requestVideoFrameCallback(){},currentTime:0,
 getVideoPlaybackQuality(){return {totalVideoFrames:Math.floor(this.currentTime*30)+1,droppedVideoFrames:0}}};
let accepted=0;
for(let tick=0;tick<=120;tick++){
 const wall=tick*1000/60;video.currentTime=wall/1000;
 if(tick%60===0&&clock.sample(video,{mediaTime:video.currentTime,presentedFrames:tick/2+1},wall))accepted++;
 if(clock.sample(video,null,wall))accepted++;
}
assert(clock.polling);assert(accepted>=50&&accepted<=61,'delayed native callbacks must not limit analysis to 1fps or duplicate images');
const still=clock.sample(video,null,2010);assert.equal(still,null);
const noQuality=new CaptureClock(0),unsupported={requestVideoFrameCallback(){},currentTime:1};
assert.equal(noQuality.sample(unsupported,null,1000),null);
assert(noQuality.sample(unsupported,{mediaTime:1,presentedFrames:1},1000));
const dropped=new CaptureClock(0),dropVideo={currentTime:1,getVideoPlaybackQuality(){return {totalVideoFrames:this.total,droppedVideoFrames:this.dropped}},total:10,dropped:0};
assert(dropped.sample(dropVideo,null,1000));dropVideo.total=11;dropVideo.dropped=1;
assert.equal(dropped.sample(dropVideo,null,1100),null);
console.log('Late video callbacks recover through unique-frame polling; duplicate and dropped frames stay excluded PASS');

const {LatestFrame}=vm.runInNewContext(fs.readFileSync('dist/capture.js','utf8')+'\n({LatestFrame})');
const distinct=new CaptureClock(),camera={currentTime:12,
 getVideoPlaybackQuality(){return {totalVideoFrames:this.total,droppedVideoFrames:0}},total:20};
assert.equal(distinct.sample(camera,{mediaTime:2,presentedFrames:20},100).media,2000);
camera.total++;
assert.equal(distinct.sample(camera,{mediaTime:2.033,presentedFrames:21},138).media,2033);
camera.total++;
assert.equal(distinct.sample(camera,{mediaTime:2.033,presentedFrames:22},165).media,2060);
assert.equal(distinct.sample(camera,{mediaTime:2.099,presentedFrames:23},199).media,2099);
assert.equal(distinct.sample(camera,{mediaTime:2.099,presentedFrames:23},201),null);
const q=new LatestFrame();
assert.equal(q.offer({wall:0,i:0}).i,0);
assert.equal(q.offer({wall:33,i:1}),null);
assert.equal(q.complete(38).i,1,'a modest overload must not discard every other frame');
assert.equal(q.offer({wall:66,i:2}),null);
assert.equal(q.offer({wall:99,i:3}),null);
assert.equal(q.replaced,1);
assert.equal(q.complete(110).i,3);
assert.equal(q.offer({wall:130,i:4}),null);
assert.equal(q.complete(280),null,'an obsolete frame must not be decoded after a stall');
assert.equal(q.replaced,2);
assert.equal(q.offer({wall:281,i:5}).i,5);
q.offer({wall:300,i:6});q.discard();
assert.equal(q.complete(310),null,'region reset discards queued data');
console.log('Native media timestamps, latest-frame buffering, staleness and region reset PASS');
const stalled=vm.runInNewContext(fs.readFileSync('dist/capture.js','utf8')+'\ncameraFramesStalled');
assert.equal(stalled(3499,1000),false);
assert.equal(stalled(3500,1000),true);
assert.equal(stalled(3501,3490),false);
for(const hz of [24,30,60]){
 const parity=new CaptureClock(),v={getVideoPlaybackQuality(){return {totalVideoFrames:this.id,droppedVideoFrames:0}}};
 const samples=[];
 const replay=(i,raw,id=i+1)=>{v.id=id;return parity.sample(v,{presentedFrames:id,mediaTime:raw},i*1000/hz)};
 for(let i=0;i<42;i++){
   const raw=2+i/hz+(i>=32?.8:0),s=replay(i,raw);
   assert(Math.abs(s.rawMedia-raw*1000)<1e-7);
   assert.equal(s.media,s.rawMedia);samples.push(s.rawMedia);
 }
 const raw=samples.at(-1)/1000;
 assert.equal(replay(41,raw,42),null);
 const repeated=replay(42,raw),regressed=replay(43,raw-.01);
 assert(Math.abs(repeated.rawMedia-samples.at(-1))<1e-7);
 assert(Math.abs(regressed.rawMedia-(samples.at(-1)-10))<1e-7);
 assert(regressed.media>repeated.media&&repeated.media>samples.at(-1));
 const gaps=samples.slice(1).map((t,i)=>t-samples[i]).sort((a,b)=>a-b);
 assert.equal(Math.round(gaps[Math.ceil(gaps.length*.95)-1]),Math.round(1000/hz));
 assert.equal(Math.round(gaps.at(-1)),Math.round(800+1000/hz));
}
console.log('Raw browser timestamps remain distinguishable from the monotonic decoder clock PASS');

const nativeMeter=new CaptureMeter(),meta=(n,t)=>({presentedFrames:n,presentationTime:t});
nativeMeter.noteNative(10,meta(10,9));
nativeMeter.observe(10);
nativeMeter.observe(25); // Polling adds a sample, never a compositor count.
nativeMeter.noteNative(43,meta(11,42));
nativeMeter.noteNative(44,meta(11,42)); // Duplicate callback identity.
nativeMeter.noteNative(112,meta(13,108)); // One submitted frame not seen by these callbacks.
assert.equal(nativeMeter.callbackGaps,1);
assert.equal(nativeMeter.values(112).inputFps,1000/15);
assert.equal(nativeMeter.values(112).presentationFps,3000/99);
nativeMeter.noteNative(2600,meta(75,2599)); // Suspended/gapped observation: no guessed drops.
assert.equal(nativeMeter.callbackGaps,1);
assert.equal(nativeMeter.values(2600).presentationFps,null);
nativeMeter.noteNative(2633,meta(1,2632)); // Counter reset.
nativeMeter.noteNative(2666,meta(2,2665));
assert.equal(nativeMeter.callbackGaps,1);
assert.equal(nativeMeter.values(2666).presentationFps,1000/33);
nativeMeter.noteNative(2699,meta(3,undefined));
assert.equal(nativeMeter.values(2699).presentationFps,null);
assert.equal(nativeMeter.nativeBreaks,3);
assert.equal(nativeMeter.nativeCompared,3);
const stallMeter=new CaptureMeter();
for(const t of [0,1900]){
  stallMeter.observe(t);stallMeter.complete(t,2);stallMeter.noteNative(t,meta(1+t/100,t));
}
assert.equal(stallMeter.values(1900).inputFps,0);
assert.equal(stallMeter.values(1900).analysisFps,0);
assert.equal(stallMeter.values(1900).presentationFps,null);
assert.equal(stallMeter.callbackGaps,18);
const wrapMeter=new CaptureMeter();
wrapMeter.noteNative(100,meta(4294967295,100));wrapMeter.noteNative(130,meta(0,130));wrapMeter.noteNative(160,meta(1,160));
assert.equal(wrapMeter.nativeBreaks,1);assert.equal(wrapMeter.callbackGaps,0);assert.equal(wrapMeter.values(160).presentationFps,1000/30);
console.log('Native compositor counters, polling samples, and censored intervals stay separate PASS');

const {AnalysisView}=vm.runInNewContext(fs.readFileSync('dist/capture.js','utf8')+'\n({AnalysisView})',{
 devicePixelRatio:1,
});
const text=[],ctx=new Proxy({measureText:s=>({width:s.length*7}),fillText:s=>text.push(s)},{get:(o,k)=>o[k]||(()=>{})});
const overlay=Object.create(AnalysisView.prototype);
overlay.canvas={clientWidth:320,clientHeight:360,width:320,height:360,getContext:()=>ctx};
overlay.drawTrace=()=>{};
const syntheticVideo={videoWidth:640,videoHeight:360};
const detailRect={x:.3,y:.3,w:.4,h:.4};
// The analysis-scope chip moved to the DOM (#signal, covered by
// reception-guide.cjs); the canvas keeps only the detected target and its
// label, so the reticle owns the rest of the camera view.
for(const [debug,lang,expected] of [
 [{target:{x:.3,y:.3,w:.4,h:.4,locked:true,seen:true}},'en','Receiving'],
 [{target:{x:.3,y:.3,w:.4,h:.4,locked:false,seen:false}},'ko','광원 후보'],
 [{target:{x:.3,y:.3,w:.4,h:.4,locked:true,seen:true,reacquiring:true}},'en','Reacquiring'],
 [{focus:detailRect,focusPhase:'tracking',region:{x:.6,y:.4,radius:.22}},'en',undefined]
]){
 text.length=0;
 overlay.draw(syntheticVideo,debug,null,false,lang,100);
 assert.equal(text.pop(),expected);
}
console.log('Camera overlay draws only the detected target and its label; the reticle owns the rest PASS');
