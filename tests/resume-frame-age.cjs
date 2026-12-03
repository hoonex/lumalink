'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const app=fs.readFileSync('dist/app.js','utf8'),feedback=fs.readFileSync('dist/feedback.js','utf8');
const chunk=app.slice(app.indexOf('function scan(id,ackOnly){'),app.indexOf('async function holdScreen'));
assert(chunk.startsWith('function scan')&&chunk.includes('requestVideoFrameCallback'));
const create=new Function('mode','ackOnly',feedback+`
const WIDTH=1,HEIGHT=1,posts=[],restoreCalls=[],takeTimes=[];
let wall=0,media=0,serial=1,readyTimer=null,statsTimer=null,phase,status,frame,videoFrame,worker,native,decoderWorker,receiveReading,receiveRegion,receiveScope,captureStalled=false,ackWarningUntil=0;
let attemptLog=null,stream=null,maskVisible=false,progress='',lang='en';
const nodes=new Map(),$=id=>{
 if(!nodes.has(id))nodes.set(id,{style:{},setAttribute(){}});
 return nodes.get(id);
};
const graphics={drawImage(){},getImageData(){return {data:new Uint8ClampedArray(4)}}};
const video={readyState:2,currentTime:0,requestVideoFrameCallback(cb){native=cb;return 1}};
const document={hidden:false,querySelector:()=>video,createElement:()=>({getContext:()=>graphics})};
const requestAnimationFrame=()=>1,performance={now:()=>wall},setTimeout=()=>1,clearTimeout=()=>0,setInterval=()=>1;
const cameraFramesStalled=()=>false,analysisScope=()=>'',render=()=>{},paintStage=()=>{},localizeVision=()=>{},remember=()=>{};
class Worker{
 constructor(){if(mode==='local')throw Error('worker disabled');worker=this;}
 postMessage(v){posts.push(v)}
 terminate(){}
}
class CaptureMeter{observe(){} noteNative(){} complete(){} values(){return {analysisFps:0,inputFps:0}}}
class CaptureClock{sample(){return {media,rawMedia:media}}}
class LatestFrame{discard(){} offer(x){return x}}
class AnalysisView{draw(){}}
class FocusedOpticalReader{frame(){return {}}}
class GlowTracker{frame(){return {}}}
class DualTracker extends GlowTracker{}
class WeakLightFinder extends GlowTracker{}
class OpticalTracker{
 constructor(){this.screen={hues:[0],restore:(saved,t)=>restoreCalls.push([saved.stamp,t]),checkpoint(){}};}
 debugView(){return {}}
}
const readOpticalFrame=()=>({});
const resumeMemory=new ReceiveMemory();
resumeMemory.save({tag:[1,2,3,4],total:2,data:[65,0],seen:[1,0],stamp:412},wall);
const raw=resumeMemory.get.bind(resumeMemory);
resumeMemory.get=t=>{takeTimes.push(t);return raw(t)};
`+chunk+`
scan(serial,ackOnly);
if(worker)worker.onmessage({data:{type:'ready'}});
return {posts,restoreCalls,takeTimes,frameAt:(newWall,newMedia)=>{wall=newWall;media=newMedia;native(newWall,{})},cancel:()=>serial++,failWorker:()=>worker.onerror({preventDefault(){}})};
`);
for(const mode of ['worker','local']){
 const expired=create(mode,false);assert.deepEqual(expired.takeTimes,[],'opening must not cache a checkpoint');
 expired.frameAt(180000,1280000000);
 assert.deepEqual(expired.takeTimes,[180000]);
 assert.equal(expired.posts.filter(x=>x.type==='restore').length,0,'expired must never go to worker');
 assert.deepEqual(expired.restoreCalls,[],'expired must never go to local');
 const valid=create(mode,false);
 valid.frameAt(179999,1280000000);valid.frameAt(180050,1280000051);
 assert.deepEqual(valid.takeTimes,[179999],'one lookup per stream, not a permanent restore gate');
 if(mode==='worker'){
   assert.equal(valid.posts[0].type,'restore');
   assert.equal(valid.posts[0].checkpoint.stamp,412);
   assert.equal(valid.posts[1].type,'frame');
   assert.equal(valid.posts[1].time,1280000000);
   assert.equal(valid.posts[2].type,'frame');
 }else assert.deepEqual(valid.restoreCalls,[[412,1280000000]]);
 const ack=create(mode,true);ack.frameAt(100,1);
 assert.deepEqual(ack.takeTimes,[],'receipt scan never consumes a data checkpoint');
 const old=create(mode,false);old.cancel();old.frameAt(100,1);
 assert.deepEqual(old.takeTimes,[],'stale serial cannot consume the active checkpoint');
}
const fallback=create('worker',false);fallback.failWorker();
assert.deepEqual(fallback.takeTimes,[]);
fallback.frameAt(180056,222345000);
assert.deepEqual(fallback.takeTimes,[180056]);
assert.deepEqual(fallback.restoreCalls,[]);
console.log('PASS: first real frame rechecks wall expiration, including stalled worker/local, fallback, canceled stream, and ACK isolation');
