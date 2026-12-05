class CaptureClock {
  constructor(now=0) {
    this.lastNative=now;this.polling=false;this.key=null;this.last=null;this.nativeCount=null;
  }
  sample(video,metadata,now) {
    const quality=video.getVideoPlaybackQuality?.();
    const counted=Number.isFinite(quality?.totalVideoFrames)&&quality.totalVideoFrames>0;
    const shown=counted?quality.totalVideoFrames-(quality.droppedVideoFrames||0):null;
    if(metadata)this.lastNative=now;
    if(!metadata&&video.requestVideoFrameCallback&&!this.polling){
      if(now-this.lastNative<250||!counted)return null;
      this.polling=true;
    }
    const key=counted?'q'+shown:metadata?'v'+metadata.presentedFrames:'t'+video.currentTime;
    const counter=metadata?.presentedFrames;
    const distinctNative=Number.isFinite(counter)&&this.nativeCount!==counter;
    if(Number.isFinite(counter))this.nativeCount=counter;
    // Some browsers update playback quality counters later than the callback.
    // Use the native frame identity within a native run; still deduplicate the
    // first frame after switching back from polling.
    if(key===this.key&&!(distinctNative&&this.last?.native))return null;
    // Callback timestamps describe the image, not when JS finished drawing it.
    const raw=(metadata?.mediaTime??video.currentTime)*1000;
    if(!Number.isFinite(raw))return null;
    const last=this.last;
    const media=last&&raw<=last.media?last.media+Math.max(1,now-last.wall):raw;
    this.key=key;this.last={media,wall:now,native:!!metadata};
    return {media,rawMedia:raw,rawSource:metadata?(metadata.mediaTime==null?'fallback':'metadata'):'poll',presented:counted?quality.totalVideoFrames:metadata?.presentedFrames};
  }
}

// One in flight and one replaceable, not a growing backlog of old frames.
class LatestFrame {
  constructor(maxAge=140){this.maxAge=maxAge;this.busy=false;this.pending=null;this.replaced=0}
  offer(frame){
    if(!this.busy){this.busy=true;return frame}
    if(this.pending)this.replaced++;
    this.pending=frame;return null;
  }
  complete(now){
    const frame=this.pending;this.pending=null;
    if(frame&&now-frame.wall<=this.maxAge)return frame;
    if(frame)this.replaced++;
    this.busy=false;return null;
  }
  discard(){
    if(this.pending)this.replaced++;
    this.pending=null;
  }
}

function cameraFramesStalled(now,lastFrame){return now-lastFrame>=2500}

class CaptureMeter {
  constructor() {
    this.input = [];
    this.processed = [];
    this.native = [];
    this.nativeBreaks=0;this.nativeCompared=0;
    this.callbackGaps = 0;
    this.workerDrops = 0;
    this.processingMs = 0;
  }
  observe(wall) {
    this.input.push(wall);
    while (this.input.length > 1 && wall - this.input[0] > 1500) this.input.shift();
  }
  // Playback-quality counters include a different population of frames.
  // Use only the compositor callback's own count and presentation clock.
  noteNative(wall,metadata) {
    const count=metadata?.presentedFrames,time=metadata?.presentationTime;
    const prior=this.native.at(-1);
    if(!Number.isSafeInteger(count)||count<0||!Number.isFinite(time)||time<0){
      if(prior){this.native.length=0;this.nativeBreaks++}
      return;
    }
    if(prior&&(count<prior.count||wall-prior.wall>2000||time-prior.time>2000||
               time<prior.time||count!==prior.count&&time===prior.time)){
      this.native.length=0;this.nativeBreaks++;
    }else if(prior){
      if(count===prior.count)return;
      this.nativeCompared++;this.callbackGaps+=count-prior.count-1;
    }
    this.native.push({wall,time,count});
    while(this.native.length>1&&wall-this.native[0].wall>1500)this.native.shift();
  }
  get skipped(){return this.callbackGaps+this.workerDrops}
  complete(wall, processingMs) {
    this.processed.push(wall);
    while (this.processed.length > 1 && wall - this.processed[0] > 1500) this.processed.shift();
    this.processingMs = this.processingMs * 0.8 + processingMs * 0.2;
  }
  values(wall) {
    const first = this.input[0], last = this.input.at(-1);
    const nativeFirst=this.native[0],nativeLast=this.native.at(-1);
    let inputFps=0, analysisFps=0, presentationFps=null;
    if(last>first&&wall-last<=1800)inputFps=(this.input.length-1)*1000/(last-first);
    if(nativeLast&&nativeLast.time>nativeFirst.time&&wall-nativeLast.wall<=1800){
      presentationFps=(nativeLast.count-nativeFirst.count)*1000/(nativeLast.time-nativeFirst.time);
    }
    if (this.processed.length > 1 && wall-this.processed.at(-1)<=1800) {
      analysisFps = (this.processed.length - 1) * 1000 /
        Math.max(1, this.processed.at(-1) - this.processed[0]);
    }
    return {inputFps, presentationFps, analysisFps, skipped:this.skipped, processingMs:this.processingMs};
  }
}
// Only compare adjacent accepted timestamps from the same browser source.
class TimestampEvidence {
  constructor(limit){
    this.limit=limit;this.last=null;this.source=null;this.gaps=[];
    this.metadata=0;this.poll=0;this.fallback=0;this.zero=0;this.invalid=0;
    this.repeated=0;this.backward=0;this.zeroReset=0;this.switches=0;this.over2s=0;
  }
  observe(raw,source){
    if(source!=='metadata'&&source!=='poll'&&source!=='fallback'){
      this.invalid++;this.last=null;this.source=null;return;
    }
    if(this.source!==null&&source!==this.source){this.switches++;this.last=null}
    this.source=source;this[source]++;
    if(!Number.isFinite(raw)||raw<0){this.invalid++;this.last=null;return}
    if(raw===0){this.zero++;if(this.last!==null)this.zeroReset++;this.last=null;return}
    if(this.last!==null){
      const gap=raw-this.last;
      if(gap<=0){if(gap===0)this.repeated++;else this.backward++;this.last=null;return}
      if(gap>2000)this.over2s++;
      else{this.gaps.push(gap);if(this.gaps.length>this.limit)this.gaps.shift()}
    }
    this.last=raw;
  }
  summary(){
    const ordered=this.gaps.slice().sort((a,b)=>a-b),q=p=>ordered.length?Math.round(ordered[Math.ceil(ordered.length*p)-1]):null;
    const {metadata,poll,fallback,zero,invalid,repeated,backward,zeroReset,switches,over2s}=this;
    return {metadata,poll,fallback,zero,invalid,repeated,backward,zeroReset,switches,over2s,
      intervals:ordered.length,mediaGapP50:q(.5),mediaGapP95:q(.95),mediaGapMax:q(1)};
  }
}
// Bounded report-only measurements. These are browser observations, not
// measurements of frames emitted by the phone sensor.
class FrameHealth {
  constructor(limit=256,bySource=false){
    this.limit=Number.isInteger(limit)?Math.max(1,Math.min(limit,1024)):256;
    this.frames=0;this.native=0;this.poll=0;this.previous=null;this.invalidClock=0;this.longGaps=0;
    this.gaps=[];this.processing=[];this.queue=[];this.preprocess=[];
    this.timestampEvidence=bySource?new TimestampEvidence(this.limit):null;
  }
  push(values,value){
    if(!Number.isFinite(value)||value<0)return;
    values.push(value);
    if(values.length>this.limit)values.shift();
  }
  observe(media,source='native',rawSource){
    if(this.timestampEvidence){this.timestampEvidence.observe(media,rawSource);return}
    if(!Number.isFinite(media)||media<0||this.previous!==null&&media<=this.previous){
      this.invalidClock++;return;
    }
    if(this.previous!==null){
      const gap=media-this.previous;
      if(gap<=2000)this.push(this.gaps,gap);else this.longGaps++;
    }
    this.previous=media;this.frames++;
    if(source==='poll')this.poll++;else this.native++;
  }
  beforeDecode(preprocessMs){this.push(this.preprocess,preprocessMs)}
  complete(processingMs,queueMs=0){
    this.push(this.processing,processingMs);this.push(this.queue,queueMs);
  }
  quantile(values,fraction){
    if(!values.length)return null;
    const sorted=values.slice().sort((a,b)=>a-b);
    return Math.round(sorted[Math.ceil(sorted.length*fraction)-1]);
  }
  summary(){
    return {frames:this.frames,native:this.native,poll:this.poll,
      mediaGapP50:this.quantile(this.gaps,.50),mediaGapP95:this.quantile(this.gaps,.95),mediaGapMax:this.quantile(this.gaps,1),
      processingP95:this.quantile(this.processing,.95),queueP95:this.quantile(this.queue,.95)};
  }
  preparationP95(){return this.quantile(this.preprocess,.95)}
}

function videoBounds(width, height, videoWidth, videoHeight) {
  const scale = Math.min(width / Math.max(1,videoWidth), height / Math.max(1,videoHeight));
  const w = videoWidth * scale, h = videoHeight * scale;
  return {x:(width-w)/2,y:(height-h)/2,w,h};
}
function videoPoint(clientX, clientY, rect, videoWidth, videoHeight) {
  const box = videoBounds(rect.width, rect.height, videoWidth, videoHeight);
  const x = (clientX - rect.left - box.x) / box.w;
  const y = (clientY - rect.top - box.y) / box.h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? {x,y} : null;
}
function detailCrop(point, videoWidth, videoHeight, scale=.38) {
  if (!point || videoWidth < WIDTH*2 || videoHeight < HEIGHT*2) return null;
  const w=Math.min(videoWidth,Math.max(WIDTH,Math.round(videoWidth*scale)));
  const h=Math.min(videoHeight,Math.max(HEIGHT,Math.round(videoHeight*scale)));
  const cap=(value,max)=>Math.max(0,Math.min(max,value));
  return {x:cap(Math.round(point.x*videoWidth-w/2),videoWidth-w),
    y:cap(Math.round(point.y*videoHeight-h/2),videoHeight-h),w,h};
}
// Labels describe the path that is actually available on this frame,
// not a focus target that might be too small for native detail sampling.
function analysisScope(debug){
  if(debug.region)return debug.region.radius>.23?'expanded':'selected';
  if(debug.focus&&debug.focusPhase==='widening')return 'widening';
  if(debug.focus&&debug.focusPhase==='tracking')return 'detail';
  return 'wide';
}
function analysisScopeText(scope,lang,short=false){
  const labels={
    wide:[['전체 화면 탐색','Full-frame search'],['전체 화면','Full frame']],
    detail:[['전체 + 정밀 영역 분석','Full frame + detail'],['정밀 영역','Detail area']],
    widening:[['정밀 영역을 넓혀 다시 탐색','Widening detail search'],['정밀 범위 확장','Widening detail']],
    selected:[['선택한 주변 분석','Analyzing selected area'],['선택 영역','Selected area']],
    expanded:[['선택 영역을 넓혀 다시 탐색','Widening selected area'],['선택 범위 확장','Widening selection']]
  };
  return (labels[scope]||labels.wide)[short?1:0][lang==='ko'?0:1];
}
class AnalysisView {
  constructor(canvas, trace) {
    this.canvas = canvas;
    this.trace = trace;
    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = WIDTH; this.maskCanvas.height = HEIGHT;
    this.maskContext = this.maskCanvas.getContext('2d');
    this.history = [];
    this.maskImage = this.maskContext.createImageData(WIDTH,HEIGHT);
    this.lastMaskAt = -Infinity;
  }
  draw(video, debug, mask, showMask, lang, now) {
    const c = this.canvas, width = c.clientWidth, height = c.clientHeight;
    const ratio = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(width*ratio) || c.height !== Math.round(height*ratio)) {
      c.width = Math.round(width*ratio); c.height = Math.round(height*ratio);
    }
    const ctx = c.getContext('2d');
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
    const box = videoBounds(width,height,video.videoWidth,video.videoHeight);
    if (!box.w || !box.h) return;
    const point = (x,y) => [box.x+x*box.w,box.y+y*box.h];
    if (showMask && mask) {
      const pixels = this.maskImage;
      if(now-this.lastMaskAt>65){
      this.lastMaskAt=now;pixels.data.fill(0);
      const palette = [[255,75,100],[100,255,150],[100,140,255],[245,100,255]];
      for(let index=0;index<mask.length;index++) {
        if (!mask[index]) continue;
        const color = palette[(mask[index]-1)%4];
        const pixel=index*4;pixels.data[pixel]=color[0];pixels.data[pixel+1]=color[1];pixels.data[pixel+2]=color[2];pixels.data[pixel+3]=50;
      }
      this.maskContext.putImageData(pixels,0,0);
      }
      ctx.imageSmoothingEnabled=false;
      ctx.drawImage(this.maskCanvas,box.x,box.y,box.w,box.h);
      ctx.lineWidth=1;ctx.strokeStyle='#d19aff99';
      for(const region of debug.blobs || []) {
        const [x,y] = point(region.x,region.y);
        ctx.strokeRect(x,y,region.w*box.w,region.h*box.h);
      }
    }
    ctx.lineWidth=1.5;ctx.strokeStyle='#ffffffaa';ctx.setLineDash([5,5]);
    if (debug.region) {
      const region=debug.region,[x,y]=point(region.x,region.y);
      ctx.beginPath();ctx.ellipse(x,y,region.radius*box.w,region.radius*box.h,0,0,Math.PI*2);ctx.stroke();
    } else ctx.strokeRect(box.x+2,box.y+2,box.w-4,box.h-4);
    ctx.setLineDash([]);
    if(debug.focus && debug.focusPhase!=='manual'){
      const f=debug.focus,[x,y]=point(f.x,f.y);
      ctx.setLineDash(debug.focusPhase==='widening'?[6,5]:[]);
      ctx.lineWidth=2;ctx.strokeStyle='#b5a8ffcc';
      ctx.strokeRect(x+1,y+1,Math.max(0,f.w*box.w-2),Math.max(0,f.h*box.h-2));
      ctx.setLineDash([]);
    }
    ctx.font='14px system-ui';ctx.fillStyle='#fff';
    const text=analysisScopeText(analysisScope(debug),lang,true);
    const scopeWidth=ctx.measureText(text).width+16;
    // Anchor "detail area" to the guide frame it describes (top-left inside
    // the dashed rectangle) instead of the video corner or a detection box:
    // the old free-floating chip could land on top of the target label.
    let scopeX=box.x+7,scopeY=box.y+7;
    const frameEl=this.canvas.parentElement?.querySelector('.scan-frame');
    if(frameEl){
      const fr=frameEl.getBoundingClientRect(),cr=this.canvas.getBoundingClientRect();
      scopeX=Math.max(box.x+7,Math.min(fr.left-cr.left+7,box.x+box.w-scopeWidth-7));
      scopeY=Math.max(box.y+7,fr.top-cr.top+7);
    }
    const hits=(ax,ay,aw,ah,bx,by,bw,bh)=>ax<bx+bw&&bx<ax+aw&&ay<by+bh&&by<ay+ah;
    ctx.fillStyle='#141322b8';ctx.fillRect(scopeX,scopeY,scopeWidth,25);
    ctx.fillStyle='#fff';ctx.fillText(text,scopeX+8,scopeY+18);
    const target = debug.target;
    if (target) {
      const [x,y]=point(target.x,target.y);
      const targetW=Math.max(8,target.w*box.w),targetH=Math.max(8,target.h*box.h);
      const color=target.locked&&!target.reacquiring?'#b5a8ff':'#ffcd8d';
      ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.setLineDash(target.seen?[]:[4,4]);
      ctx.strokeRect(x,y,targetW,targetH);
      ctx.setLineDash([]);
      const label=lang==='ko'?(target.reacquiring?'재탐색':target.locked?'수신 중':'광원 후보'):(target.reacquiring?'Reacquiring':target.locked?'Receiving':'Candidate');
      const labelWidth=ctx.measureText(label).width+12,labelHeight=23;
      // Prefer the top-left corner of the box itself (inside); when the box is
      // too small, sit under it, then above it, and never over the scope chip.
      let labelX,labelY;
      if(targetW>=labelWidth+8&&targetH>=labelHeight+6){labelX=x+4;labelY=y+4;}
      else{
        labelX=Math.max(box.x,Math.min(x,box.x+box.w-labelWidth));
        const below=y+targetH+2;
        labelY=below+labelHeight<=box.y+box.h?below:Math.max(box.y,y-labelHeight-2);
      }
      if(hits(labelX,labelY,labelWidth,labelHeight,scopeX,scopeY,scopeWidth,25)){
        if(scopeX+scopeWidth+4+labelWidth<=box.x+box.w)labelX=scopeX+scopeWidth+4;
        else if(scopeY+25+3+labelHeight<=box.y+box.h)labelY=scopeY+28;
        else labelY=Math.max(box.y,scopeY-labelHeight-3);
      }
      ctx.fillStyle='#141322d0';ctx.fillRect(labelX,labelY,labelWidth,labelHeight);
      ctx.fillStyle=color;ctx.fillText(label,labelX+6,labelY+17);
      if(target.rgb) {
        this.history.push({time:now,rgb:target.rgb});
        while(this.history.length>1 && now-this.history[0].time>4000)this.history.shift();
      }
    }
    if (debug.grid && debug.grid.t) {
      const t=debug.grid.t, at=(mx,my)=>point(t.ox+t.ux*(mx-3.5)+t.vx*(my-3.5),t.oy+t.uy*(mx-3.5)+t.vy*(my-3.5));
      const quad=[at(0,0),at(18,0),at(18,18),at(0,18)];
      ctx.setLineDash([]);
      const outline=()=>{ctx.beginPath();ctx.moveTo(quad[0][0],quad[0][1]);
        for(let corner=1;corner<4;corner++)ctx.lineTo(quad[corner][0],quad[corner][1]);
        ctx.closePath();ctx.stroke()};
      ctx.lineWidth=4;ctx.strokeStyle='#000000aa';outline();
      ctx.lineWidth=2;ctx.strokeStyle=debug.grid.locked?'#5ef08a':'#ffcf6b';outline();
      ctx.lineWidth=1;ctx.strokeStyle='#00000055';ctx.beginPath();
      for(let line=0;line<=4;line++){
        const [ax,ay]=at(7+line,7),[bx,by]=at(7+line,11);
        ctx.moveTo(ax,ay);ctx.lineTo(bx,by);
        const [cx2,cy2]=at(7,7+line),[dx2,dy2]=at(11,7+line);
        ctx.moveTo(cx2,cy2);ctx.lineTo(dx2,dy2);
      }
      ctx.stroke();
    }
    const hot=debug.hotspot;    if(hot){
      const [hx,hy]=point(hot.x,hot.y);
      const rad=Math.max(9,(hot.radius||.06)*box.w);
      ctx.setLineDash([]);ctx.lineWidth=1.75;ctx.strokeStyle=hot.locked?'#5ef08a':'#ffcf6b';
      ctx.strokeRect(hx-rad,hy-rad,rad*2,rad*2);
      ctx.beginPath();ctx.moveTo(hx-10,hy);ctx.lineTo(hx+10,hy);ctx.moveTo(hx,hy-10);ctx.lineTo(hx,hy+10);ctx.stroke();
      ctx.globalAlpha=.4;ctx.beginPath();ctx.arc(hx,hy,rad*1.4,0,Math.PI*2);ctx.stroke();ctx.globalAlpha=1;
    }
    this.drawTrace(now);
  }
  drawTrace(now) {
    const c=this.trace,w=c.clientWidth,h=c.clientHeight;
    if(c.width!==w||c.height!==h){c.width=w;c.height=h}
    const ctx=c.getContext('2d');ctx.clearRect(0,0,w,h);
    ctx.beginPath();ctx.strokeStyle='#b5a8ff';ctx.lineWidth=1.5;
    let first=true;
    for(const sample of this.history) {
      const x=w*(1-(now-sample.time)/4000);
      const light=(sample.rgb[0]+2*sample.rgb[1]+sample.rgb[2])/4;
      const y=h-4-light/255*(h-8);
      if(first){ctx.moveTo(x,y);first=false}else ctx.lineTo(x,y);
    }
    ctx.stroke();
  }
}
