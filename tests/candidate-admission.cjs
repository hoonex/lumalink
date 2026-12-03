const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function getTracker(){
  const files=['codec','tracker','fec','screen','calibration'];
  let source=files.map(name=>fs.readFileSync('dist/'+name+'.js','utf8')).join('\n');
  source=source.replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 64, HEIGHT = 48;');
  return vm.runInNewContext(source+'\n({ScreenTracker,WIDTH,HEIGHT})',{TextEncoder,TextDecoder});
}
function trial(api){
  const tracker=new api.ScreenTracker();
  function scene(signal){
    const rgba=new Uint8ClampedArray(api.WIDTH*api.HEIGHT*4);
    for(let index=0;index<rgba.length;index+=4){rgba[index]=30;rgba[index+1]=32;rgba[index+2]=34;rgba[index+3]=255}
    for(let object=0;object<12;object++){
      const x=4+(object%6)*9,y=4+Math.floor(object/6)*10;
      for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
        const pixel=((y+dy)*api.WIDTH+x+dx)*4;rgba[pixel]=230;rgba[pixel+1]=40;rgba[pixel+2]=55;
      }
    }
    if(signal)for(let y=34;y<37;y++)for(let x=30;x<33;x++){
      const pixel=(y*api.WIDTH+x)*4;rgba[pixel]=60;rgba[pixel+1]=80;rgba[pixel+2]=255;
    }
    return rgba;
  }
  for(let frame=0;frame<12;frame++)tracker.frame(scene(false),frame*33);
  assert.equal(tracker.tracks.length,12);
  tracker.frame(scene(true),450);
  return tracker;
}
const tracker=trial(getTracker());
assert(tracker.tracks.some(t=>Math.abs(t.y-35.5/48)<.02));
assert(tracker.debug.blobs.some(b=>b.y>.6));
tracker.select(.5,.74);
tracker.frame(new Uint8ClampedArray(64*48*4),500);
assert.equal(tracker.debug.region.radius,.22);
console.log('New blinking source enters a full pool of twelve static objects PASS');
