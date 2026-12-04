'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dist=process.env.LUMA_ACK_DIST||path.join(__dirname,'../dist');
const src=(name)=>fs.readFileSync(path.join(dist,name+'.js'),'utf8');
const body=src('app');
const scanStart=body.indexOf('function scan(id,ackOnly)');
const scanEnd=body.indexOf('async function holdScreen',scanStart);
assert(scanStart>=0&&scanEnd>scanStart);
const app=body.slice(0,scanStart)+"function scan(id,ackOnly){ scans.push({id,ackOnly}); phase=ackOnly?'ackListen':'listen'; render(); }\n"+body.slice(scanEnd);
const libraries=['camera','feedback','capture'].map(src).join('\n');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const flush=()=>new Promise(setImmediate);
const create=new Function('fx',`
 // Browser focus-on-hide is modeled here; validate real keyboard/mobile separately.
 const requests=[],tracks=[],nodes=new Map(),listeners={},scans=[], focusEvents=[], nav={setAttribute(){}}, video={play:()=>fx.play?.promise??Promise.resolve()}, body={dataset:{}};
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
 const navigator={mediaDevices:{getUserMedia:async options=>{requests.push({rate:options.video.frameRate.ideal,facing:options.video.facingMode});if(fx.camera)await fx.camera(options,requests.length);return makeMedia()}},wakeLock:fx.wake?{request:()=>fx.wake.promise}:undefined};
 const Option=function(text,value){this.text=text;this.value=value};
 const LIMIT=64,cancelAnimationFrame=()=>{};
 ${libraries}
 ${app}
 const makeMedia=()=>{
   const index=tracks.length;
   const track={stops:0, calls:[], readyState:'live', stop(){this.stops++;this.readyState='ended'},
    getCapabilities(){return fx.focus?{frameRate:{max:120},focusMode:['continuous']}:{frameRate:{max:120}}},
    applyConstraints(c){const call={c,pending:true};this.calls.push(call);
       const g=fx.when?.(index,c,this.calls.length)??Promise.resolve();
       return g.then(x=>{call.pending=false;return x},e=>{call.pending=false;throw e;});},
    getSettings(){return {facingMode:fx.openedFacing??'user',frameRate:60}},addEventListener(){}};
   tracks.push(track);
   return {getTracks:()=>[track],getVideoTracks:()=>[track]};
 };
 const originalTag=Uint8Array.of(4,5,6,7);
 const seed=(p='sent')=>{phase=p;status=20;packet={tag:originalTag};receipt=packet.tag;completedPass=true;render()};
 const state=()=>({phase,serial,scans:scans.length,status,progress, disabled:$('cameraRate').disabled, value:$('cameraRate').value, ack:packet?.tag===originalTag,
   frame:document.activeElement.id??'body', cameraVisible:!$('cameraPick').hidden,lensDisabled:$('cameraFacing').disabled,
   note:$('cameraRateNote').textContent, label:$('cameraRateLabel').textContent, options:$('cameraRate').options.map(o=>[o.value,o.text]),
   noteHidden:$('cameraRateNote').hidden, lensHint:$('cameraFacingNote').textContent,lensHintHidden:$('cameraFacingNote').hidden, resume:resumeMemory.get(performance.now())?.data?.[0]??null});
 return {state,seed,tracks,requests,mode:()=>switchMode(true), lens:(value)=>{$('cameraFacing').value=value;return $('cameraFacing').onchange();},choose:(value,force=false)=>{const n=$('cameraRate');if(n.disabled&&!force)return false;n.value=value;n.onchange?.();return true},
   checkpoint:()=>{resumeMemory.save({tag:[1,2,3,4],total:2,data:[65,0],seen:[1,0],stamp:412},performance.now());progress='1 B'},
   receive:()=>{switchMode(true);return start('receive')}, tapAck:()=>{$('ack').focus();return $('ack').onclick()},go:()=>$('go').onclick()};
`);
const copy={
 ko:{label:'선호 FPS',auto:'자동 FPS',ready:'다음 카메라 시작에 적용돼요.',active:'FPS를 바꾸려면 수신을 멈추세요.'},
 en:{label:'Preferred FPS',auto:'Auto FPS',ready:'Applies the next time the camera starts.',active:'Stop listening to change FPS.'}
};
function look(t,lang,phase,{disabled=false,lensDisabled=false,visible=true}={}){
 const s=t.state(),m=copy[lang];
 assert.equal(s.phase,phase);
 assert.equal(s.disabled,disabled);
 assert.equal(s.lensDisabled,lensDisabled);
 assert.equal(s.cameraVisible,visible);
 assert.equal(s.noteHidden,!visible);
 assert.equal(s.label,m.label);
 assert.equal(s.note,disabled?m.active:m.ready);
 assert.deepEqual(s.options.map(x=>x[0]),['auto','30','60','120']);
 assert.equal(s.options[0][1],m.auto);
}
async function locale(kind,lang){
 const rx=kind==='receive',current=rx?'listen':'ackListen',pre=rx?'idle':'sent',stopped=rx?'paused':'sent';
 const fps=deferred(),focus=deferred();
 const t=create({lang,focus,when:(i,c,n)=>i===0?(n===1?fps.promise:focus.promise):undefined});
 if(rx)t.mode();else t.seed();
 look(t,lang,pre);
 const op1=rx?t.receive():t.tapAck();
 look(t,lang,'opening',{disabled:true,lensDisabled:true});
 if(!rx)assert.equal(t.state().frame,'go');
 assert.equal(t.choose('30'),false,'disabled native control');
 // A queued or synthetic assignment is not an ordinary user path; cap it to next start anyway.
 t.choose('30',true);
 await flush();
 assert.deepEqual(t.requests,[{rate:60,facing:{exact:rx?'environment':'user'}}]);
 assert.equal(t.tracks[0].calls.length,1);
 assert.deepEqual(t.tracks[0].calls[0].c,{frameRate:{ideal:120}},'Auto keeps the original 60 requested / 120-capable second step');
 fps.resolve();await flush();
 assert.deepEqual(t.tracks[0].calls[1].c,{advanced:[{focusMode:'continuous'}]});
 focus.resolve();await op1;
 look(t,lang,current,{disabled:true});
 if(rx)t.checkpoint();
 const started=t.state();
 assert.equal(t.choose('60'),false);
 // Programmatic change during active listening must not touch the active track.
 t.choose('60',true);
 await flush();
 assert.equal(t.tracks[0].calls.length,2);
 for(const key of ['serial','phase','status','progress','scans','ack','resume','frame'])assert.equal(t.state()[key],started[key],key);
 assert.equal(t.state().scans,1);
 t.go();
 look(t,lang,stopped);
 assert.equal(t.tracks[0].stops,1);
 if(!rx){assert.equal(t.state().ack,true);assert.equal(t.state().frame,'ack');}
 if(rx)assert.equal(t.state().resume,65);
 assert(t.choose('120'));
 assert.equal(t.tracks[0].calls.length,2);
 if(rx)t.go();else await t.tapAck();await flush();
 look(t,lang,current,{disabled:true});
 assert.equal(t.state().scans,2);
 assert.deepEqual(t.requests[1],{rate:120,facing:{exact:rx?'environment':'user'}});
 assert.deepEqual(t.tracks[1].calls[0].c,{frameRate:{ideal:120}});
 if(rx)assert.equal(t.state().resume,65);
 if(!rx)assert.equal(t.state().ack,true);
 t.go();
 console.log(`PASS ${lang}/${kind}: ready controls, unchanged Auto/120 and lens selection, no live FPS mutation, old track stopped, resume/tag/focus retained`);
}
async function lensCases(){
 const fallback=create({lang:'en',openedFacing:'user',camera:(options,attempt)=>{
   if(attempt===1)throw Object.assign(new Error('missing rear'),{name:'NotFoundError'});
 }});
 fallback.mode();
 assert(fallback.choose('30'));
 await fallback.receive();
 assert.deepEqual(fallback.requests,[{rate:30,facing:{exact:'environment'}},{rate:30,facing:{ideal:'environment'}}]);
 assert.equal(fallback.state().lensHintHidden,false);
 assert.equal(fallback.state().lensHint,'The front camera is connected.');
 fallback.go();
 const selected=create({lang:'ko', openedFacing:'environment'});
 selected.seed();
 selected.lens('environment');
 assert(selected.choose('60'));
 await selected.tapAck();
 assert.deepEqual(selected.requests,[{rate:60,facing:{exact:'environment'}}]);
 assert.equal(selected.state().lensHintHidden,true);
 await selected.lens('user');
 assert.deepEqual(selected.requests,[{rate:60,facing:{exact:'environment'}},{rate:60,facing:{exact:'user'}}]);
 assert.equal(selected.tracks[0].stops,1);
 assert.equal(selected.state().ack,true);
 assert.equal(selected.state().lensHint,'현재 후면 카메라가 연결됐어요.');
 selected.go();
 console.log('PASS exact front/rear preferences, single-camera fallback, and existing live receipt lens restart');
}
(async()=>{
 const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
 assert.equal((html.match(/id="cameraRate"/g)||[]).length,1);
 const start=html.indexOf('id="cameraPick"'),view=html.indexOf('id="viewer"'),rate=html.indexOf('id="cameraRate"');
 assert(rate>start&&rate<view,'selector reachable without active camera diagnostics');
 assert(html.includes('<label id="cameraRateLabel" for="cameraRate">'));
 assert(html.includes('<select id="cameraRate" aria-describedby="cameraRateNote">'));
 assert(!body.includes("$('cameraRate').onchange"),'no live track mutation event handler');
 for(const kind of ['receive','receipt'])for(const lang of ['ko','en'])await locale(kind,lang);
 await lensCases();
})().catch(e=>{console.error(e);process.exitCode=1});
