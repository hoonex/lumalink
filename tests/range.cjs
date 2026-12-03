const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const dir=process.env.LUMA_SOURCE_DIR||'dist';
const source=['codec','tracker','fec','screen','calibration','glow','capture']
  .map(n=>fs.readFileSync(path.join(dir,n+'.js'),'utf8')).join('\n');
const result=vm.runInNewContext(source+`\n(()=>{
  const tag=[21,42,9,8], colors=SCREEN_COLORS.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
  const text='안녕하세요', data=new TextEncoder().encode(text), packets=transmitScreenPackets(data,tag);
  function simulate({damaged=[],fps=30,phase=0, passes=1, detail=false,tiny=false, distractor=false, word=text, clip=true}={}){
    const input=new TextEncoder().encode(word);
    const parts=transmitScreenPackets(input,tag);
    const fine=new PatchPulseGrid(null,true), coarse=new PatchPulseGrid(), recv=new ScreenTracker();
    const rgba=new Uint8ClampedArray(WIDTH*HEIGHT*4);
    const crop=typeof detailCrop==='function'?detailCrop({x:.67,y:.34},640,480):null;
    let elapsed=0, next=phase, complete, verified=0,time=-1;
    function paint(symbol,duration){
      const end=elapsed+duration;
      for(;next<end;next+=1000/fps){
        rgba.fill(33);
        // The same native source is sampled by the full view or selected crop.
        const span=tiny?{x:430,y:166,w:5,h:5}:{x:239,y:155,w:96,h:64};
        for(const useDetail of detail&&crop?[false,true]:[false]){
          if(useDetail)rgba.fill(33);
          const view=useDetail?crop:{x:0,y:0,w:640,h:480};
          if(distractor)for(let y=49;y<55;y++)for(let x=5;x<10;x++)rgba.set([55,137,120],4*(y*WIDTH+x));
          if(symbol>=0)for(let y=0;y<HEIGHT;y++){
            const iy=view.y+(y+.5)*view.h/HEIGHT-span.y;
            if(iy<0||iy>=span.h)continue;
            for(let x=0;x<WIDTH;x++){
              const ix=view.x+(x+.5)*view.w/WIDTH-span.x;
              if(ix<0||ix>=span.w)continue;
              const white=clip&&!tiny&&ix>span.w*.18&&ix<span.w*.82&&iy>span.h*.18&&iy<span.h*.82;
              rgba.set(white?[249,250,252]:colors[symbol],4*(y*WIDTH+x));
            }
          }
          const patch=(useDetail?fine:coarse).frame(rgba,next,()=>{});
          if(!patch)continue;
          const out=recv.collect(patch,next);
          if(out.bytes)verified=Math.max(out.bytes,verified);
          if(out.message!==undefined&&time<0){complete=out.message;time=Math.round(next);return}
        }
      }
      elapsed=end;
    }
    for(let pass=1;pass<=passes&&time<0;pass++){
      const [on,off]=typeof screenPassTiming==='function'?screenPassTiming(input.length,pass):screenTiming('normal');
      for(const [i,part] of parts.entries()){
        paint(-1,500);
        for(const [k,symbol] of part.entries()){
          paint(damaged.some(([p,part,slot])=>pass===p&&i===part&&k===slot)?-1:symbol,on);
          if(time>=0)break;
          paint(-1,off);
        }
        if(time>=0)break;
      }
    }
    if(time<0)paint(-1,500);
    return {complete,verified,time};
  }
  const fake=simulate({damaged:[[1,0,30],[1,1,59]],distractor:true});
  const severe=simulate({damaged:[24,28,32,36,40].map(k=>[1,1,k])});
  const retry=simulate({passes:2,damaged:[24,28,32,36,40].map(k=>[1,1,k])});
  return {bytes:data.length,chunks:packets.length,nominal:screenDuration(data.length,'normal').milliseconds,
    clean:simulate(), fake, severe, retry, tiny:simulate({tiny:true,clip:false}), detailed:simulate({tiny:true,detail:true,clip:false}),
    short:simulate({word:'abc',phase:11}),
    crops:typeof detailCrop==='function'?[detailCrop({x:0,y:0},640,480),detailCrop({x:1,y:1},640,480),detailCrop({x:.5,y:.5},160,120)]:[],
    pass:typeof screenPassTiming==='function'?[screenPassTiming(15,2),screenPassTiming(3,2)]:[]};
})()`,{TextEncoder,TextDecoder});
console.log(JSON.stringify(result));
if(process.env.OBSERVE_ONLY)process.exit(0);
assert.equal(result.bytes,15);
assert.equal(result.chunks,2);
assert.equal(result.nominal,44120);
assert.equal(result.clean.complete,'안녕하세요');
assert.equal(result.fake.complete,'안녕하세요');
assert.equal(result.severe.complete,undefined);
assert.equal(result.severe.verified,8);
assert.equal(result.retry.complete,'안녕하세요');
assert.equal(result.tiny.complete,undefined);
assert.equal(result.detailed.complete,'안녕하세요');
assert.equal(result.short.complete,'abc');
assert.equal(result.crops[0].x,0);assert.equal(result.crops[0].y,0);
assert.equal(result.crops[1].x+result.crops[1].w,640);
assert.equal(result.crops[1].y+result.crops[1].h,480);
assert.equal(result.crops[2],null);
assert.equal(JSON.stringify(result.pass),'[[165,175],[120,100]]');
