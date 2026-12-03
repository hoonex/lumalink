const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const replies=[];
const context=vm.createContext({performance,TextEncoder,TextDecoder,self:{postMessage:value=>replies.push(value)}});
context.importScripts=(...paths)=>{
  for(const path of paths) {
    let source=fs.readFileSync('dist/'+path.split('?')[0],'utf8');
    source=source.replace('const WIDTH = 160, HEIGHT = 120;','const WIDTH = 64, HEIGHT = 48;');
    vm.runInContext(source,context);
  }
};
vm.runInContext(fs.readFileSync('dist/decoder-worker.js','utf8'),context);
assert.equal(replies.shift().type,'ready','receiver readiness follows all worker imports');
context.self.onmessage({data:{type:'select',x:.5,y:.5}});
const pixels=new Uint8ClampedArray(64*48*4);
for(const [cx,cy] of [[32,24],[4,4]])for(let dy=0;dy<3;dy++)for(let dx=0;dx<3;dx++){
  const pixel=((cy+dy)*64+cx+dx)*4;
  pixels[pixel]=255;pixels[pixel+1]=48;pixels[pixel+2]=64;pixels[pixel+3]=255;
}
context.self.onmessage({data:{type:'frame',time:0,pixels:pixels.buffer}});
assert.equal(replies[0].type,'frame');
assert.equal(replies[0].debug.region.radius,.22);
assert.equal(replies[0].mask.byteLength,64*48);
assert(new Uint8Array(replies[0].mask)[24*64+32]>0);
assert.equal(new Uint8Array(replies[0].mask)[4*64+4],0);
assert(replies[0].processingMs>=0);
context.self.onmessage({data:{type:'auto'}});
context.self.onmessage({data:{type:'frame',time:33,pixels:pixels.buffer}});
assert.equal(replies[1].debug.region,null);
assert(new Uint8Array(replies[1].mask)[4*64+4]>0);
console.log('Worker import path, transferable frame response, manual region and auto reset PASS');

context.self.onmessage({data:{type:'restore',checkpoint:{version:1,tag:[1,2,3,4],total:2,data:[65,0],seen:[1,0],stamp:12000}}});
context.self.onmessage({data:{type:'frame',time:66,pixels:pixels.buffer}});
assert.equal(replies[2].result.bytes,1);assert.equal(replies[2].checkpoint.total,2);
assert.equal(replies[2].checkpoint.seen.join(','),'1,0');
console.log('Worker restores a verified partial message before decoding the new camera stream PASS');

const resumedSnapshot={version:1,tag:[1,2,3,4],total:9,data:[65,66,67,68,69,70,71,72,0],seen:[1,1,1,1,1,1,1,1,0],stamp:22032};
context.self.onmessage({data:{type:'restore',checkpoint:resumedSnapshot}});
context.self.onmessage({data:{type:'frame',time:130000,pixels:pixels.buffer}});
assert.equal(replies.at(-1).checkpoint.stamp,22032,'no spurious progress from a media-clock rebase');
context.self.onmessage({data:{type:'frame',time:197600,pixels:pixels.buffer,packets:[{tag:[1,2,3,4],total:9,offset:8,data:[73]}]}});
assert.equal(replies.at(-1).result.message,'ABCDEFGHI','new frame epoch does not expire the restored partial early');
console.log('Worker defers restore to the first frame media time and consumes the verified remainder PASS');
