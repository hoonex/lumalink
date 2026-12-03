// A sharp crop shadows the original wide receiver. No camera zoom, stream
// restart or mutation of the wide decoder/verified chunk assembly.
const FOCUS_INTERVAL=28;
class AdaptiveOpticalFocus {
  constructor(){this.reset()}
  reset(pin=null){this.pin=pin;this.target=null;this.pending=null;this.scale=.68;this.phase='wide';this.lastSample=-Infinity}
  update(now,hints=[],holdScale=false){
    if(this.pin){this.phase='manual';return {...this.pin,scale:.38}}
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    const fresh=hints.filter(h=>h && Number.isFinite(h.stamp) && now-h.stamp>=0 && now-h.stamp<540);
    fresh.sort((a,b)=>Number(b.locked)-Number(a.locked) || b.stamp-a.stamp);
    let t=this.target;
    const continuation=t&&fresh.find(h=>h.stamp>t.stamp && t.kind===h.kind && distance(t,h)<Math.min(.22,this.scale*.43));
    if(t&&continuation&&continuation.stamp>t.stamp){
      const h=continuation;
      const mx=h.x-t.x,my=h.y-t.y;
      t.x+=Math.max(-.055,Math.min(.055,mx*.44));
      t.y+=Math.max(-.055,Math.min(.055,my*.44));
      t.stamp=h.stamp;t.count++;
      t.floor=h.kind==='dual'?Math.min(.9,Math.max(.38,2.7*(h.radius||.07)+2*Math.hypot(mx,my))):.34;
    }
    if(t){
      const age=now-t.stamp;
      if(age>1850){this.target=null;this.pending=null;this.scale=.68;t=null}
      else if(age>880){
        this.phase='widening';
        this.scale=Math.max(this.scale,age>1350?.91:.72);
        return {x:t.x,y:t.y,scale:this.scale};
      }
    }
    if(!t){
      const h=fresh.find(c=>!c.local);
      if(!h){this.phase='wide';return null}
      const prior=this.pending;
      if(!prior||h.kind!==prior.kind||distance(h,prior)>.105||h.stamp-prior.stamp>650){
        this.pending={...h};this.phase='wide';return null;
      }
      if(h.stamp<=prior.stamp){this.phase='wide';return null}
      this.target=t={x:h.x,y:h.y,kind:h.kind,stamp:h.stamp,count:2,
        floor:h.kind==='dual'?Math.min(.9,Math.max(.38,2.7*(h.radius||.07))):.34};
    }
    this.phase='tracking';
    const preferred=t.count>=9?.34:t.count>=6?.42:t.count>=4?.54:.68;
    const step=Math.max(t.floor,preferred);
    // Do not move the crop's scale while its own decoder reads a packet.
    // Widening on loss is allowed sooner because the wide reader still runs.
    if(!holdScale)this.scale=step;
    return {x:t.x,y:t.y,scale:this.scale};
  }
  shouldSample(now){
    if(now-this.lastSample<FOCUS_INTERVAL)return false;
    this.lastSample=now;return true;
  }
}

class FocusedOpticalReader {
  constructor(){this.focus=new AdaptiveOpticalFocus();this.reset()}
  reset(point=null){
    this.focus.reset(point);
    this.patch=null;this.dual=null;this.scale=null;
    this.reading=null;this.localHint=null;this.heldAt=-Infinity;this.rect=null;this.anchor=null;
  }
  frame(video,now,hints,pull){
    const focus=this.focus.update(now,[...hints,this.localHint],now-this.heldAt<750);
    this.phase=this.focus.phase;
    if(!focus)this.anchor=null;
    else if(!this.anchor||this.anchor.scale!==focus.scale||
      Math.hypot(this.anchor.x-focus.x,this.anchor.y-focus.y)>.035){
      this.anchor=focus;
    }
    const rect=this.anchor&&detailCrop(this.anchor,video.videoWidth,video.videoHeight,this.anchor.scale);
    this.rect=rect?{x:rect.x/video.videoWidth,y:rect.y/video.videoHeight,w:rect.w/video.videoWidth,h:rect.h/video.videoHeight}:null;
    if(!rect){
      this.patch=null;this.dual=null;this.reading=null;this.localHint=null;this.heldAt=-Infinity;return {};
    }
    if(!this.focus.shouldSample(now))return {reading:this.reading};
    if(!this.patch||Math.abs(this.scale-focus.scale)>.003){
      this.scale=focus.scale;this.patch=new PatchPulseGrid(null,true);this.dual=new DualTracker();this.localHint=null;this.heldAt=-Infinity;
    }
    const pixels=pull(rect);
    if(!pixels)return {};
    const {x,y,w,h}=this.rect;
    let found=null,rank=0;
    const packet=this.patch.frame(pixels,now,(lane,rgb)=>{
      const r=lane.reader,body=r.fallback.frame||r.validatedBody?.bytes;
      if(!r.timingLocked(now))return;
      const nextRank=body?100+body.length:1;
      if(nextRank<=rank)return;
      rank=nextRank;
      found={x:lane.x,y:lane.y,radius:lane.radius,rgb,period:r.period,locked:!!body,
        packetBytes:body?.length||0,packetTotal:r.packetTotal||(body?22:0),stamp:r.recent.at(-1)?.time,kind:'screen'};
    });
    // Both halves must stay inside the crop; use the same independent dual
    // recognizer, including rotation and unexpected brightness cancellation.
    const dual=this.dual.frame(pixels,now);
    const reading=dual.reading?.locked?dual.reading:found||dual.reading;
    if(reading?.locked)this.heldAt=now;
    const hint=this.focus.target?.kind==='dual'?dual.hint:found;
    this.localHint=hint?{...hint,x:x+hint.x*w,y:y+hint.y*h,radius:hint.radius*Math.max(w,h),local:true}:null;
    this.reading=reading?{...reading,x:x+reading.x*w,y:y+reading.y*h,radius:reading.radius*Math.max(w,h)}:null;
    return {packet:packet||dual.packet,reading:this.reading};
  }
}
