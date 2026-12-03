'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const feedback=fs.readFileSync('dist/feedback.js','utf8'), app=fs.readFileSync('dist/app.js','utf8'), capture=fs.readFileSync('dist/capture.js','utf8');
const blocks=app.slice(app.indexOf('function localizeVision()'),app.indexOf('let completedPass=false;'));
const tables=app.slice(app.indexOf('const words='),app.indexOf('let lang='));
const {view,receiptStatus,ackFixture}=new Function(feedback+capture+tables+blocks+`
const nodes=new Map(),$=id=>{
 if(!nodes.has(id))nodes.set(id,{hidden:false,textContent:'',max:1,value:0,setAttribute(){}});
 return nodes.get(id)
};
const document={body:{dataset:{}}},window={matchMedia:()=>({matches:true})};
let receive=true,phase='listen',status=null,progress='',receiveRegion=null,receiveScope='wide',receiveReading,captureStalled=false,ackWarningUntil=0,lang,attemptLog,current;
const performance={now:()=>current.now};
const txt=i=>words[lang][i],bytes=()=>({length:0}),LIMIT=64,setText=(id,text)=>$(id).textContent=text;
const resumeMemory={get:()=>current.saved};
function view(overrides){
 current={now:100,...overrides};({phase='listen',reading:receiveReading,lang='ko',stalled:captureStalled=false,ackUntil:ackWarningUntil=0,region:receiveRegion=null}=current);
 receiveScope=analysisScope({region:receiveRegion,focus:current.detail,focusPhase:current.mode});
 localizeVision();paintStage();
 return {title:$('status').textContent,hint:$('hint').textContent,meta:$('transferMeta').textContent,progress:!$('transferProgress').hidden,aim:!$('aim').hidden,auto:!$('autoArea').disabled&&!$('autoArea').hidden,scope:$('signal').textContent,state:document.body.dataset.state};
}
const ackFixture = (reading)=>receiptText(reading,'en',false);
return {view,receiptStatus,ackFixture};
`)();
const t=[11,7,99,8],r=(tag)=>({message:'',receipt:Uint8Array.from(tag)});
assert.equal(receiptStatus(r(t),t),'confirmed');
assert.equal(receiptStatus({message:'',receipt:t},Uint8Array.from(t)),'confirmed');
assert.equal(receiptStatus(r([11,7,99,9]),t),'different');
for(const f of [r([]),r([11,7,99]),r([...t,7]),{message:'abc',receipt:t},{message:'',receipt:new Array(4)},{message:'',receipt:{length:4}},{message:''},{}])assert.equal(receiptStatus(f,t),'ignored');
assert.equal(receiptStatus(r(t),null),'ignored');
const partial={state:'reading',verified:8,total:16,failures:0};
const ack=view({phase:'ackListen',reading:partial});
assert.equal(ack.title,'확인 신호 읽는 중');assert.equal(ack.meta,'');assert.equal(ack.progress,false);assert.equal(ack.aim,false);
assert.match(view({phase:'ackListen',reading:partial,ackUntil:150}).title,/다른 메시지/);
assert.equal(view({phase:'ackListen',reading:partial,ackUntil:150,now:150}).title,'확인 신호 읽는 중');
assert.equal(ackFixture({state:'checking'}).title,'Reading a receipt');
const normal=view({reading:partial});
assert.equal(normal.meta,'확인됨 8 / 16 B');assert.equal(normal.progress,true);
const stalled=view({reading:partial,stalled:true,region:{x:.5,y:.5}});
assert.equal(stalled.state,'stalled');assert.equal(stalled.meta,normal.meta);assert.equal(stalled.progress,true);
assert.match(stalled.hint,/카메라를 다시 켜/);assert.equal(stalled.aim,false);assert.equal(stalled.auto,true);
assert.equal(view({reading:partial}).state,'reading');
assert.equal(view({phase:'ackListen',stalled:true,reading:partial}).progress,false);
assert.equal(view({reading:{state:'searching'}}).aim,true);
assert.equal(view({reading:{state:'searching'},region:{x:.5,y:.5}}).aim,false);
assert.equal(view({reading:{state:'retry'}}).aim,false);
assert.match(view({phase:'paused',saved:{seen:[1,1,0,0],total:4}}).hint,/이어받기/);
assert.match(view({phase:'paused',lang:'en'}).hint,/Receive again/);
assert.match(view({reading:{state:'aligning'},lang:'en'}).title,/Light changes/);
assert.match(view({reading:{state:'clocked'}}).title,/점멸 간격/);
const detail={x:.2,y:.2,w:.4,h:.4};
assert.equal(view({detail,mode:'tracking'}).scope,'전체 + 정밀 영역 분석');
assert.equal(view({mode:'tracking'}).scope,'전체 화면 탐색','no actual crop must not claim detail');
assert.equal(view({detail,mode:'widening',lang:'en'}).scope,'Widening detail search');
assert.equal(view({detail,mode:'tracking',region:{x:.5,y:.5,radius:.22}}).scope,'선택한 주변 분석');
assert.equal(view({region:{x:.5,y:.5,radius:.31}}).scope,'선택 영역을 넓혀 다시 탐색');
assert.equal(view({detail,mode:'tracking'}).auto,false,'automatic detail must not look manually pinned');
console.log('PASS: receipt tag identity, receipt-only rendering, stall recovery and verified message progress');
