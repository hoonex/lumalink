class ReceptionFeedback {
  constructor(){this.failures=0;this.retryUntil=0;this.activeUntil=0;this.reading=null}
  update(frame,now){
    const failures=frame.failures||0;
    if(failures>this.failures)this.retryUntil=now+1400;
    this.failures=Math.max(this.failures,failures);
    if(frame.activity||frame.sync>0)this.activeUntil=now+450;
    const packetTotal=frame.packetTotal||0,packetBytes=frame.packetBytes||0;
    const checking=packetTotal>0&&packetBytes>=packetTotal;
    // Legacy pulse readers report raw header/frame bytes with no validated total.
    const total=Number.isInteger(frame.total)&&frame.total>0?frame.total:0;
    const verified=total&&Number.isInteger(frame.bytes)&&frame.bytes>0&&frame.bytes<=total?frame.bytes:0;
    const state=frame.reacquiring?'reacquiring':frame.locked?(checking?'checking':'reading'):frame.period?'clocked':now<this.retryUntil?'retry':now<this.activeUntil?'aligning':verified>0?'waiting':'searching';
    this.reading={state,verified,total,packetBytes,packetTotal,failures:this.failures};
    return this.reading;
  }
}
function receptionText(reading,lang){
  const ko=lang==='ko';
  const labels={
    searching:ko?['점멸을 찾는 중','카메라 화면 안에 점멸하는 부분을 맞춰 주세요.']:['Looking for pulses','Bring the flashing area into the camera view.'],
    clocked:ko?['점멸 간격 확인됨','송신을 켜 둔 채 다음 반복을 기다려 주세요.']:['Pulse timing acquired','Leave the sender running for the next repeat.'],
    aligning:ko?['빛 변화 감지','받는 기기를 잠시 가만히 잡아 주세요.']:['Light changes detected','Hold the receiving device steady for a moment.'],
    waiting:ko?['다음 조각을 기다리는 중','송신을 켜 둔 채 기다려 주세요.']:['Waiting for the next part','Leave the sender running.'],
    reading:ko?['메시지 읽는 중',(reading.verified?'다음 조각을 읽고 있어요. 빛이 보이게 유지하세요.':'아직 확인된 메시지는 없어요. 빛이 보이게 유지하세요.')]:['Reading the message',reading.verified?'Reading the next part. Keep the light in view.':'Not yet verified. Keep the light in view.'],
    checking:ko?['메시지 검증 중','오류 검사나 복구가 끝나면 메시지가 표시돼요.']:['Checking the message','The message appears after validation or repair.'],
    reacquiring:ko?['빛을 다시 찾는 중','점멸하는 부분을 다시 카메라 화면 안에 맞춰 주세요.']:['Finding the light again','Bring the flashing area back into the camera view.'],
    retry:ko?['조각을 확인하지 못했어요','송신을 켜 둔 채 다음 반복을 기다려 주세요.']:['Couldn’t verify this part','Leave the sender running for the next repeat.']
  };
  const [title,hint]=labels[reading.state]||labels.searching;
  const parts=[];
  if(reading.verified)parts.push(ko?'확인됨 '+reading.verified+(reading.total?' / '+reading.total:'')+' B':'Verified '+reading.verified+(reading.total?' / '+reading.total:'')+' B');
  return {title,hint,meta:parts.join(' · ')};
}

// A validated data packet is not a delivery receipt, and a receipt
// must match the full tag rather than just a prefix.
function receiptStatus(frame,tag){
  const received=frame.receipt;
  if(frame.message!==''||!tag?.length||received?.length!==tag.length||
     !Array.isArray(received)&&!(received instanceof Uint8Array))return 'ignored';
  for(let i=0;i<tag.length;i++)if(!Number.isInteger(received[i])||received[i]<0||received[i]>255)return 'ignored';
  for(let i=0;i<tag.length;i++)if(received[i]!==tag[i])return 'different';
  return 'confirmed';
}
function receiptText(reading,lang,mismatch){
  const ko=lang==='ko';
  if(mismatch)return {title:ko?'다른 메시지의 확인 신호예요.':'Receipt belongs to a different message.',hint:ko?'상대 기기에서 이 메시지의 확인 신호를 다시 보내 주세요.':'Ask the other device to send the receipt for this message.'};
  const readingSignal=['reading','checking','clocked'].includes(reading.state);
  return {title:readingSignal?(ko?'확인 신호 읽는 중':'Reading a receipt'):(ko?'확인 신호를 기다리는 중':'Waiting for a receipt'),
    hint:ko?'상대 화면의 확인 신호를 카메라에 비추세요.':'Point the camera at the other device’s flashing receipt.'};
}

class ReceiveMemory {
  constructor(ttl=180000){this.ttl=ttl;this.record=null}
  save(checkpoint,now){
    if(!checkpoint)return false;
    const key=checkpoint.tag.join('.')+':'+checkpoint.total+':'+checkpoint.stamp+':'+checkpoint.seen.join('');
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
  observePartial(checkpoint){
    if(this.last||checkpoint?.version!==1||!Number.isInteger(checkpoint.total)||checkpoint.total<2||checkpoint.total>64
      ||!Array.isArray(checkpoint.seen)||checkpoint.seen.length!==checkpoint.total)return;
    let verified=0;
    for(const bit of checkpoint.seen){
      if(bit!==0&&bit!==1)return;
      verified+=bit;
    }
    if(verified>0&&verified<checkpoint.total&&verified>(this.partial?.verified||0)){
      // Retain counts only, never any of the checkpoint's data, tag or timestamp.
      this.partial={verified,total:checkpoint.total};
    }
  }
  finish(now,outcome){this.last??={elapsed:Math.max(0,Math.round(now-this.start)),outcome}}
  report(version,snapshotAt){
    const end=this.last??(Number.isFinite(snapshotAt)
      ?{elapsed:Math.max(0,Math.round(snapshotAt-this.start)),outcome:null}:null);
    if(!end)return '';
    const ordered=['camera','signal','cadence','packet','verified'];
    const furthest=ordered.filter(stage=>stage in this.stages).at(-1)||'opening';
    const health=this.frameHealth;
    const h=health?.summary(),ms=value=>value==null?'n/a':value+'ms';
    const evidence=health?.timestampEvidence?.summary();
    const timing=h?[
      ...(evidence?[
        'Accepted timestamp sources: native metadata='+evidence.metadata+' · polling='+evidence.poll+' · callback using currentTime='+evidence.fallback,
        'Timestamp boundaries (not dropped frames): zero='+evidence.zero+' · reset to zero='+evidence.zeroReset+' · repeated='+evidence.repeated+' · backward='+evidence.backward+' · invalid='+evidence.invalid+' · source switches='+evidence.switches+' · over 2s='+evidence.over2s,
        'Media gaps (recent same-source intervals='+evidence.intervals+'): p50='+ms(evidence.mediaGapP50)+' · p95='+ms(evidence.mediaGapP95)+' · max='+ms(evidence.mediaGapMax)
      ]:[
        'Usable timestamps by path: callback='+h.native+' · polling='+h.poll+' · repeated/non-monotonic excluded='+health.invalidClock+' · over 2s excluded='+health.longGaps,
        'Media gaps (recent): p50='+ms(h.mediaGapP50)+' · p95='+ms(h.mediaGapP95)+' · max='+ms(h.mediaGapMax)
      ]),
      'Processing (recent p95): preparation='+ms(health.preparationP95())+' · decoder='+ms(h.processingP95)+' · queue='+ms(h.queueP95)
    ]:[];
    const native=this.captureMeter?['Compositor gap accounting: unobserved='+(this.captureMeter.nativeCompared?this.callbackGaps:'n/a')+', usable intervals='+this.captureMeter.nativeCompared+', censored segments='+this.captureMeter.nativeBreaks]:[];
    return ['Luma Link '+version,(end.outcome?'Outcome: '+end.outcome:'Snapshot: receiving')+' · furthest: '+furthest+' · '+end.elapsed+' ms',
      'Stages (ms): '+(ordered.filter(stage=>stage in this.stages).map(stage=>stage+'='+this.stages[stage]).join(', ')||'none'),
      'Frames: sampled='+this.frames+', decoded='+this.analyzed+', last configured FPS='+(this.configured??'unknown'),
      'Worker-buffer discards='+this.workerDrops,
      ...(this.workerTimeouts?['Worker timeouts prompting local fallback='+this.workerTimeouts]:[]),
      ...native,...timing,
      'Focus: '+([...this.focusStates].join(' → ')||'none')+' · detail frames='+this.detailFrames,
      'Partial assembly (validated, includes resumed): '+(this.partial?this.partial.verified+'/'+this.partial.total+' B':'none observed'),
      'Invalid packet attempts: '+this.failures].join('\n');
  }
}
