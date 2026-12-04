'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dist=process.env.LUMA_ACK_DIST||path.join(__dirname,'../dist');
const src=(name)=>fs.readFileSync(path.join(dist,name+'.js'),'utf8');
const body=src('app');
const scanStart=body.indexOf('function scan(id,ackOnly)');
const scanEnd=body.indexOf('async function holdScreen',scanStart);
assert(scanStart>=0&&scanEnd>scanStart);
const app=body.slice(0,scanStart)+'function scan(id,ackOnly){ scans.push({id,ackOnly}); }\n'+body.slice(scanEnd);
const libraries=['camera','feedback','capture'].map(src).join('\n');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const flush=()=>new Promise(setImmediate);
const create=new Function('fx',`
 // Browser focus-on-hide is modeled here; validate real keyboard/mobile separately.
 const nodes=new Map(), listeners={}, scans=[], focusEvents=[], nav={setAttribute(){}}, video={play:()=>fx.play?.promise??Promise.resolve()}, body={dataset:{}};
 const doc={activeElement:body,hidden:false,body,documentElement:{},getElementById:id=>{if(!nodes.has(id)){
 let hide=false;
 const n={id,disabled:false,options:id==='cameraFacing'?[{},{}]:[],value:id==='source'?'screen':id==='cameraRate'?'auto':'',style:{},dataset:{},classList:{remove(){},toggle(){}},setAttribute(){},add(o){this.options.push(o)},focus(options){if(!this.hidden){doc.activeElement=this;focusEvents.push([id,options?.preventScroll??null])}},
 get selectedOptions(){return [this.options.find(o=>o.value===this.value)??{}]},get hidden(){return hide},set hidden(v){hide=v;if(v&&doc.activeElement===this)doc.activeElement=body;}};
 nodes.set(id,n);}return nodes.get(id)},
 querySelector:s=>s==='nav'?nav:s==='video'?video:{content:'quiet-1',dataset:{}},
 querySelectorAll:()=>[],
 addEventListener:(k,f)=>listeners[k]=f};
 const document=doc, window={matchMedia:()=>({matches:true}),addEventListener:(k,f)=>listeners[k]=f};
 const localStorage={lumaLang:fx.lang??'ko',getItem(){return null}};
 const navigator={mediaDevices:{getUserMedia:()=>fx.get.promise},wakeLock:fx.wake?{request:()=>fx.wake.promise}:undefined};
 const Option=function(text,value){this.text=text;this.value=value};
 const LIMIT=64,cancelAnimationFrame=()=>{};
 let ms=0,timerId=0;const timers=new Map();
 const setTimeout=(fn,delay)=>{timers.set(++timerId,{fn,at:ms+delay});return timerId};
 const clearTimeout=id=>timers.delete(id);
 const advance=elapsed=>{ms+=elapsed;for(const [id,t] of [...timers])if(timers.has(id)&&t.at<=ms){timers.delete(id);t.fn()}};

 ${libraries}
 ${app}
 const track={stops:0,focusCalls:0,rateCalls:0,handlers:{},readyState:'live',stop(){this.stops++;this.readyState='ended'},getCapabilities(){return fx.unsupported?{}:{focusMode:['continuous']}},applyConstraints(c){if(c.frameRate){this.rateCalls++;return Promise.resolve()}this.focusCalls++;if(fx.syncThrow)throw Error('sync');return fx.focus.promise},getSettings(){return {facingMode:'user'}},addEventListener(k,fn){this.handlers[k]=fn}};
 const media={getTracks:()=>[track],getVideoTracks:()=>[track]};
 const originalTag=Uint8Array.of(4,5,6,7);
 const seed=(p='sent')=>{phase=p;status=20;packet={tag:originalTag};receipt=packet.tag;completedPass=true;render()};
 const state=()=>({phase,status,ackHidden:$('ack').hidden,focus:document.activeElement.id??'body',focusEvents:focusEvents.slice(),trackStops:track.stops,scans:scans.length,streamed:video.srcObject===media,title:$('status').textContent,hint:$('hint').textContent,sameTag:packet?.tag===originalTag,focusCalls:track.focusCalls,rateCalls:track.rateCalls,timers:timers.size});
 return {state,seed,track,media,advance,startReceive:()=>{switchMode(true);return start('receive')},tapAck:()=>{$('ack').focus();return $('ack').onclick()},go:()=>$('go').onclick(),beginListen:()=>{phase='ackListen';render()},hide:()=>{document.hidden=true;listeners.visibilitychange()},phase:p=>{phase=p;render()}};
`);
const results=[],unhandled=[];
process.on('unhandledRejection',error=>unhandled.push(error.message));
const qs=['resolveBeforeDeadline','rejectBeforeDeadline','pendingAtDeadline','stopBeforeDeadlineRejectLate','stopBeforeDeadlineResolveLate','syncThrow','unsupported'];
(async()=>{
 for(const mode of ['receive','ack']) for(const behavior of qs){
  const get=deferred(),focus=deferred(),t=create({get,focus,syncThrow:behavior==='syncThrow',unsupported:behavior==='unsupported'});
  if(mode==='ack')t.seed();
  let done=false;const run=(mode==='ack'?t.tapAck():t.startReceive()).then(()=>{done=true});get.resolve(t.media);await flush();
  const initial=t.state();const checks=[initial.rateCalls===1,initial.focusCalls===(behavior==='unsupported'?0:1)];
  const isArming=()=>{const s=t.state();return done&&s.phase==='arming'&&s.scans===1&&s.streamed&&s.timers===0};
  const isStopped=(scanCount)=>{const s=t.state();return done&&!s.streamed&&s.scans===scanCount&&s.trackStops===1&&s.timers===0&&(mode==='ack'?s.phase==='sent'&&s.sameTag&&s.focus==='ack':s.phase==='paused')};
  if(behavior==='syncThrow'||behavior==='unsupported'){checks.push(isArming());t.go();checks.push(isStopped(1))}
  else{
   checks.push(!done&&initial.phase==='opening'&&initial.scans===0);
   t.advance(749);await flush();
   checks.push(!done&&t.state().scans===0);
   if(behavior.startsWith('stop')) {
    t.go();await flush();checks.push(isStopped(0));
    t.advance(2000);
    if(behavior.endsWith('RejectLate'))focus.reject(Error('late'));else focus.resolve();
    await run;await flush();checks.push(isStopped(0));
   }else{
    if(behavior==='pendingAtDeadline'){
      t.advance(1);await flush();checks.push(isArming());
      // Permit the baseline fixture to finish too; no outcome changes before evaluating above.
      t.go();focus.reject(Error('deadline, late'));await run;await flush();checks.push(isStopped(1));
    }else{
      if(behavior==='rejectBeforeDeadline')focus.reject(Error('early'));else focus.resolve();
      await run;checks.push(isArming());t.go();checks.push(isStopped(1));
    }
   }
  }
  results.push({mode,behavior,good:checks.every(Boolean),checks:checks.join(',')});
 }
 console.table(results);assert.deepEqual(unhandled,[]);assert.equal(results.filter(x=>x.good).length,14);
})().catch(e=>{console.error(e);process.exitCode=1});
