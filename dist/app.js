const $=id=>document.getElementById(id);
const appVersion=document.querySelector('meta[name=app-version]').content;
const words={
 ko:['보내기','받기','메시지','메시지를 입력하세요','화면 점멸','손전등','플래시 테스트','전송 시작','카메라 켜기','중지','수신 확인 받기','확인 신호 보내기','다시 받기','상대 카메라에 깜빡이는 부분과 주변 배경이 함께 보이게 하세요.','빛 신호를 찾고 있어요.','점멸 감지 · 신호 맞추는 중','메시지 수신 중','메시지를 받았어요.','전송 중','다음 반복을 기다리는 중','상대 화면의 확인 신호를 카메라에 비추세요.','수신을 확인했어요.','확인 신호 전송 중','카메라를 여는 중','카메라 접근을 허용해 주세요.','카메라를 열 수 없어요.','손전등 제어가 지원되지 않아요. 4색 또는 흑백 점멸을 선택하세요.','플래시 테스트 중','테스트 종료','64바이트 이내로 입력하세요.','광원','수신한 메시지','다른 메시지','상대 기기에서 먼저 받기를 켜세요.','확인 신호를 기다리는 중','다른 메시지의 확인 신호예요.','전송 중지','회','메시지를 다시 읽는 중','카메라를 켜고 상대의 점멸을 비추세요.','수신 준비 중'],
 en:['Send','Receive','Message','Type a message','Screen pulses','Flashlight','Test flash','Start sending','Start camera','Stop','Listen for receipt','Send light receipt','Receive again','Keep the flashing area and some background in the other camera’s view.','Looking for a light signal.','Blink detected · synchronizing','Receiving message','Message received.','Transmitting','Waiting for the next repeat','Point the camera at the receiver’s flashing receipt.','Delivery confirmed.','Sending receipt','Opening camera','Allow camera access to continue.','Camera unavailable.','Flashlight control is unavailable. Choose Four-color or Monochrome.','Testing flashlight','Test ended','Keep the message within 64 bytes.','Light source','Received message','New message','Start Receive on the other device first.','Waiting for receipt','Receipt belongs to a different message.','Stop sending','pass','Reading the message again','Start the camera and point it at the other device’s pulses.','Preparing receiver']
};
let turboMode='standard'; // 'turbo'|'fast'|'stable' — 3-level speed selector
let lang=localStorage.lumaLang||(navigator.language.startsWith('ko')?'ko':'en'),receive=false,phase='idle',status=null,progress='',serial=0,stream=null,frame=0,videoFrame=0,receipt=null,packet=null,message='',receivedRepairs=0;
let gridReading=null;
// Canvas reticle over the camera view; created once, started with the scanner.
const scanReticle=(typeof Reticle==='function'&&$('reticle'))?new Reticle($('reticle')):null;
let ringPaintedAt=0;
if(typeof window!=='undefined'){window.lumaReticle=scanReticle;window.lumaGrid=()=>gridReading;}
const txt=i=>words[lang][i],bytes=()=>new TextEncoder().encode($('msg').value);
function setText(id,text){if($(id).textContent!==text)$(id).textContent=text}
function updateTurboEstimate(){
 var el=document.getElementById('turboEstimate'); if(!el) return;
 var src=document.getElementById('source')?.value;
 if(src==='grid'){ var glen=bytes().length, gplan=gridPlan(glen), gsec=gridDuration(glen)/1000; el.textContent=(lang==='ko'?'전송 예상: ':'Est: ')+gsec.toFixed(1)+(lang==='ko'?'초 · ':' s · ')+gplan.n+(lang==='ko'?'프레임 · 10×10':' frames · 10×10'); el.hidden=false; return; }
 var len=bytes().length; var sel=document.querySelector('[data-mode-btn].active')?.dataset.modeBtn||'standard';
 var mode=sel==='turbo'?'turbo':sel==='fast'?'fast':sel==='stable'?'stable':'normal';
 var _t=({turbo:[35,15],fast:[65,65],stable:[130,130],normal:[120,100]})[mode]||[120,100]; var on=_t[0],off=_t[1]; var sym=(len>0? (10 + (len+10)*4):0); var ms=sym*(on+off)+200; var sec=Math.max(0.1,ms/1000); el.textContent=(lang==='ko'?'전송 예상: ':'Est: ')+sec.toFixed(1)+'초 · '+Math.round(4000/(on+off))*2+' bps (FEC 4-Level)'; el.hidden=false;
}
function liveDecode(bytes){
  if(!bytes||!bytes.length)return '';
  let text='';
  try{text=new TextDecoder('utf-8',{fatal:false}).decode(Uint8Array.from(bytes))}catch{return ''}
  // Unverified camera noise is not text: show printable characters only and
  // collapse every undecided/invalid byte to a single middle dot. Without this
  // the live readout filled up with replacement glyphs and control squares.
  return text
    .replace(/\uFFFD+/g,'\u00b7')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g,'\u00b7')
    .replace(/\u00b7{2,}/g,'\u00b7');
}
// The receiving reader hands over the bytes it has verified so far. Every
// packet format starts with a length or a marker, so a live preview can be
// parsed before the CRC is checked: the text simply is not trusted yet.
function previewPartial(checkpoint,bytes){
  if(checkpoint&&checkpoint.data&&checkpoint.seen&&checkpoint.total){
    let text='',run=[];
    for(let i=0;i<checkpoint.total;i++){
      if(checkpoint.seen[i])run.push(checkpoint.data[i]);
      else{text+=liveDecode(run);run=[];text+='\u00b7'}
    }
    text+=liveDecode(run);
    const filled=checkpoint.seen.reduce((sum,bit)=>sum+(bit?1:0),0);
    return {text,total:checkpoint.total,filled,offset:0,multi:true};
  }
  if(!bytes||!bytes.length)return null;
  const first=bytes[0];
  if(first===0xd2||first===0xd3){
    if(bytes.length<8)return null;
    const total=bytes[5],offset=bytes[6],length=bytes[7];
    if(!total||!length||offset+length>total)return null;
    const avail=Math.max(0,Math.min(length,bytes.length-8));
    return {text:liveDecode(bytes.slice(8,8+avail)),total,filled:offset+avail,offset,multi:total>8};
  }
  if(first>=0xe1&&first<=0xe8){
    const length=first-0xe0,avail=Math.max(0,Math.min(length,Math.max(0,bytes.length-5)));
    return {text:liveDecode(bytes.slice(5,5+avail)),total:length,filled:avail,offset:0,multi:false};
  }
  const tagged=(first&128)!==0,length=first&127;
  if(length>0&&length<=LIMIT){
    const start=tagged?5:1,avail=Math.max(0,Math.min(length,Math.max(0,bytes.length-start)));
    return {text:liveDecode(bytes.slice(start,start+avail)),total:length,filled:avail,offset:0,multi:length>8};
  }
  return null;
}
let livePaintedAt=0;
function paintLive(f,checkpoint,debug,now){
  const panel=$('livePanel');
  if(!panel)return;
  if(!receive||phase!=='listen'){if(!panel.hidden)panel.hidden=true;return}
  if(now-livePaintedAt<90)return;
  livePaintedAt=now;
  if(panel.hidden)panel.hidden=false;
  const live=f?.live||null,bytes=live?.bytes||[],symbols=live?.symbols||[];
  const part=previewPartial(checkpoint,bytes);
  const bytesKnown=part?part.filled:bytes.length;
  const stage=bytes.length>=1?(bytes.length>=8||bytesKnown>=1?'data':'header'):(symbols.length?'sync':'sync');
  const order=['sync','header','data','fec'];
  const at=order.indexOf(stage);
  $('liveStages').hidden=!!(gridReading&&['reading','locked','message'].includes(gridReading.status));
  $('liveStages').querySelectorAll('[data-stage]').forEach(node=>{
    const index=order.indexOf(node.dataset.stage);
    node.classList.toggle('on',index===at);
    node.classList.toggle('done',index<at);
  });
  // The light pulses, so a single frame can land in the dark phase. Show the
  // last bright sample for a moment instead of a strobing readout.
  const raw=debug?.target?.rgb;
  if(raw&&Math.max(...raw.map(Math.round))>=12){paintLive.lastRgb=raw;paintLive.lastAt=now}
  const fresh=paintLive.lastRgb&&now-paintLive.lastAt<420;
  const rgb=fresh?paintLive.lastRgb:null;
  const level=rgb?Math.round(Math.max(...rgb)):0;
  $('liveSwatch').style.background=rgb?'rgb('+rgb.map(Math.round).join(',')+')':'#1b1b1f';
  $('liveLevel').textContent=rgb?level:'\u2014';
  $('liveSignal').classList.toggle('weak',!!rgb&&level<90);
  if(rgb){
    const r=Math.round(rgb[0]),g=Math.round(rgb[1]),b=Math.round(rgb[2]);
    const high=Math.max(r,g,b),low=Math.min(r,g,b);
    const luma=Math.round(.2126*r+.7152*g+.0722*b);
    $('liveRgb').textContent='R '+r+' \u00b7 G '+g+' \u00b7 B '+b+' \u00b7 L '+luma;
    const badge=$('liveBadge');
    const gridActive=typeof gridReading!=='undefined'&&gridReading&&['reading','locked','message'].includes(gridReading.status);
    let label,cls;
    if(gridActive){
      const progress=gridReading.received>0?(gridReading.received+'/'+(gridReading.need||'?')+(lang==='ko'?' 프레임':' frames')):'';
      label=(lang==='ko'?'그리드 ':'grid ')+(progress||(lang==='ko'?'잠금':'locked'));cls='ok';
    }
    else if(low>=205&&high>=238){label=lang==='ko'?'\ud770\uc0c9 \ud3ec\ud654 \u00b7 \uac70\ub9ac\u00b7\uac01\ub3c4 \uc870\uc808':'white clipping \u00b7 move back';cls='warn'}
    else if(high<75){label=lang==='ko'?'\uc2e0\ud638 \uc57d\ud568':'weak signal';cls='warn'}
    else if(high-low<18){label=lang==='ko'?'\ub2e8\uc0c9 \u00b7 \uc0c9 \uad6c\ubd84 \ub0ae\uc74c':'low colour split';cls='mid'}
    else{label=lang==='ko'?'\uad6c\ubd84 \uc591\ud638':'good separation';cls='ok'}
    if(badge.textContent!==label)badge.textContent=label;
    if(badge.dataset.cls!==cls){badge.dataset.cls=cls;badge.className='live-badge '+cls}
  }else{
    $('liveRgb').textContent='R \u2014 \u00b7 G \u2014 \u00b7 B \u2014 \u00b7 L \u2014';
    if($('liveBadge').textContent!=='\u2014')$('liveBadge').textContent='\u2014';
    $('liveBadge').className='live-badge';
  }
  const bitText=symbols.map(s=>(s&3).toString(2).padStart(2,'0')).join('');
  $('liveBits').textContent=bitText?bitText.slice(-48):'\u00b7';
  const title=(lang==='ko'?'실시간 디코딩':'Live decode')+(typeof gridReading!=='undefined'&&gridReading&&['reading','locked','warning'].includes(gridReading.status)?(lang==='ko'?' · 공간 그리드':' · spatial grid'):'');
  const state=receiveReading?.state;
  const gridOn=typeof gridReading!=='undefined'&&gridReading&&['reading','locked','message'].includes(gridReading.status);
  const label=gridOn
    ?(lang==='ko'?(gridReading.bytes>0?'읽는 중':'잠금'):(gridReading.bytes>0?'reading':'locked'))
    :lang==='ko'
    ?({searching:'신호 대기',clocked:'주기 확인',aligning:'빛 감지',reading:'조립 중',checking:'검증 중',reacquiring:'재탐색',retry:'재시도',waiting:'대기'}[state]||'신호 대기')
    :({searching:'waiting',clocked:'clocked',aligning:'light seen',reading:'assembling',checking:'verifying',reacquiring:'reacquiring',retry:'retry',waiting:'idle'}[state]||'waiting');
  $('liveTitle').textContent=title+' \u00b7 '+label;
  const tail=part&&part.total?(lang==='ko'?' \u00b7 '+Math.min(part.filled,part.total)+'/'+part.total+' B':' \u00b7 '+Math.min(part.filled,part.total)+'/'+part.total+' B'):'';
  const text=part?part.text:'';
  const shown=text.length>90?text.slice(0,40)+'\u2026'+text.slice(-46):text;
  const missing=part&&part.total?Math.max(0,part.total-(part.offset||0)-part.filled):0;
  const caret=receive&&phase==='listen'?'\u258c':'';
  const emptyHint=lang==='ko'?'수신한 글자가 여기에 실시간으로 조립됩니다':'Characters assemble here as bytes arrive';
  // Characters on their own line, byte counters on a fixed second line: the
  // old single flex row shrank both spans until "B" broke onto its own line.
  const chars=$('liveChars'),foot=$('liveFoot');
  const charText=shown?shown+caret:emptyHint;
  if(chars&&chars.textContent!==charText){
    chars.textContent=charText;
    chars.classList.toggle('live-chars',!!shown);
    chars.classList.toggle('live-empty',!shown);
  }
  if(foot){
    const footText=[shown&&missing>0?'\u00b7\u00b7\u00b7 '+missing+' B':'',tail.replace(/^ \u00b7 /,'')].filter(Boolean).join(' \u00b7 ');
    if(foot.textContent!==footText)foot.textContent=footText;
    foot.hidden=!footText;
  }
}
let txBitsTail='';
function paintTxLive(pass,sent,count,bytesDone,total,mono,bits){
  const box=$('txLive');
  if(!box||box.hidden)return;
  txBitsTail=(txBitsTail+bits).slice(-40);
  $('txCount').textContent=(lang==='ko'?'회차 ':'pass ')+pass+' \u00b7 '+(lang==='ko'?'심볼 ':'symbols ')+sent+'/'+count+(total?(' \u00b7 '+Math.min(bytesDone,total)+'/'+total+' B'):'');
  $('txBits').textContent=txBitsTail;
}
function render(){
 document.body.dataset.mode=receive?'rx':'tx';
 const source=$('source').value,edit=!receive&&phase==='idle',screen=source==='screen',mono=source==='mono',dual=source==='dual',grid=source==='grid',reply=phase==='received';
 document.documentElement.lang=lang;document.body.dataset.phase=phase;
 $('lang').textContent=lang==='ko'?'English':'한국어';
 $('tx').textContent=txt(0);$('rx').textContent=txt(1);$('tx').setAttribute('aria-pressed',!receive);$('rx').setAttribute('aria-pressed',receive);
 document.querySelector('nav').setAttribute('aria-label',lang==='ko'?'통신 모드':'Communication mode');
 $('editor').hidden=receive;$('msg').readOnly=!edit;$('msg').placeholder=txt(3);$('label').textContent=txt(2);$('count').textContent=bytes().length+' / 64 B';$('msg').setAttribute('aria-invalid',bytes().length>LIMIT);document.body.dataset.tooLong=String(bytes().length>LIMIT);
 document.querySelectorAll('[data-mode-btn]').forEach(button=>{button.disabled=!edit&&!reply});
 document.querySelectorAll('.chip').forEach(button=>{button.disabled=!edit});
 $('source').hidden=false;$('source').setAttribute('aria-label',txt(30));
 $('source').disabled=!edit&&!reply;
 $('sendSettings').hidden=receive;
 $('source').options[0].text=lang==='ko'?'화면 점멸 (기본)':'Screen pulses (default)';
 $('source').options[1].text=lang==='ko'?'고대비 단색 (가장 안정 · 느림)':'High-contrast mono (most reliable · slow)';
 $('source').options[2].text=lang==='ko'?'두 영역 점멸 · 실험':'Dual-zone pulses · Beta';
 $('source').options[3].text=lang==='ko'?'손전등 (35ms 터보는 화면 점멸 전용 · 자동으로 130ms 보정)':'Flashlight (35ms Turbo is screen-only · auto-set to 130ms)';
 $('source').options[4].text=lang==='ko'?'공간 그리드 v3 · 10×10 (빠름, 기울어도 읽힘)':'Spatial grid v3 · 10×10 (fast, reads tilted screens)';
 $('sendOptionsTitle').textContent=screen?(reply?(lang==='ko'?'확인 신호 전송 방법':'Receipt transmission method'):(lang==='ko'?'다른 전송 방법':'Other transmission methods')):
   (lang==='ko'?'전송 방법: ':'Method: ')+$('source').selectedOptions[0].text;
 $('sourceTip').textContent=lang==='ko'
   ?(screen?'처음에는 기본값으로 보내세요. 인식이 안 되면 공간 그리드나 고대비 단색으로 바꿔 보세요.':mono?'흑백 명암만 써서 가장 잘 읽히지만 전송이 느려요.':dual?'화면 양쪽이 카메라에 보여야 해요. 실험 기능이에요.':grid?'네 모서리 표식과 기준 색 막대가 함께 떠요. 기호 전체가 화면에 들어와야 하고, 배경 사람이 움직여도 그 안만 읽어요.':'손전등은 화면보다 느려요. 35ms 터보는 화면 점멸 전용이라 자동으로 130ms 안정으로 바꿔요.')
   :(screen?'Start with the default. Switch to the spatial grid if colours wash out.':mono?'Works without color, but takes longer.':dual?'Both screen zones must be visible. Experimental.':grid?'Three corner finders plus a white/black/RGB calibration strip. Keep the whole symbol in view; motion outside it is ignored.':'Flashlight is slower than the screen. 35ms Turbo is screen-only, so this is auto-set to 130ms Safe.');
 $('test').hidden=!edit||source!=='torch';$('test').textContent=txt(6);
 $('go').textContent=txt(phase==='idle'?(receive?8:7):reply?12:['confirmed','sent'].includes(phase)?32:phase==='sending'?36:9);
 $('go').disabled=edit&&(!bytes().length||bytes().length>LIMIT);
 if(phase==='listen')$('go').textContent=lang==='ko'?'잠시 멈춤':'Pause';
 if(phase==='paused')$('go').textContent=lang==='ko'?(resumeMemory.get(performance.now())?'이어받기':'다시 받기'):(resumeMemory.get(performance.now())?'Resume':'Receive again');
 $('restart').hidden=phase!=='paused'||!resumeMemory.get(performance.now());$('restart').textContent=lang==='ko'?'새로 받기':'Start over';
 const length=reply?0:bytes().length, estimate=length>LIMIT||(!reply&&!length)?null:
   screen?screenDuration(length,'normal').milliseconds:mono?monoDuration(length):dual?dualDuration(length):grid?gridDuration(length):null;
 $('duration').hidden=(!edit&&!reply)||grid||(!mono&&!dual&&estimate===null);
 if(!$('duration').hidden){
   const time=estimate===null?'':lang==='ko'?'약 '+Math.ceil(estimate/1000)+'초 / '+(screen?'첫 회':'회'):'~'+Math.ceil(estimate/1000)+' s / '+(screen?'first pass':'pass');
   const info=mono?(lang==='ko'?'색 구분 없이 전송':'No color required'):dual?(lang==='ko'?'카메라에 두 영역을 모두 비추세요':'Keep both zones in the camera view'):grid?(lang==='ko'?'10×10 · 프레임당 11 B':'10×10 · 11 B per frame'):'';
   $('duration').textContent=[reply?(lang==='ko'?'확인 신호 예상 시간':'Receipt signal estimate'):info,time].filter(Boolean).join(' · ');
 }
 $('ack').hidden=!(reply&&receipt||phase==='sending'&&completedPass||phase==='sent');$('ack').textContent=txt(reply?11:10);
 $('go').classList.toggle('primary',$('ack').hidden);$('ack').classList.toggle('primary',!$('ack').hidden);
 $('received').textContent=message;
 $('recovered').hidden=!receivedRepairs;
 $('recovered').textContent=lang==='ko'?'누락 복구 '+receivedRepairs+' B':'Recovered '+receivedRepairs+' B with missing pulses';$('result').hidden=!reply&&phase!=='replying';
 $('receivedLabel').textContent=txt(31);$('copy').textContent=lang==='ko'?'복사':'Copy';
 $('attemptTools').hidden=!receive||!attemptLog?.last||!['idle','paused','received'].includes(phase);
 $('copyAttempt').textContent=lang==='ko'?'수신 진단 복사':'Copy reception report';
 $('liveAttemptTools').hidden=!receive||phase!=='listen'||!attemptLog||!!attemptLog.last;
 $('copyLiveAttempt').textContent=lang==='ko'?'현재 진단 복사':'Copy current diagnostics';
 $('liveAttemptText').setAttribute('aria-label',lang==='ko'?'현재 수신 진단':'Current reception snapshot');
 $('attemptText').setAttribute('aria-label',lang==='ko'?'수신 진단':'Reception report');
 updateTurboEstimate();
 renderCameraChoice();
 $('viewer').hidden=!['listen','ackListen'].includes(phase);$('vision').hidden=$('viewer').hidden;
 $('viewer').setAttribute('aria-label',lang==='ko'?'빛 위치 선택. Enter를 누르면 중앙을 선택합니다.':'Select light position. Press Enter to select the center.');
 $('autoArea').textContent=lang==='ko'?'자동 탐색으로':'Return to auto';
 $('showMask').textContent=lang==='ko'?'감지 픽셀 표시':'Show detected pixels';$('showMask').setAttribute('aria-pressed',maskVisible);
 $('diagnosticTitle').textContent=lang==='ko'?'수신 설정 · 진단':'Reception settings';
 $('trace').setAttribute('aria-label',lang==='ko'?'관측 밝기 변화':'Observed brightness');
 $('cameraRate').options[0].text=lang==='ko'?'자동 FPS':'Auto FPS';
 $('aim').textContent=lang==='ko'?'점멸하는 화면을 뷰파인더 중앙 사각형 안에 맞추고, 빛이 작게 보이면 화면 속 점멸 위치를 눌러 보세요. 공간 그리드는 네 모서리 표식이 모두 보여야 해요.':'Align the flashing screen inside the center guide box. If the light looks tiny, tap it in the camera view. The spatial grid needs all four corner markers visible.';
 $('visualLabel').textContent=receive?(lang==='ko'?'카메라 수신':'Camera in'):(grid?(lang==='ko'?'공간 그리드 송신':'Spatial grid out'):screen?(lang==='ko'?'광학 송신':'Optical out'):(lang==='ko'?'손전등 송신':'Torch out'));
 const preview=!receive&&phase==='idle'&&grid;
 $('lamp').hidden=(!['sending','replying'].includes(phase)&&!preview)||source==='torch';
 $('lampBox').hidden=$('lamp').hidden;
 $('lampGrid').hidden=$('lamp').hidden||!grid;
 if(preview){window.lumaResizeLamp?.();try{gridDrawSymbol($('lampGrid'),gridPreviewCells(),window.devicePixelRatio||1)}catch{}}
 $('txLive').hidden=!['sending','replying'].includes(phase);
 $('livePanel').hidden=!receive||!['listen','ackListen'].includes(phase);
 if($('lamp').hidden&&window.lumaFullscreen?.())window.lumaExitFullscreen?.();
 $('fsStop').hidden=!['sending','replying'].includes(phase);
 window.lumaResizeLamp?.();
 localizeVision();paintStage();
}
// What the first frame of this message looks like, so the idle send screen
// shows the actual symbol instead of an empty black stage.
function gridPreviewCells(){
 try{
   const data=bytes().slice(0,64);
   if(!data.length)return null;
   const frames=gridFrames([9,9,9],data);
   return frames[frames.length-1].cells;
 }catch{return null}
}
function renderCameraChoice(){
 const ack=['sent','ackListen'].includes(phase)||activeKind==='ack'&&['opening','arming'].includes(phase);
 const visible=ack||receive&&['idle','paused','opening','arming','listen'].includes(phase);
 $('cameraPick').hidden=!visible;
 const ko=lang==='ko',select=$('cameraFacing'),note=$('cameraFacingNote'),rate=$('cameraRate');
 rate.disabled=['opening','arming','listen','ackListen'].includes(phase);
 $('cameraRateLabel').textContent=ko?'선호 FPS':'Preferred FPS';
 const rateNote=$('cameraRateNote');
 rateNote.hidden=!visible;
 rateNote.textContent=rate.disabled
   ?(ko?'FPS를 바꾸려면 수신을 멈추세요.':'Stop listening to change FPS.')
   :(ko?'다음 카메라 시작에 적용돼요.':'Applies the next time the camera starts.');
 $('cameraFacingLabel').textContent=ko?'카메라':'Camera';
 select.options[0].text=ko?'후면':'Rear';
 select.options[1].text=ko?'전면':'Front';
 const requested=preferredFacing(savedFacing,ack);
 select.value=requested;
 select.disabled=['opening','arming'].includes(phase);
 const fallback=openedFacing&&openedFacing!==requested;
 note.hidden=!visible||!cameraOpened||!fallback&&!!openedFacing;
 if(!note.hidden){
   note.textContent=fallback?(ko?(openedFacing==='user'?'현재 전면 카메라가 연결됐어요.':'현재 후면 카메라가 연결됐어요.'):(openedFacing==='user'?'The front camera is connected.':'The rear camera is connected.')):
     (ko?'이 기기에서는 실제 카메라 방향을 확인할 수 없어요.':'This device does not report the camera direction.');
 }
}
function localizeVision(){
 setText('signal',analysisScopeText(receiveScope,lang));
 $('autoArea').hidden=!receiveRegion;$('autoArea').disabled=!receiveRegion;
 $('aim').hidden=phase!=='listen'||captureStalled||!!receiveRegion||receiveReading?.state!=='searching';
 $('retryCount').textContent=lang==='ko'?'손상된 조각 '+(receiveReading?.failures||0)+'회':'Invalid packets '+(receiveReading?.failures||0);
}
function paintStage(){
 let title=txt(status??(receive?39:33)),hint='',meta=progress,value=0,max=1,showProgress=false,state=phase;
 if(['listen','ackListen'].includes(phase)){
   const reading=receiveReading||{state:'searching',packetBytes:0,packetTotal:0,verified:0,total:0,failures:0};
   const text=receptionText(reading,lang);title=text.title;hint=text.hint;meta=text.meta;state=reading.state;
   if(phase==='ackListen'){
     const ack=receiptText(reading,lang,performance.now()<ackWarningUntil);
     title=ack.title;hint=ack.hint;meta='';state='receipt';
   }else{showProgress=reading.total>0&&reading.verified>0;max=reading.total||1;value=reading.verified}
   const gridLocked=(typeof gridReading!=='undefined')&&gridReading&&['reading','locked','message'].includes(gridReading.status);
   const pulseReading=reading.state==='reading'||reading.state==='checking';
   if(gridLocked&&!pulseReading&&(reading.state==='searching'||reading.state==='aligning'||(gridReading.received||0)>0)){
     title=lang==='ko'?'공간 그리드 읽는 중':'Reading the spatial grid';
     hint=lang==='ko'?'네 모서리 표식이 모두 보이게 유지하세요.':'Keep all four corner markers in view.';
     state='reading';meta='';
     if(gridReading.need>0){showProgress=true;max=gridReading.need;value=Math.min(gridReading.received||0,gridReading.need);meta=(lang==='ko'?'프레임 ':'Frames ')+value+' / '+max+' · '+(lang==='ko'?'남은 여유 ':'spare ')+Math.max(0,(gridReading.total||0)-max)}
   }
   if(captureStalled){
     title=lang==='ko'?'새 카메라 프레임이 없어요.':'No fresh camera frames';
     hint=lang==='ko'?'계속되면 카메라를 다시 켜 주세요.':'Restart the camera if this continues.';
     state='stalled';
   }
 }else if(phase==='idle'&&status===null){
   title=lang==='ko'?(receive?'카메라로 받기':'빛으로 보내기'):(receive?'Receive with camera':'Send with light');hint=receive?txt(39):txt(33);
   if(!receive&&bytes().length>LIMIT){title=lang==='ko'?'메시지를 줄여주세요.':'Shorten the message';hint=txt(29);state='error'}
 }else if(phase==='sending'||phase==='replying'){
   if(phase==='sending'&&completedPass&&!$('lamp').hidden)title=lang==='ko'?'첫 회 보냄 · 반복 중':'Pass 1 sent';
   hint=lang==='ko'?'상대가 받을 수 있도록 반복해서 보내요.':'Repeats so the other device can receive it.';
   if(txProgress){showProgress=true;max=txProgress.count;value=txProgress.sent;meta=lang==='ko'?txProgress.pass+'회 · '+Math.round(100*value/max)+'%':'Pass '+txProgress.pass+' · '+Math.round(100*value/max)+'%';if(txProgress.previousSeconds)meta+=(lang==='ko'?' · 직전 ':' · last ')+txProgress.previousSeconds+(lang==='ko'?'초':' s')}
 }else if(phase==='paused'){
   title=lang==='ko'?'수신 일시정지':'Reception paused';
   const saved=resumeMemory.get(performance.now());
   if(attemptLog?.last?.outcome==='camera disconnected'){title=lang==='ko'?'카메라 연결이 끊겼어요.':'Camera disconnected';}
   hint=lang==='ko'?(saved?'확인된 부분을 유지하려면 이어받기를 눌러 주세요.':'다시 받기를 눌러 카메라를 켜 주세요.'):(saved?'Choose Resume to keep verified parts.':'Choose Receive again to start the camera.');
   if(saved){value=saved.seen.reduce((sum,part)=>sum+part,0);max=saved.total;showProgress=true;meta=(lang==='ko'?'확인됨 ':'Verified ')+value+' / '+max+' B'}
 }else if(phase==='sent'){
   if(status===24||status===25||status===41){
     title=status===41?(lang==='ko'?'카메라 연결이 끊겼어요.':'Camera disconnected'):txt(status);
     hint=lang==='ko'?'다시 시도하려면 수신 확인 받기를 눌러 주세요.':'Choose Listen for receipt to retry.';
   }else{title=lang==='ko'?'확인 신호 대기':'Ready for a receipt';hint=txt(20)}
 }
 else if(phase==='opening'){hint=lang==='ko'?'처음이라면 카메라 접근을 허용해 주세요.':'Allow camera access if prompted.'}
 const motionKey=JSON.stringify([state,title,receive,lang]);
 const animateStage=paintStage.motionKey && paintStage.motionKey!==motionKey;
 paintStage.motionKey=motionKey;
 const key=JSON.stringify([state,title,hint,meta,showProgress,max,value,lang,receive]);
 if(paintStage.key===key)return;paintStage.key=key;
 document.body.dataset.state=state;
 setText('status',title);setText('hint',hint);$('hint').hidden=!hint;
 if(animateStage){
   paintStage.motion?.cancel();
   if($('lamp').hidden&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
     paintStage.motion=$('status').animate?.([
       {transform:'translateY(4px)',opacity:.68},{transform:'translateY(0)',opacity:1}
     ],{duration:180,easing:'cubic-bezier(.22,.8,.3,1)'});
   }
 }
 setText('transferMeta',meta);$('transferMeta').hidden=!meta;
 if($('fsMeta'))$('fsMeta').textContent=[title,meta].filter(Boolean).join('  ·  ');
 $('transferProgress').hidden=!showProgress;$('transferProgress').max=max;$('transferProgress').value=value;
 $('transferProgress').setAttribute('aria-label',lang==='ko'?'현재 전송 진행':'Current transfer progress');
}

let completedPass=false;
let decoderWorker=null,maskVisible=false,statsTimer=null,readyTimer=null,receiveReading=null,receiveRegion=null,receiveScope='wide',txProgress=null,captureStalled=false,ackWarningUntil=0;
let wakeLock=null,resumeTimer=null,activeKind=null,attemptLog=null,cancelRateWait=null,cancelFocusWait=null;
const resumeMemory=new ReceiveMemory();
let savedFacing=null,openedFacing=null,cameraOpened=false;
try{savedFacing=knownFacing(localStorage.getItem('lumaFacing'))}catch{}
function clearResume(){resumeMemory.clear();clearTimeout(resumeTimer);resumeTimer=null}
function remember(checkpoint){if(resumeMemory.save(checkpoint,performance.now())){clearTimeout(resumeTimer);resumeTimer=setTimeout(()=>{if(phase==='paused')render()},resumeMemory.ttl+10)}}
function pauseReceive(outcome='stopped'){attemptLog?.finish(performance.now(),outcome);stop();phase='paused';status=null;render()}

function stop(){attemptLog?.finish(performance.now(),'stopped');serial++;cancelRateWait?.();cancelRateWait=null;cancelFocusWait?.();cancelFocusWait=null;clearTimeout(readyTimer);readyTimer=null;clearInterval(statsTimer);statsTimer=null;decoderWorker?.terminate();decoderWorker=null;$('autoArea').onclick=null;$('showMask').onclick=null;wakeLock?.release().catch(()=>{});wakeLock=null;cancelAnimationFrame(frame);document.querySelector('video').cancelVideoFrameCallback?.(videoFrame);$('viewer').onclick=null;$('viewer').onkeydown=null;stream?.getTracks().forEach(t=>t.stop());stream=null;cameraOpened=false;openedFacing=null;document.querySelector('video').srcObject=null;progress='';$('lamp').classList.remove('on');$('lamp').style.backgroundColor='';delete $('lamp').dataset.zone;$('mark').width=$('mark').width;receiveReading=null;receiveRegion=null;receiveScope='wide';txProgress=null;captureStalled=false;ackWarningUntil=0;gridReading=null;if(typeof scanReticle!=='undefined')scanReticle?.stop();if($('packetRing'))$('packetRing').hidden=true;if($('qualityChip'))$('qualityChip').hidden=true;if($('lampGrid'))$('lampGrid').hidden=true;if($('gridLive'))$('gridLive').hidden=true;$('copyNote').textContent=''}
function idle(){stop();phase='idle';status=null;render()}
const ackInFlight=()=>activeKind==='ack'&&['opening','arming','ackListen'].includes(phase);
function finishAck(next=20){
 const restore=!document.hidden&&document.activeElement===$('go');
 stop();phase='sent';status=next;render();
 if(restore)$('ack').focus({preventScroll:true});
}
function switchMode(r){if(receive===r)return;receive=r;$('sendOptions').open=false;packet=null;receipt=null;clearResume();idle()}
const RATE_GRACE_MS=750;
async function setCameraRate(track,choice,id) {
 const caps=track.getCapabilities?.()||{};
 const requested=choice==='auto'?Math.min(120,caps.frameRate?.max||60):Number(choice);
 let timer,release;
 try{
   const settled=Promise.resolve(track.applyConstraints({frameRate:{ideal:requested}})).then(()=>true,()=>true);
   if(id!==serial)return false;
   const grace=new Promise(resolve=>{
     cancelRateWait=release=()=>resolve(false);
     timer=setTimeout(release,RATE_GRACE_MS);
   });
   return await Promise.race([settled,grace]);
 }catch{return true}finally{
   if(timer!==undefined)clearTimeout(timer);
   if(cancelRateWait===release)cancelRateWait=null;
 }
}
async function openCamera(id,facing,highRate=false,onEnded=null){
 // Capture the next-start preference once, before any camera await.
 const choice=$('cameraRate').value,requested=choice==='auto'?60:Number(choice);
 const s=await requestFacingCamera(navigator.mediaDevices,facing,highRate?requested:30,{strict:highRate,current:()=>id===serial});
 if(id!==serial){s.getTracks().forEach(t=>t.stop());throw Error('cancel')}
 stream=s;
 const track=s.getVideoTracks()[0];
 if(onEnded){
   const disconnect=()=>{if(id===serial)onEnded()};
   track.addEventListener('ended',disconnect,{once:true});
   if(track.readyState==='ended'){disconnect();throw Error('cancel')}
 }
 const rateSettled=!highRate||await setCameraRate(track,choice,id);
 if(id!==serial)throw Error('cancel');
 const v=document.querySelector('video');v.srcObject=s;await v.play();
 if(id!==serial)throw Error('cancel');
 if(highRate){cameraOpened=true;openedFacing=knownFacing(track.getSettings?.().facingMode)}
 return {track,rateSettled};
}
function scan(id,ackOnly){
 const v=document.querySelector('video'),c=document.createElement('canvas');c.width=WIDTH;c.height=HEIGHT;
 const g=c.getContext('2d',{willReadFrequently:true}),meter=new CaptureMeter();
 const clock=new CaptureClock(performance.now());
 const frameHealth=!ackOnly&&attemptLog?new FrameHealth(256,true):null;
 if(frameHealth){attemptLog.frameHealth=frameHealth;attemptLog.captureMeter=meter;}
 let dispatchWait=0,workerFlight=null;
 const view=new AnalysisView($('mark'),$('trace')),feedback=new ReceptionFeedback();
 const queue=new LatestFrame();
 const focus=new FocusedOpticalReader();
 const gridReader=typeof GridTracker==='function'?new GridTracker():null;
 const gridCoarse=document.createElement('canvas'),gridCoarseCtx=gridCoarse.getContext('2d',{willReadFrequently:true});
 const gridFine=document.createElement('canvas'),gridFineCtx=gridFine.getContext('2d',{willReadFrequently:true});
 let gridPaintedAt=0;
 let detailContext=null;
 let local=null,selection=null,begun=false,generation=0,lastFrameWall=performance.now(),restoreNext=!ackOnly;
 const makeHotspot=()=>typeof HotspotFinder==='function'?new HotspotFinder():null;
 let glow=new GlowTracker(null),dualTracker=new DualTracker(),weakFinder=new WeakLightFinder(),hotspot=makeHotspot(),glowReading=null,hotspotReading=null,hotspotLevel=0;
 const pendingPackets=[];
 readyTimer=setTimeout(()=>{if(!begun&&id===serial)useLocal()},2000);
 function useLocal(){
   decoderWorker?.terminate();decoderWorker=null;workerFlight=null;queue.discard();
   local=new OpticalTracker();
   if(selection)local.select(selection.x,selection.y);
   restoreNext=!ackOnly;
   begin();
 }
 try{
   const worker=decoderWorker=new Worker('decoder-worker.js?v=layout-3');
   worker.onerror=event=>{event.preventDefault();if(id===serial&&decoderWorker===worker)useLocal()};
   worker.onmessage=event=>{
     if(id!==serial||decoderWorker!==worker)return;
     const data=event.data;
     try{
     if(data.type==='ready'){begin();return}
     if(data.type==='error'){useLocal();return}
     if(data.type==='frame'){
       workerFlight=null;
       if(data.generation===generation)handle(data.result,data.debug,new Uint8Array(data.mask),data.processingMs,data.checkpoint,data.reading,dispatchWait);
       if(id===serial){const next=queue.complete(performance.now());if(next)dispatch(next);recordFrameDrops();}
     }
     }catch(error){console.error('luma frame',error);useLocal()}
   };
 }catch{useLocal()}
 function recordFrameDrops(){
   meter.workerDrops=queue.replaced;
   if(!ackOnly&&attemptLog){attemptLog.skipped=meter.skipped;attemptLog.callbackGaps=meter.callbackGaps;attemptLog.workerDrops=meter.workerDrops;}
 }
 function takeResume(){
   if(!restoreNext)return null;
   restoreNext=false;
   return resumeMemory.get(performance.now());
 }
 function dispatch(item){
   const {media,pixels,reading}=item,packets=pendingPackets.splice(0);
   const saved=takeResume();
   if(saved)decoderWorker.postMessage({type:'restore',checkpoint:saved});
   const sentAt=performance.now();
   dispatchWait=Math.max(0,sentAt-item.wall);
   workerFlight={sentAt,last:-Infinity,continuousSince:sentAt,samples:0};
   decoderWorker.postMessage({type:'frame',time:media,pixels:pixels.buffer,packets,reading,generation},[pixels.buffer]);
 }
 function resetSelection(){
   generation++;queue.discard();pendingPackets.length=0;
   if(workerFlight){workerFlight.last=-Infinity;workerFlight.samples=0}
   recordFrameDrops();
 }
 function watchWorker(now){
   const f=workerFlight;if(!f||!decoderWorker)return;
   // Observe forward progress only while usable foreground frames still arrive.
   if(document.hidden){f.last=-Infinity;f.samples=0;return}
   if(now<f.last||now-f.last>500){f.continuousSince=now;f.samples=0}
   f.last=now;f.samples++;
   if(now-f.sentAt>=2500&&now-f.continuousSince>=400&&f.samples>=8){
     if(!ackOnly&&attemptLog)attemptLog.workerTimeouts=(attemptLog.workerTimeouts||0)+1;
     useLocal();
   }
 }
 function selectPoint(point){
   resetSelection();
   selection=point;view.history=[];focus.reset(point);
   glow=new GlowTracker(point);dualTracker=new DualTracker(point);weakFinder=new WeakLightFinder();hotspot=makeHotspot();glowReading=null;hotspotReading=null;
   if(decoderWorker)decoderWorker.postMessage({type:'select',...point});else local.select(point.x,point.y);
 }
 $('viewer').onclick=event=>{
   const point=videoPoint(event.clientX,event.clientY,$('viewer').getBoundingClientRect(),v.videoWidth,v.videoHeight);
   if(point)selectPoint(point);
 };
 $('viewer').onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();selectPoint({x:.5,y:.5})}};
 $('autoArea').onclick=()=>{
   resetSelection();
   selection=null;focus.reset();glow=new GlowTracker(null);dualTracker=new DualTracker();weakFinder=new WeakLightFinder();hotspot=makeHotspot();glowReading=null;hotspotReading=null;
   view.history=[];if(decoderWorker)decoderWorker.postMessage({type:'auto'});else local.clearSelection();
 };
 $('showMask').onclick=()=>{maskVisible=!maskVisible;$('showMask').setAttribute('aria-pressed',maskVisible)};
 let overlayDrawn=false;
 function gridPull(rect){
   const vw=v.videoWidth,vh=v.videoHeight;if(!vw||!vh)return null;
   const x0=Math.max(0,Math.floor(rect.x*vw)),y0=Math.max(0,Math.floor(rect.y*vh));
   const x1=Math.min(vw,Math.ceil((rect.x+rect.w)*vw)),y1=Math.min(vh,Math.ceil((rect.y+rect.h)*vh));
   const w=Math.max(8,x1-x0),h=Math.max(8,y1-y0);
   const scale=Math.min(3,Math.max(1,260/Math.max(w,h)));
   const dw=Math.max(8,Math.round(w*scale)),dh=Math.max(8,Math.round(h*scale));
   if(gridFine.width!==dw||gridFine.height!==dh){gridFine.width=dw;gridFine.height=dh}
   gridFineCtx.drawImage(v,x0,y0,w,h,0,0,dw,dh);
   return {pixels:gridFineCtx.getImageData(0,0,dw,dh).data,width:dw,height:dh,
     rect:{x:x0/vw,y:y0/vh,w:(x1-x0)/vw,h:(y1-y0)/vh}};
 }
 // Short description of the packet budget, shared by the live row and the ring.
function graf(result){
 const ko=lang==='ko';
 const parts=['11 B/frame'];
 if(result.total)parts.push(result.total+(ko?'프레임 중 ':' frames, ')+(result.need||0)+(ko?' 필요':' needed'));
 if(result.recovered)parts.push((ko?'패리티 복구 ':'rebuilt ')+result.recovered);
 if(result.frame&&result.frame.repaired)parts.push((ko?'손상 보정':'mended cells'));
 return parts.join(' · ');
}
// The reticle, the packet ring and the signal bars all read the same result:
// the guide snaps onto the symbol, the ring fills as frames land, the bars show
// how much margin the cells have. DOM writes are throttled; the canvas is not.
function paintReticle(result,now){
 // Scan() is exercised on its own in the unit tests, where the reticle does
 // not exist; the typeof guard keeps that path silent instead of throwing.
 if(typeof scanReticle==='undefined'||!scanReticle)return;
 const ko=lang==='ko';
 const locked=!!(result&&result.quad&&['reading','locked','message'].includes(result.status));
 const need=(result&&result.need)||0,got=Math.min((result&&result.received)||0,need||0);
 scanReticle.update({
   video:document.querySelector('video'),
   quad:locked?result.quad:null,
   centres:locked?result.centres:null,
   quality:(result&&result.quality)||0,
   progress:need?got/need:0,
   scanning:phase==='listen'||phase==='ackListen'
 });
 if(now-ringPaintedAt<110)return;
 ringPaintedAt=now;
 const quality=(result&&result.quality)||0;
 const level=!locked?0:quality>.6?4:quality>.38?3:quality>.18?2:1;
 const bars=$('signalBars');
 if(bars){
   bars.dataset.level=String(level);
   bars.classList.toggle('locked',locked);
   bars.setAttribute('aria-label',ko?('신호 세기 '+(level||0)+' / 4'):('signal '+level+' / 4'));
 }
 const chip=$('qualityChip');
 if(chip){
   const receiving=phase==='listen'||phase==='ackListen';
   chip.hidden=!receiving;
   if(receiving){
     const cls=!locked?'bad':quality>.55?'good':quality>.28?'mid':'bad';
     const label=!locked?(ko?'신호 없음':'no signal'):quality>.55?(ko?'신호 좋음':'strong'):quality>.28?(ko?'보통':'fair'):(ko?'약함':'weak');
     chip.className='quality-chip '+cls;
     const text=$('qualityChip').querySelector('b');
     if(text&&text.textContent!==label)text.textContent=label;
   }
 }
 const ring=$('packetRing');
 if(ring){
   ring.hidden=!(phase==='listen'||phase==='ackListen');
   const circumference=2*Math.PI*19;
   const ticks=ring.querySelector('.ring-ticks'),fill=ring.querySelector('.ring-fill');
   if(ticks&&need){
     const gap=circumference/Math.max(1,need);
     const key='t'+need;
     if(ticks.dataset.key!==key){ticks.dataset.key=key;ticks.setAttribute('stroke-dasharray','1.6 '+(Math.max(0,gap-1.6)).toFixed(2));}
   }
   if(fill)fill.style.strokeDasharray=need?((circumference*got/need).toFixed(1)+' '+circumference.toFixed(1)):'0 999';
   ring.classList.toggle('done',need>0&&got>=need);
   const count=$('ringCount');if(count&&count.textContent!==(got+'/'+(need||0)))count.textContent=got+'/'+(need||0);
   const labelEl=$('ringLabel');
   const labelText=!need?(ko?'대기':'idle'):got>=need?(ko?'완료':'ready'):(ko?'프레임':'frames');
   if(labelEl&&labelEl.textContent!==labelText)labelEl.textContent=labelText;
 }
}
function paintGridRow(){
   const row=$('gridLive');if(!row)return;
   const result=gridReading,show=receive&&['listen','ackListen'].includes(phase)&&result&&result.status!=='searching';
   row.hidden=!show;if(!show)return;
   const ko=lang==='ko',locked=['reading','locked','message'].includes(result.status);
   $('gridState').textContent=locked?(ko?'GRID · 잠금':'GRID · locked'):'GRID';
   $('gridState').className=locked?'on':'';
   const need=result.need,total=result.total,got=Math.min(result.received||0,need||0);
   const extra=graf(result);
   $('gridMeta').textContent=locked
     ?(need?(got+'/'+need+(ko?' 프레임':' frames')+' · '+extra):'10×10 · 11 B/frame')
     :(ko?'네 모서리 표식 찾는 중':'finding the four markers');
 }
 function gridTick(now){
   if(!gridReader||!['listen','ackListen'].includes(phase)||!v.videoWidth||!v.videoHeight)return;
   const vw=v.videoWidth,vh=v.videoHeight,scale=180/Math.max(vw,vh);
   const cw=Math.max(48,Math.round(vw*scale)),ch=Math.max(48,Math.round(vh*scale));
   if(gridCoarse.width!==cw||gridCoarse.height!==ch){gridCoarse.width=cw;gridCoarse.height=ch}
   // Scale from the frame that tick() already copied into a canvas: a
   // video→canvas conversion is the single most expensive step of a camera
   // frame, and this loop runs 30 times a second.
   gridCoarseCtx.drawImage(g.canvas,0,0,cw,ch);
   const image=gridCoarseCtx.getImageData(0,0,cw,ch);
   const result=gridReader.step(image.data,cw,ch,now,gridPull);
   gridReading=result;
   if(typeof paintReticle==='function')paintReticle(result,now);
   if(result.status==='message'){
     if(ackOnly){
       const verdict=receiptStatus(result,packet?.tag);
       if(verdict==='confirmed'){stop();phase='confirmed';status=21;render();return}
       if(verdict==='different')ackWarningUntil=now+1400;
     }else if(result.message!==''){
       const text=result.message,stamp=result.receipt;
       attemptLog?.mark('verified',now);attemptLog?.finish(now,'verified');clearResume();
       stop();receivedRepairs=0;message=text;receipt=stamp;phase='received';status=17;render();$('received').focus();return;
     }
   }
   if(now-gridPaintedAt>140){gridPaintedAt=now;paintGridRow();paintStage()}
 }
 function handle(f,debug,mask,processingMs,checkpoint,reading,queueMs=0){
   if(id!==serial)return;
   const now=performance.now();meter.complete(now,processingMs);
   frameHealth?.complete(processingMs,queueMs);
   if(!ackOnly&&attemptLog){attemptLog.analyzed++;attemptLog.skipped=meter.skipped;}
   if(!ackOnly){attemptLog?.observePartial(checkpoint);remember(checkpoint);}
   if(reading && f.message===undefined && !f.locked && (reading.locked||!f.period)){
     const s=reading;
     f={...f,...s,screen:true,activity:true,bytes:f.bytes||0};
     debug={...debug,target:{x:s.x-s.radius,y:s.y-s.radius*.55,w:2*s.radius,h:1.1*s.radius,
       xCenter:s.x,yCenter:s.y,locked:s.locked,seen:true,rgb:s.rgb}};
   }
   const frameView={...debug,focus:focus.rect,focusPhase:focus.phase||'wide',hotspot:hotspotReading};
   // The reticle owns the camera view. The pulse detector's boxes, the focus
   // rectangle and the analysis region are diagnostics, so they are only drawn
   // while the diagnostics panel is open — otherwise they fight the reticle and
   // put a second, wrong rectangle on top of the symbol.
   const gridOwns=typeof gridReading!=='undefined'&&gridReading&&['reading','locked','message'].includes(gridReading.status);
   const diagnosticsOpen=!!$('diagnostics')?.open;
   const quiet=!diagnosticsOpen||gridOwns;
   if(quiet){
     frameView.target=null;frameView.hotspot=null;
     if(!diagnosticsOpen){frameView.region=null;frameView.focus=null;frameView.blobs=null}
   } else if(hotspotReading&&(!frameView.target||!frameView.target.locked&&hotspotReading.level>=120)){
     const h=hotspotReading,r=h.radius||.06;
     frameView.target={x:h.x-r,y:h.y-r*.6,w:r*2,h:r*1.2,xCenter:h.x,yCenter:h.y,locked:!!h.locked,seen:true,rgb:h.rgb};
   }
   receiveRegion=frameView.region;receiveScope=analysisScope(frameView);
   if(!ackOnly&&attemptLog)attemptLog.focusStates.add(receiveScope);
   // The overlay canvas is only worth a frame when it has something to show;
   // in grid mode the reticle carries the picture, so #mark usually stays empty.
   const overlay=maskVisible||frameView.target||frameView.hotspot||frameView.region||frameView.focus||(frameView.blobs&&frameView.blobs.length);
   if(overlay||overlayDrawn){view.draw(v,frameView,mask,maskVisible,lang,now);overlayDrawn=!!overlay}
   receiveReading=feedback.update({...f,failures:debug.failures||0},now);
   if(!ackOnly&&typeof paintLive==='function')paintLive(f,checkpoint,debug,now);
   if(!ackOnly&&attemptLog){
     if(f.activity||f.sync>1)attemptLog.mark('signal',now);
     if(f.period)attemptLog.mark('cadence',now);
     if(f.locked||f.bytes>0)attemptLog.mark('packet',now);
     attemptLog.failures=Math.max(attemptLog.failures,receiveReading.failures);
   }
   const rgb=debug.target?.rgb;
   $('swatch').style.background=rgb?'rgb('+rgb.map(Math.round).join(',')+')':'#303047';
   $('observed').textContent=rgb?'RGB '+rgb.map(Math.round).join(' / '):'—';
   if(f.message!==undefined){
     if(ackOnly){
       const result=receiptStatus(f,packet?.tag);
       if(result==='confirmed'){
         const active=document.activeElement;
         const restore=!document.hidden&&active&&['viewer','vision','cameraPick'].some(key=>$(key).contains(active));
         stop();phase='confirmed';status=21;render();
         if(restore&&active.closest('[hidden]'))$('go').focus({preventScroll:true});
         return
       }
       if(result==='different')ackWarningUntil=now+1400;
     }else if(f.message!==''){
       attemptLog?.mark('verified',now);attemptLog?.finish(now,'verified');clearResume();stop();receivedRepairs=f.repairedBytes||0;message=f.message;receipt=f.receipt;phase='received';status=17;render();$('received').focus();return
     }
   }else if(f.locked){
     const next=f.screen?(f.bytes+' B'+(f.total?'/'+f.total+' B':'')+' · '+(lang==='ko'?'조각 읽는 중 ':'Reading chunk ')+(f.packetBytes||0)+' B'):f.bytes+' B';
     if(progress!==next){progress=next;status=ackOnly?34:16;render()}
   }else if(f.lost){progress='';status=19;render()}
   else if(f.bytes>0){progress=f.bytes+'/'+f.total+' B';status=19;render()}
   else if(f.activity&&(status!==15||progress)){status=15;progress='';render()}
   localizeVision();paintStage();
 }
 function updateStats(){
   if(id!==serial)return;
   const now=performance.now(),stats=meter.values(now),settings=stream?.getVideoTracks()[0]?.getSettings?.()||{};
   const stalled=!document.hidden&&cameraFramesStalled(now,lastFrameWall);
   const expired=ackWarningUntil>0&&now>=ackWarningUntil;
   if(expired)ackWarningUntil=0;
   if(stalled!==captureStalled||expired){captureStalled=stalled;localizeVision();paintStage();}
   const configured=settings.frameRate?Math.round(settings.frameRate):'—';
   if(!ackOnly&&attemptLog)attemptLog.configured=settings.frameRate?Math.round(settings.frameRate):null;
   $('fpsBrief').textContent=stats.analysisFps.toFixed(0)+' fps';
   const presented=stats.presentationFps?.toFixed(1)??'—';
   $('fps').textContent=lang==='ko'
     ?'카메라 설정 '+configured+' · 브라우저 표시 '+presented+' · 수집 '+stats.inputFps.toFixed(1)+' · 분석 '+stats.analysisFps.toFixed(1)+' fps'
     :'Configured '+configured+' · Browser presented '+presented+' · Sampled '+stats.inputFps.toFixed(1)+' · Analysis '+stats.analysisFps.toFixed(1)+' fps';
 }
 updateStats();statsTimer=setInterval(updateStats,250);

 function tick(now,metadata){
   if(id!==serial)return;
   const sample=v.readyState>=2?clock.sample(v,metadata,performance.now()):null;
   if(sample){
     const media=sample.media;lastFrameWall=performance.now();meter.observe(lastFrameWall);
     if(captureStalled){captureStalled=false;localizeVision();paintStage();}
     if(!ackOnly&&attemptLog)attemptLog.frames++;
     frameHealth?.observe(sample.rawMedia,metadata?'native':'poll',sample.rawSource);
     watchWorker(lastFrameWall);
     g.drawImage(v,0,0,WIDTH,HEIGHT);
     const pixels=g.getImageData(0,0,WIDTH,HEIGHT).data;
     gridTick(media);
     if(id!==serial)return;
     const light=glow.frame(pixels,media);
     const hot=hotspot?hotspot.frame(pixels,media):{};
     hotspotReading=hot.hint?{...hot.hint,rgb:hot.rgb,level:hot.level}:null;hotspotLevel=hot.level;
     const zones=dualTracker.frame(pixels,media);
     glowReading=light.reading?.locked?light.reading:zones.reading||light.reading;
     const weak=!selection&&(!glowReading?.locked||weakFinder.lanes.length)?weakFinder.frame(pixels,media):{};
     const fine=focus.frame(v,media,[light.hint,zones.hint,weak.hint,hot.hint],({x,y,w,h})=>{
       if(!detailContext){const target=document.createElement('canvas');target.width=WIDTH;target.height=HEIGHT;detailContext=target.getContext('2d',{willReadFrequently:true})}
       if(!detailContext)return null;
       if(!ackOnly&&attemptLog)attemptLog.detailFrames++;
       detailContext.drawImage(v,x,y,w,h,0,0,WIDTH,HEIGHT);
       return detailContext.getImageData(0,0,WIDTH,HEIGHT).data;
     });
     if(fine.reading&&(!glowReading||fine.reading.locked&&!glowReading.locked))glowReading=fine.reading;
     for(const p of [light.packet,zones.packet,fine.packet,weak.packet,hot.packet])if(p&&pendingPackets.length<16)pendingPackets.push(p);
     const preparedAt=performance.now();
     frameHealth?.beforeDecode(preparedAt-lastFrameWall);
     if(decoderWorker){
       const active=queue.offer({wall:preparedAt,media,pixels,reading:glowReading});
       if(active)dispatch(active);
     }else{
         const saved=takeResume();
         if(saved)local.screen.restore(saved,media);
         const packets=pendingPackets.splice(0);
         const start=performance.now(),gray=new Uint8Array(WIDTH*HEIGHT);
         for(let i=0;i<gray.length;i++)gray[i]=(pixels[i*4]+2*pixels[i*4+1]+pixels[i*4+2])/4;
         const result=readOpticalFrame(local,gray,media,pixels,packets);
         const mask=Uint8Array.from(local.screen.hues,value=>value<0?0:Math.floor(value/2)+1);
         handle(result,local.debugView(result),mask,performance.now()-start,local.screen.checkpoint(),glowReading);
     }
     recordFrameDrops();
   }
 }
 function nativeTick(now,metadata){
   if(id!==serial)return;
   if(!document.hidden){meter.noteNative(performance.now(),metadata);recordFrameDrops()}
   tick(now,metadata);
   if(id===serial)videoFrame=v.requestVideoFrameCallback(nativeTick);
 }
 function pollTick(now){
   tick(now);
   if(id===serial)frame=requestAnimationFrame(pollTick);
 }
 function begin(){
   if(begun||id!==serial)return;
   clearTimeout(readyTimer);readyTimer=null;begun=true;phase=ackOnly?'ackListen':'listen';status=ackOnly?20:14;render();
   if(typeof scanReticle!=='undefined')scanReticle?.start();
   if(v.requestVideoFrameCallback)videoFrame=v.requestVideoFrameCallback(nativeTick);
   frame=requestAnimationFrame(pollTick);
 }

}

async function holdScreen(id){
 try{const lock=await navigator.wakeLock?.request('screen');if(id!==serial){await lock?.release();return}wakeLock=lock}catch{}
}
const FOCUS_GRACE_MS=750;
async function prepareContinuousFocus(track,id){
 let timer,release;
 try{
   if(!track.getCapabilities?.()?.focusMode?.includes('continuous')||id!==serial)return;
   const focus=Promise.resolve(track.applyConstraints({advanced:[{focusMode:'continuous'}]})).catch(()=>{});
   if(id!==serial)return;
   const grace=new Promise(resolve=>{
     cancelFocusWait=release=resolve;
     timer=setTimeout(resolve,FOCUS_GRACE_MS);
   });
   await Promise.race([focus,grace]);
 }catch{}finally{
   if(timer!==undefined)clearTimeout(timer);
   if(cancelFocusWait===release)cancelFocusWait=null;
 }
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function start(kind){
 const moveAckFocus=kind==='ack'&&document.activeElement===$('ack');
 stop();activeKind=kind;$('diagnostics').open=false;const id=serial,source=$('source').value,screen=source==='screen',mono=source==='mono',dual=source==='dual',grid=source==='grid',display=source!=='torch',listening=kind==='receive'||kind==='ack';
 if(kind==='receive'){attemptLog=new AttemptLog(performance.now());$('attemptNote').textContent='';$('attemptText').hidden=true;$('liveAttemptNote').textContent='';$('liveAttemptText').hidden=true;$('liveAttemptText').value='';}
 if(kind==='send'){packet={data:bytes(),tag:crypto.getRandomValues(new Uint8Array(3))};completedPass=false;txBitsTail=''}
 phase='opening';status=listening||!display?23:18;render();
 if(moveAckFocus&&!document.hidden)$('go').focus({preventScroll:true});
 try{
   let track,rateSettled;
   if(listening||!display){
     const onEnded=listening?()=>{
       const active=document.activeElement;
       const restore=!document.hidden&&active&&($('viewer').contains?.(active)||$('vision').contains?.(active));
       if(kind==='receive'){pauseReceive('camera disconnected');if(restore)$('go').focus({preventScroll:true})}
       else{finishAck(41);if(restore)$('ack').focus({preventScroll:true})}
     }:null;
     ({track,rateSettled}=await openCamera(id,listening?preferredFacing(savedFacing,kind==='ack'):'environment',listening,onEnded));
     if(id!==serial)return;
   }
   if(listening){
     // An optional screen wake lock must not block an already playable camera.
     void holdScreen(id);
     // Do not queue an autofocus request behind an unsettled rate request.
     if(rateSettled)await prepareContinuousFocus(track,id);
     if(id!==serial)return;if(kind==='receive')attemptLog.mark('camera',performance.now());
   phase='arming';status=40;render();scan(id,kind==='ack');return}
   if(track&&!track.getCapabilities?.().torch)throw Error('torch');
   let torchChain=Promise.resolve();
   async function light(on,color){
     if(id!==serial)throw Error('cancel');
     if(track){
       const task=()=>track.applyConstraints({advanced:[{torch:on}]}).then(function(){},function(){throw Error('torch')});
       const run=torchChain.then(task,task); torchChain=run.catch(function(){}); await run;
     }
     else await new Promise(resolve=>requestAnimationFrame(()=>{
       if(id!==serial){resolve();return}
       const lamp=$('lamp');
       if(dual)lamp.dataset.zone=on?(color?'right':'left'):'neutral';
       else lamp.style.backgroundColor=on?(mono?'#ffffff':SCREEN_COLORS[color]):'#080808';
       lamp.classList.toggle('on',on);resolve();
     }));
   }
   if(kind==='test'){phase='test';status=27;render();await light(true);await sleep(1500);await light(false);if(id!==serial)return;stop();phase='idle';status=28;render();return}
   if(grid){
     const replying=kind==='reply',data=replying?new Uint8Array():packet.data,tag=replying?receipt:packet.tag;
     const frames=gridFrames(tag,data),canvas=$('lampGrid');
     await holdScreen(id);if(id!==serial)return;
     phase=replying?'replying':'sending';status=replying?22:18;
     txProgress={sent:0,count:frames.length,pass:1};render();
     gridDrawSymbol(canvas,null,window.devicePixelRatio||1);
     for(let pass=1;id===serial;pass++){
       // The last frame stays on screen between passes: a black flash would
       // look like a fault and buys the receiver nothing (v3 repeats whole
       // packets, so a pass boundary needs no marker).
       txBitsTail='';setText('txBits','');setText('txCount',(lang==='ko'?'준비 · ':'ready · ')+frames.length+(lang==='ko'?'프레임':' frames'));
       await sleep(GRID_DWELL*.6);
       for(let index=0;index<frames.length&&id===serial;index++){
         gridDrawSymbol(canvas,frames[index].cells,window.devicePixelRatio||1);
         txProgress={sent:index+1,count:frames.length,pass};
         paintTxLive(pass,index+1,frames.length,Math.min(data.length,index*2+2),data.length,false,frames[index].cells.map(cell=>(cell&3).toString(2).padStart(2,'0')).join(''));
         paintStage();
         await sleep(GRID_DWELL);
       }
       if(id!==serial)return;
       await sleep(140);
       if(!replying&&pass===1&&!completedPass){completedPass=true;render()}
     }
     return;
   }
   const replying=kind==='reply',data=replying?new Uint8Array():packet.data,tag=replying?receipt:packet.tag;
   const widths=dual?dualPackets(data,tag):screen?transmitScreenPackets(data,tag):[mono?monoCells(data,tag):pulses(data,tag)];
   const _sel=document.querySelector('[data-mode-btn].active')?.dataset.modeBtn; const torchMode=source==='torch'; const timing=torchMode?screenTiming('torch'):screenTiming(_sel==='turbo'?'turbo':_sel==='fast'?'fast':_sel==='stable'?'stable':(document.getElementById('stableTiming')?.checked?'stable':'normal')); turboMode=torchMode?'standard':(_sel||'standard');
   const totalMs=widths.reduce((sum,chunk)=>sum+chunk.reduce((s,w)=>s+(dual?DUAL_PERIOD:screen?timing[0]+timing[1]:mono?w[0]+w[1]:w+UNIT),500),0);
   progress='~'+Math.ceil(totalMs/1000)+(lang==='ko'?'초 / 회':' s / pass');
   await holdScreen(id);
   if(id!==serial)return;
   txProgress={sent:0,count:widths.reduce((sum,chunk)=>sum+chunk.length,0),pass:1};
   if(dual)$('lamp').dataset.zone='neutral';
   phase=replying?'replying':'sending';status=replying?22:18;render();
   // Repeat the complete preamble and frame so a late listener can synchronize.
   let previousSeconds=0;
   for(let pass=1;id===serial;pass++){
     const _sel2=document.querySelector('[data-mode-btn].active')?.dataset.modeBtn; const clock=(!screen||torchMode)?timing:(_sel2==='turbo'?screenTiming('turbo'):_sel2==='fast'?screenTiming('fast'):_sel2==='stable'?screenTiming('stable'):(document.getElementById('stableTiming')?.checked?screenTiming('stable'):screenPassTiming(data.length,pass))),passStart=performance.now();
     const passChunks=screen && pass%3===0 ? screenPackets(data,tag) : widths;
     let sent=0;const count=passChunks.reduce((sum,chunk)=>sum+chunk.length,0);
     for(let ci=0;ci<passChunks.length;ci++){
       const chunk=passChunks[ci];
       await light(false);await sleep(turboMode==='turbo'?120:500);
       for(const symbol of chunk){
         await light(true,screen||dual?symbol:0);
         await sleep(dual?DUAL_ON:screen?clock[0]:mono?symbol[0]:symbol);await light(false);
         if(id!==serial)return;
         sent++;txProgress={sent,count,pass,previousSeconds};
         const perChunk=Math.max(1,Math.round(count/passChunks.length));
         const bytesDone=mono
           ? Math.max(0,Math.min(data.length,Math.floor(sent/8)-5))
           : Math.min(data.length,ci*SCREEN_CHUNK+Math.max(0,Math.min(SCREEN_CHUNK,Math.floor((sent-ci*perChunk-42)/4))));
         const bitText=mono?String(symbol[0]===MONO_UNIT?0:1):(symbol&3).toString(2).padStart(2,'0');
         paintTxLive(pass,sent,count,bytesDone,data.length,mono,bitText);
         progress=lang==='ko'?pass+'회 · '+Math.round(100*sent/count)+'%':'pass '+pass+' · '+Math.round(100*sent/count)+'%';
         if(!replying&&sent===count&&!completedPass){completedPass=true;render()}else paintStage();
         await sleep(dual?DUAL_OFF:screen?clock[1]:mono?symbol[1]:UNIT);
       }
     }
     previousSeconds=Math.round((performance.now()-passStart)/1000);
   }
 }catch(e){
   if(id!==serial)return;
   if(typeof console!=='undefined')console.error('luma start',e);
   if(kind==='ack'){finishAck(e.name==='NotAllowedError'?24:25);return}
   if(kind==='receive')attemptLog?.finish(performance.now(),e.name==='NotAllowedError'?'permission denied':'camera unavailable');
   stop();phase=kind==='reply'?'received':'idle';status=e.message==='torch'?26:e.name==='NotAllowedError'?24:25;render()
 }
}
for(const value of ['auto','30','60','120'])$('cameraRate').add(new Option(value==='auto'?'자동 FPS':value+' fps',value));
$('cameraFacing').onchange=()=>{
 const chosen=knownFacing($('cameraFacing').value);if(!chosen)return;
 savedFacing=chosen;
 try{localStorage.setItem('lumaFacing',chosen)}catch{}
 if(phase==='listen')return start('receive');
 if(phase==='ackListen')return start('ack');
 render();
};
for(const source of ['screen','mono','dual','torch','grid'])$('source').add(new Option('',source));
$('restart').onclick=()=>{clearResume();start('receive')};
$('fsStop').onclick=()=>{if(['sending','replying'].includes(phase))$('go').onclick()};
$('exposure').onclick=async()=>{
 const note=$('exposureNote'),track=stream?.getVideoTracks?.()[0],caps=track?.getCapabilities?.()||{};
 if(!track||!caps.exposureCompensation){note.textContent=lang==='ko'?'이 브라우저는 노출 조절을 지원하지 않아요.':'Exposure control is unavailable here.';return}
 try{
   const range=caps.exposureCompensation;
   const current=Number.isFinite(track.getSettings?.().exposureCompensation)?track.getSettings().exposureCompensation:0;
   const span=Math.max(1,range.max-range.min),step=Math.max(1,Math.round(span*.12));
   const next=Math.max(range.min,current-step);
   await track.applyConstraints({advanced:[{exposureCompensation:next}]});
   note.textContent=(lang==='ko'?'노출 ':'exposure ')+next+(next<=range.min?(lang==='ko'?' (최소)':' (min)'):'');
 }catch{note.textContent=lang==='ko'?'노출을 바꿀 수 없어요.':'Could not change exposure.'}
};
$('go').onclick=()=>{
 if(phase==='paused'){start('receive');return}
 if(activeKind==='receive'&&['listen','opening','arming'].includes(phase)){pauseReceive();return}
 if(phase==='received'){start('receive');return}
 if(phase==='replying'){stop();phase='received';status=17;render();$('received').focus();return}
 if(ackInFlight()){finishAck();return}
 if(phase==='sending'&&completedPass){stop();phase='sent';status=20;render();return}
 if(phase!=='idle'){idle();return}
 start(receive?'receive':'send')
};
$('ack').onclick=()=>start(phase==='received'?'reply':'ack');
$('copy').onclick=async()=>{
 const current=message;
 try{await navigator.clipboard.writeText(current);if(message===current)$('copyNote').textContent=lang==='ko'?'복사했어요.':'Copied.'}
 catch{if(message===current)$('copyNote').textContent=lang==='ko'?'메시지를 길게 눌러 복사하세요.':'Select the message to copy it.'}
};
$('copyAttempt').onclick=async()=>{
 const current=attemptLog;if(!current?.last)return;
 const report=current.report(appVersion);
 try{await navigator.clipboard.writeText(report);if(attemptLog===current)$('attemptNote').textContent=lang==='ko'?'진단을 복사했어요.':'Report copied.'}
 catch{if(attemptLog!==current)return;const field=$('attemptText');field.value=report;field.hidden=false;field.focus();field.select();
 $('attemptNote').textContent=lang==='ko'?'아래 진단 내용을 길게 눌러 복사하세요.':'Select and copy the report below.'}
};
$('copyLiveAttempt').onclick=async()=>{
 const current=attemptLog;
 const stillLive=()=>current===attemptLog&&!current?.last&&receive&&phase==='listen'&&$('diagnostics').open;
 if(!current||!stillLive())return;
 const report=current.report(appVersion,performance.now()),note=$('liveAttemptNote'),field=$('liveAttemptText');
 note.textContent='';field.hidden=true;field.value='';
 try{
   await navigator.clipboard.writeText(report);
   if(stillLive())note.textContent=lang==='ko'?'그 시점의 진단을 복사했어요. 수신은 계속돼요.':'Snapshot copied. Listening continues.';
 }catch{
   if(!stillLive())return;
   field.value=report;field.hidden=false;field.focus({preventScroll:true});field.select();field.scrollIntoView({block:'center',behavior:'instant'});
   note.textContent=lang==='ko'?'아래 내용을 복사하세요. 수신은 계속돼요.':'Copy the snapshot below. Listening continues.';
 }
};
$('test').onclick=()=>start('test');$('source').onchange=()=>{status=phase==='received'?17:null;render()};
$('msg').oninput=()=>{status=null;render()};$('tx').onclick=()=>switchMode(false);$('rx').onclick=()=>switchMode(true);
$('lang').onclick=()=>{lang=lang==='ko'?'en':'ko';localStorage.lumaLang=lang;$('copyNote').textContent='';render()};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&!['idle','received','confirmed','sent','paused'].includes(phase)){if(activeKind==='receive')pauseReceive('page hidden');else if(activeKind==='reply'){stop();phase='received';status=17;render()}else if(ackInFlight())finishAck();else idle()}});window.addEventListener('pagehide',stop);render();

// ---- viewfinder geometry -------------------------------------------------
// A phone's rear camera often delivers a portrait frame (e.g. 480x640). The
// viewer used to keep a flat 4:3 box, so object-fit cropped the lower half
// away. Here the viewer takes the video's real aspect ratio in portrait and
// the scan overlay is pinned to the contained video rectangle, which is the
// exact same rectangle capture.js samples (videoBounds), so the guide box and
// the ROI line up 1:1 with what the camera actually sees.
let lastFit='';
function fitViewerOverlay(){
  const viewer=$('viewer'),video=document.querySelector('video');
  if(!viewer||!video||viewer.hidden||typeof viewer.querySelector!=='function')return;
  const overlay=viewer.querySelector('.scan-overlay');
  if(!overlay)return;
  const vw=video.videoWidth||0,vh=video.videoHeight||0,w=viewer.clientWidth,h=viewer.clientHeight;
  if(!vw||!vh||!w||!h)return;
  if(window.matchMedia?.('(orientation:portrait)').matches){
    const ratio=vw+' / '+vh;
    if(viewer.style.aspectRatio!==ratio){viewer.style.aspectRatio=ratio;return}
  }else if(viewer.style.aspectRatio){viewer.style.aspectRatio='';return}
  const scale=Math.min(w/vw,h/vh),dw=Math.max(1,Math.round(vw*scale)),dh=Math.max(1,Math.round(vh*scale));
  const key=[w,h,dw,dh].join(',');
  if(key===lastFit)return;
  lastFit=key;
  overlay.style.right='auto';overlay.style.bottom='auto';
  overlay.style.left=Math.round((w-dw)/2)+'px';overlay.style.top=Math.round((h-dh)/2)+'px';
  overlay.style.width=dw+'px';overlay.style.height=dh+'px';
}
const viewEl=$('viewer'),videoEl=document.querySelector('video');
if(typeof videoEl?.addEventListener==='function'){
  videoEl.addEventListener('loadedmetadata',()=>{lastFit='';fitViewerOverlay()});
  videoEl.addEventListener('resize',()=>{lastFit='';fitViewerOverlay()});
}
window.addEventListener('resize',()=>{lastFit='';fitViewerOverlay()});
window.addEventListener('orientationchange',()=>setTimeout(()=>{lastFit='';fitViewerOverlay()},150));
document.addEventListener('fullscreenchange',()=>setTimeout(()=>{lastFit='';fitViewerOverlay()},60));
if(typeof ResizeObserver==='function'&&viewEl)new ResizeObserver(fitViewerOverlay).observe(viewEl);
fitViewerOverlay();