class ReceptionFeedback {
  constructor(){this.failures=0;this.retryUntil=0;this.activeUntil=0;this.reading=null}
  update(frame,now){
    const failures=frame.failures||0;
    if(failures>this.failures)this.retryUntil=now+1400;
    this.failures=Math.max(this.failures,failures);
    if(frame.activity||frame.sync>0)this.activeUntil=now+450;
    const packetTotal=frame.packetTotal||0,packetBytes=frame.packetBytes||0;
    const checking=packetTotal>0&&packetBytes>=packetTotal;
    const state=frame.reacquiring?'reacquiring':frame.locked?(checking?'checking':'reading'):frame.period?'clocked':now<this.retryUntil?'retry':now<this.activeUntil?'aligning':frame.bytes>0?'waiting':'searching';
    this.reading={state,verified:frame.bytes||0,total:frame.total||0,packetBytes,packetTotal,failures:this.failures};
    return this.reading;
  }
}
function receptionText(reading,lang){
  const ko=lang==='ko';
  const labels={
    searching:ko?['점멸을 찾는 중','상대 기기의 빛을 카메라에 비추세요.']:['Looking for pulses','Point the camera at the other device’s light.'],
    clocked:ko?['점멸 주기 확인','메시지 시작 신호를 기다리고 있어요.']:['Pulse timing acquired','Waiting for the message header.'],
    aligning:ko?['신호 맞추는 중','색과 점멸 순서를 확인하고 있어요.']:['Matching the signal','Checking its colors and pulse sequence.'],
    waiting:ko?['다음 조각을 기다리는 중','확인된 부분을 유지하고 있어요.']:['Waiting for the next part','Verified parts are kept.'],
    reading:ko?['메시지 읽는 중',(reading.verified?'다음 조각을 읽고 있어요. 빛이 보이게 유지하세요.':'아직 확인된 메시지는 없어요. 빛이 보이게 유지하세요.')]:['Reading the message',reading.verified?'Reading the next part. Keep the light in view.':'Not yet verified. Keep the light in view.'],
    checking:ko?['메시지 검증 중','오류 검사나 복구가 끝나면 메시지가 표시돼요.']:['Checking the message','The message appears after validation or repair.'],
    reacquiring:ko?['빛을 다시 찾는 중','같은 광원을 다시 추적하고 있어요.']:['Finding the light again','Reacquiring the same source.'],
    retry:ko?['신호를 다시 맞추는 중','확인된 부분은 유지하고 이어받아요.']:['Matching the signal again','Verified parts are kept for the next pass.']
  };
  const [title,hint]=labels[reading.state]||labels.searching;
  const parts=[];
  if(reading.verified)parts.push(ko?'확인됨 '+reading.verified+(reading.total?' / '+reading.total:'')+' B':'Verified '+reading.verified+(reading.total?' / '+reading.total:'')+' B');
  return {title,hint,meta:parts.join(' · ')};
}

class ReceiveMemory {
  constructor(ttl=180000){this.ttl=ttl;this.record=null}
  save(checkpoint,now){
    if(!checkpoint)return false;
    const key=checkpoint.tag.join('.')+':'+checkpoint.total+':'+checkpoint.stamp;
    if(this.record?.key===key)return false;
    this.record={key,checkpoint:JSON.parse(JSON.stringify(checkpoint)),expires:now+this.ttl};
    return true;
  }
  get(now){return this.record&&now<this.record.expires?this.record.checkpoint:null}
  clear(){this.record=null}
}

class AttemptLog {
  constructor(start){this.start=start;this.last=null;this.stages={};this.failures=0;this.frames=0;this.analyzed=0;this.configured=null;this.skipped=0;this.callbackGaps=0;this.workerDrops=0;this.detailFrames=0;this.focusStates=new Set()}
  mark(stage,now,failures=0){
    if(!['camera','signal','cadence','packet','verified'].includes(stage))return;
    this.stages[stage]??=Math.max(0,Math.round(now-this.start));
    this.failures=Math.max(this.failures,failures);
  }
  finish(now,outcome){this.last??={elapsed:Math.max(0,Math.round(now-this.start)),outcome}}
  report(version){
    if(!this.last)return '';
    const ordered=['camera','signal','cadence','packet','verified'];
    const furthest=ordered.filter(stage=>stage in this.stages).at(-1)||'opening';
    const health=this.frameHealth;
    const h=health?.summary(),ms=value=>value==null?'n/a':value+'ms';
    const timing=h?[
      'Usable timestamps by path: callback='+h.native+' · polling='+h.poll+' · repeated/non-monotonic excluded='+health.invalidClock+' · over 2s excluded='+health.longGaps,
      'Media gaps (recent): p50='+ms(h.mediaGapP50)+' · p95='+ms(h.mediaGapP95)+' · max='+ms(h.mediaGapMax),
      'Processing (recent p95): preparation='+ms(health.preparationP95())+' · decoder='+ms(h.processingP95)+' · queue='+ms(h.queueP95)
    ]:[];
    const native=this.captureMeter?['Compositor gap accounting: unobserved='+(this.captureMeter.nativeCompared?this.callbackGaps:'n/a')+', usable intervals='+this.captureMeter.nativeCompared+', censored segments='+this.captureMeter.nativeBreaks]:[];
    return ['Luma Link '+version,'Outcome: '+this.last.outcome+' · furthest: '+furthest+' · '+this.last.elapsed+' ms',
      'Stages (ms): '+(ordered.filter(stage=>stage in this.stages).map(stage=>stage+'='+this.stages[stage]).join(', ')||'none'),
      'Frames: sampled='+this.frames+', decoded='+this.analyzed+', last configured FPS='+(this.configured??'unknown'),
      'Worker-buffer discards='+this.workerDrops,
      ...native,...timing,
      'Focus: '+([...this.focusStates].join(' → ')||'none')+' · detail frames='+this.detailFrames,
      'Invalid packet attempts: '+this.failures].join('\n');
  }
}
