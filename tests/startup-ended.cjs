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
 querySelector:s=>s==='nav'?nav:s==='video'?video:{content:'quiet-1'},
 addEventListener:(k,f)=>listeners[k]=f};
 const document=doc, window={matchMedia:()=>({matches:true}),addEventListener:(k,f)=>listeners[k]=f};
 const localStorage={lumaLang:fx.lang??'ko',getItem(){return null}};
 const navigator={mediaDevices:{getUserMedia:()=>fx.get.promise},wakeLock:fx.wake?{request:()=>fx.wake.promise}:undefined};
 const Option=function(text,value){this.text=text;this.value=value};
 const LIMIT=64,cancelAnimationFrame=()=>{};
 ${libraries}
 ${app}
 const track={stops:0,handlers:{},readyState:'live',stop(){this.stops++;this.readyState='ended'},end(){if(this.readyState==='ended')return;this.readyState='ended';const f=this.handlers.ended;delete this.handlers.ended;f?.()},getCapabilities(){return fx.focus?{focusMode:['continuous']}:{}},applyConstraints(c){return (c.frameRate?fx.rate:fx.focus)?.promise??Promise.resolve()},getSettings(){return {facingMode:'user'}},addEventListener(k,fn){this.handlers[k]=fn}};
 const media={getTracks:()=>[track],getVideoTracks:()=>[track]};
 const originalTag=Uint8Array.of(4,5,6,7);
 const seed=(p='sent')=>{phase=p;status=20;packet={tag:originalTag};receipt=packet.tag;completedPass=true;render()};
 const state=()=>({phase,status,ackHidden:$('ack').hidden,focus:document.activeElement.id??'body',focusEvents:focusEvents.slice(),trackStops:track.stops,scans:scans.length,streamed:video.srcObject===media,title:$('status').textContent,hint:$('hint').textContent,sameTag:packet?.tag===originalTag,outcome:attemptLog?.last?.outcome??null});
 return {state,seed,track,media,receive:()=>{switchMode(true);return start('receive')},tapAck:()=>{$('ack').focus();return $('ack').onclick()},go:()=>$('go').onclick(),beginListen:()=>{phase='ackListen';render()},hide:()=>{document.hidden=true;listeners.visibilitychange()},phase:p=>{phase=p;render()}};
`);
const check=[];
(async()=>{
 for(const k of ['receive','ack']) for(const ended of ['already','rate','play','wake','wake-reject','focus','scanning']){
  const get=deferred(), gate=deferred();
  const wakePending=ended==='wake'||ended==='wake-reject';
  const t=create({get, ...(ended==='already'||ended==='scanning' ? {} : {[wakePending?'wake':ended]:gate})});
  if(ended==='already')t.track.end();
  if(k==='ack')t.seed();
  const p=k==='ack'?t.tapAck():t.receive(); get.resolve(t.media);
  let releases=0;
  if(ended==='scanning')await p;else await flush();
  if(ended!=='already')t.track.end();
  const beforeRelease=t.state();
  if(ended==='wake-reject')gate.reject(new Error('wake request rejected after disconnect'));
  else if(ended!=='already' && ended!=='scanning')gate.resolve(ended==='wake'?{release:async()=>{releases++}}:undefined);
  await p;await flush();
  const s=t.state();
  const good=s.scans===(ended==='scanning'||wakePending?1:0)&&s.scans===beforeRelease.scans&&s.title==='카메라 연결이 끊겼어요.'&&!s.streamed&&s.trackStops===1
    &&(!wakePending||releases===(ended==='wake'?1:0))&&(ended==='already'||beforeRelease.phase===(k==='receive'?'paused':'sent'))
    &&(k==='receive'?s.phase==='paused'&&s.outcome==='camera disconnected':s.phase==='sent'&&s.sameTag&&s.focus==='ack'&&!s.ackHidden);
  check.push({k,ended,good,scans:s.scans,phase:s.phase,outcome:s.outcome,streamed:s.streamed,releases,trackStops:s.trackStops,title:s.title});
 }
 console.table(check);
 assert.equal(check.filter(x=>x.good).length,14);
})().catch(e=>{console.error(e);process.exitCode=1});
