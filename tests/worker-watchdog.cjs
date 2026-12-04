'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const app=fs.readFileSync('dist/app.js','utf8'),feedback=fs.readFileSync('dist/feedback.js','utf8');
const chunk=app.slice(app.indexOf('function scan(id,ackOnly){'),app.indexOf('async function holdScreen'));
assert(chunk.startsWith('function scan')&&chunk.includes('requestVideoFrameCallback'));
const capture=fs.readFileSync('dist/capture.js','utf8').split('class AnalysisView')[0];
const create=new Function('mode','ackOnly',feedback+capture+`
const WIDTH=1,HEIGHT=1,posts=[],restoreCalls=[],takeTimes=[];
let wall=0,media=0,serial=1,readyTimer=null,statsTimer=null,phase,status,frame,videoFrame,worker,native,decoderWorker,receiveReading,receiveRegion,receiveScope,captureStalled=false,ackWarningUntil=0;
const attemptLog=new AttemptLog(0);let terminations=0;let stream=null,maskVisible=false,progress='',lang='en';
const nodes=new Map(),$=id=>{
 if(!nodes.has(id))nodes.set(id,{style:{},setAttribute(){}});
 return nodes.get(id);
};
const graphics={drawImage(){},getImageData(){return {data:new Uint8ClampedArray(4)}}};
const video={readyState:2,currentTime:0,requestVideoFrameCallback(cb){native=cb;return 1}};
const document={hidden:false,querySelector:()=>video,createElement:()=>({getContext:()=>graphics})};
const requestAnimationFrame=()=>1,performance={now:()=>wall},setTimeout=()=>1,clearTimeout=()=>0,setInterval=()=>1;
const render=()=>{},paintStage=()=>{},localizeVision=()=>{},remember=()=>{};
class Worker{
 constructor(){if(mode==='local')throw Error('worker disabled');worker=this;}
 postMessage(v){posts.push(v)}
 terminate(){terminations++}
}
class AnalysisView{draw(){}}
class FocusedOpticalReader{reset(){} frame(){return {}}}
class GlowTracker{frame(){return {}}}
class DualTracker extends GlowTracker{}
class WeakLightFinder extends GlowTracker{}
class OpticalTracker{
 constructor(){this.screen={hues:[0],restore:(saved,t)=>restoreCalls.push([saved.stamp,t]),checkpoint(){}};}
 select(){} debugView(){return {}}
}
const readOpticalFrame=()=>({});
const resumeMemory=new ReceiveMemory();
resumeMemory.save({tag:[1,2,3,4],total:2,data:[65,0],seen:[1,0],stamp:412},wall);
const raw=resumeMemory.get.bind(resumeMemory);
resumeMemory.get=t=>{takeTimes.push(t);return raw(t)};
`+chunk+`
scan(serial,ackOnly);
if(worker)worker.onmessage({data:{type:'ready'}});
return {posts,restoreCalls,takeTimes,
 frameAt:i=>{wall=i*33;video.currentTime=wall/1000;native(wall,{presentedFrames:i,presentationTime:wall,mediaTime:video.currentTime})},
 hide:flag=>document.hidden=flag, select:()=>$('viewer').onkeydown({key:'Enter',preventDefault(){}}),cancel:()=>serial++,
 result:(generation=0)=>worker.onmessage({data:{type:'frame',generation,result:{},debug:{},mask:[],processingMs:5}}),
 error:()=>worker.onerror({preventDefault(){}}),
 counts:()=>[terminations,attemptLog.analyzed,attemptLog.workerTimeouts||0],
 report:()=>{attemptLog.finish(wall,'stopped');return attemptLog.report('worker-2')}
};
`);

const make=(ack=false)=>create('worker',ack);
const send=(s,a,b)=>{for(let i=a;i<=b;i++)s.frameAt(i)};
const healthy=make();
for(let i=1;i<=120;i++){healthy.frameAt(i);healthy.result()}
assert.deepEqual(healthy.counts(),[0,120,0]);
assert.doesNotMatch(healthy.report(),/Worker timeouts/);
const justBefore=make();send(justBefore,1,76);justBefore.result();justBefore.frameAt(77);
assert.deepEqual(justBefore.counts(),[0,1,0],'a late but timely reply keeps the worker');
const wedged=make();send(wedged,1,76);
assert.deepEqual(wedged.counts(),[0,0,0]);wedged.frameAt(77);
assert.deepEqual(wedged.counts(),[1,1,1]);wedged.result();wedged.error();wedged.frameAt(78);
assert.deepEqual(wedged.counts(),[1,2,1]);
assert.deepEqual(wedged.takeTimes,[33,2541]);assert.deepEqual(wedged.restoreCalls,[[412,2541]]);
assert.match(wedged.report(),/Worker timeouts prompting local fallback=1/);
const paused=make();send(paused,1,60);send(paused,500,512);
assert.deepEqual(paused.counts(),[0,0,0]);paused.frameAt(513);assert.deepEqual(paused.counts(),[1,1,1]);
const hidden=make();send(hidden,1,60);hidden.hide(true);send(hidden,61,180);
assert.deepEqual(hidden.counts(),[0,0,0]);hidden.hide(false);send(hidden,181,193);
assert.deepEqual(hidden.counts(),[0,0,0]);hidden.frameAt(194);assert.deepEqual(hidden.counts(),[1,1,1]);
const selection=make();send(selection,1,72);selection.select();send(selection,73,80);selection.result(0);
assert.equal(selection.posts.filter(x=>x.type==='frame').at(-1).generation,1);
assert.deepEqual(selection.counts(),[0,0,0]);
const stuckSelection=make();send(stuckSelection,1,72);stuckSelection.select();send(stuckSelection,73,85);
assert.deepEqual(stuckSelection.counts(),[0,0,0]);stuckSelection.frameAt(86);assert.deepEqual(stuckSelection.counts(),[1,1,1]);
const expired=make();send(expired,1,60);send(expired,5500,5513);
assert.deepEqual(expired.counts(),[1,1,1]);assert.deepEqual(expired.restoreCalls,[]);
const ack=make(true);send(ack,1,77);assert.deepEqual(ack.counts(),[1,0,0]);assert.deepEqual(ack.takeTimes,[]);
const stopped=make();stopped.frameAt(1);stopped.cancel();send(stopped,100,120);stopped.result();stopped.error();
assert.deepEqual(stopped.counts(),[0,0,0]);assert.deepEqual(stopped.takeTimes,[33]);
console.log('PASS: watchdog, late events, foreground continuity, selection reset and resume expiry');
