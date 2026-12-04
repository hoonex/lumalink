importScripts('codec.js?v=mono-1','tracker.js?v=mono-1','fec.js?v=mono-1','screen.js?v=track-bridge-1','calibration.js?v=sync-2');
const receiver = new OpticalTracker();
let pendingRestore=null;
self.postMessage({type:'ready'});
self.onmessage = event => {
  const request = event.data;
  if (request.type === 'select') {
    receiver.select(request.x, request.y);
    return;
  }
  if (request.type === 'auto') {
    receiver.clearSelection();
    return;
  }
  if(request.type==='restore'){pendingRestore=request.checkpoint;return}
  if (request.type !== 'frame') return;
  try {
    const start = performance.now();
    if(pendingRestore){
      receiver.screen.restore(pendingRestore,request.time);
      pendingRestore=null;
    }
    const rgba = new Uint8ClampedArray(request.pixels);
    const gray = new Uint8Array(WIDTH * HEIGHT);
    for (let index = 0; index < gray.length; index++) {
      gray[index] = (rgba[index * 4] + 2 * rgba[index * 4 + 1] + rgba[index * 4 + 2]) / 4;
    }
    const result = readOpticalFrame(receiver,gray,request.time,rgba,request.packets);
    const debug = receiver.debugView(result);
    const mask = new Uint8Array(receiver.screen.hues.length);
    for (let index=0;index<mask.length;index++) {
      mask[index] = receiver.screen.hues[index] < 0 ? 0 : Math.floor(receiver.screen.hues[index]/2)+1;
    }
    self.postMessage({type:'frame',generation:request.generation,reading:request.reading,result,debug,checkpoint:receiver.screen.checkpoint(),mask:mask.buffer,processingMs:performance.now()-start},[mask.buffer]);
  } catch (error) {
    self.postMessage({type:'error',message:String(error.message || error)});
  }
};
