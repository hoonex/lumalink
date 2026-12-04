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
 ${libraries}
 ${app}
 const track={stops:0,handlers:{},stop(){this.stops++},getCapabilities(){return {}},getSettings(){return {facingMode:'user'}},addEventListener(k,fn){this.handlers[k]=fn}};
 const media={getTracks:()=>[track],getVideoTracks:()=>[track]};
 const originalTag=Uint8Array.of(4,5,6,7);
 const seed=(p='sent')=>{phase=p;status=20;packet={tag:originalTag};receipt=packet.tag;completedPass=true;render()};
 const state=()=>({phase,status,ackHidden:$('ack').hidden,focus:document.activeElement.id??'body',focusEvents:focusEvents.slice(),trackStops:track.stops,scans:scans.length,streamed:video.srcObject===media,title:$('status').textContent,hint:$('hint').textContent,sameTag:packet?.tag===originalTag});
 return {state,seed,track,media,tapAck:()=>{$('ack').focus();return $('ack').onclick()},go:()=>$('go').onclick(),beginListen:()=>{phase='ackListen';render()},hide:()=>{document.hidden=true;listeners.visibilitychange()},phase:p=>{phase=p;render()}};
`);
const make=(fx={})=>{const get=deferred(),t=create({get,...fx});t.seed();return {t,get}};
const assertReady=(t,title='확인 신호 대기')=>{
 const s=t.state();assert.equal(s.phase,'sent');assert.equal(s.ackHidden,false);assert.equal(s.sameTag,true);assert.equal(s.title,title);assert.equal(s.streamed,false);return s;
};
(async()=>{
 // An explicit keyboard start moves focus to Stop; early dismissal keeps the old tag.
 {
  const {get,t}=make();const run=t.tapAck();
  assert.equal(t.state().phase,'opening');assert.equal(t.state().ackHidden,true);
  assert.deepEqual(t.state().focusEvents.at(-1),['go',true]);
  t.go();assert.deepEqual(assertReady(t).focusEvents.at(-1),['ack',true]);
  get.resolve(t.media);await run;
  const ready=assertReady(t);assert.equal(ready.scans,0);assert.equal(ready.trackStops,1);
 }
 // Already granted camera must stop if the worker is still arming or actively listening.
 for(const stage of ['arming','ackListen']){
  const {get,t}=make();const run=t.tapAck();get.resolve(t.media);await run;
  if(stage==='ackListen')t.beginListen();
  assert.equal(t.state().phase,stage);t.go();const ready=assertReady(t);
  assert.equal(ready.trackStops,1);assert.equal(ready.focus,'ack');
 }
 // A hidden document preserves the receipt option but does not focus it.
 for(const stage of ['opening','arming','ackListen']){
  const {get,t}=make();const run=t.tapAck();
  if(stage!=='opening'){get.resolve(t.media);await run;if(stage==='ackListen')t.beginListen();}
  const focusCount=t.state().focusEvents.length;t.hide();
  if(stage==='opening'){get.resolve(t.media);await run;}
  const ready=assertReady(t);assert.equal(ready.focusEvents.length,focusCount);assert.equal(ready.trackStops,1);
 }
 // Keep the requested camera error visible instead of painting a generic ready heading.
 for(const [locale,name,title] of [['ko','NotAllowedError','카메라 접근을 허용해 주세요.'],['en','NotReadableError','Camera unavailable.']]){
  const {get,t}=make({lang:locale});const run=t.tapAck();get.reject(Object.assign(Error('unavailable'),{name}));await run;
  const ready=assertReady(t,title);assert.equal(ready.focus,'ack');assert.match(ready.hint,/다시 시도|retry/);
 }
 {
  const {get,t}=make();const run=t.tapAck();get.resolve(t.media);await run;t.beginListen();
  t.track.handlers.ended();assert.equal(assertReady(t,'카메라 연결이 끊겼어요.').trackStops,1);
 }
 // A pending optional wake lock does not block arming or restart a stopped session.
 {
  const wake=deferred();const {get,t}=make({wake});const run=t.tapAck();get.resolve(t.media);await flush();
  await run;assert.equal(t.state().scans,1);
  t.go();let releases=0;wake.resolve({release:async()=>{releases++}});await flush();
  const ready=assertReady(t);assert.equal(ready.scans,1);assert.equal(ready.trackStops,1);assert.equal(releases,1);
 }
 // Preserve current non-receipt behavior: just completing TX is not a valid receipt or ACK attempt.
 {
  const {t}=make();t.seed('sending');t.hide();assert.equal(t.state().phase,'idle');
 }
 console.log('PASS: receipt camera focus, opening/arming/listening cancel and background, error copy, preserved tag, stale camera/wake cleanup');
})().catch(e=>{console.error(e);process.exitCode=1});
