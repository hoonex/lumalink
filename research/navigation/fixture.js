(() => {
 const fx=window.fixture={pending:[], seen:[], torch:false, opened:0, stopped:0, created:0, invalid:0};
 const NativeWorker=window.Worker;
 window.Worker=class extends NativeWorker {
   constructor(url,...args) {
    super(url,...args);fx.created++;
    this.addEventListener('message',e=>{
     if(e.data.result?.message!==undefined)fx.seen.push({message:e.data.result.message,receipt:e.data.result.receipt});
    });
   }
   postMessage(data,...params){
    if(data.type==='frame'&&fx.pending.length)data.packets.push(fx.pending.shift());
    super.postMessage(data,...params);
   }
 };
 fx.send=(tag,{text='',corrupt=false,part=0}={})=>{
   const symbols=screenPackets(new TextEncoder().encode(text),tag)[part];
   if(corrupt)symbols[symbols.length-1]^=3;
   const reader=new ScreenReader();
   let decoded;
   for(let i=0;i<symbols.length;i++){
    const now=i*220+600;
    const result=reader.sample(symbols[i],now);
    reader.sample(-1,now+120);
    if(result)decoded=result;
   }
   if(decoded)fx.pending.push(decoded);else fx.invalid++;
   return decoded??null;
 };
 Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async opt=>{
   const c=document.createElement('canvas');c.width=640;c.height=480;
   const g=c.getContext('2d'), stream=c.captureStream(30), t=stream.getVideoTracks()[0];
   let done=false;
   function frame(){if(done)return;g.fillStyle='#26242a';g.fillRect(0,0,640,480);requestAnimationFrame(frame)}frame();
   const stop=t.stop.bind(t);t.stop=()=>{if(!done)fx.stopped++;fx.torch=false;done=true;stop()};
   t.getCapabilities=()=>({torch:true,frameRate:{max:60},focusMode:['continuous']});
   t.getSettings=()=>({facingMode:opt.video.facingMode.exact||opt.video.facingMode.ideal,frameRate:30});
   fx.opened++;t.applyConstraints=(c)=>{if(c.advanced?.[0]?.torch!==undefined)fx.torch=c.advanced[0].torch;return Promise.resolve()};return stream;
 }});
 Object.defineProperty(navigator,'wakeLock',{value:{request:async()=>({release:async()=>{}})}});
})();
window.lifecycle = []; window.idNonce=String(Math.random());
for(const key of ['visibilitychange','pagehide','pageshow','freeze','resume']){
 const node=['visibilitychange','freeze','resume'].includes(key)?document:window;
 node.addEventListener(key,e=>lifecycle.push([key,e.persisted??null,document.visibilityState]),true);
}

