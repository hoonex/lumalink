const nodePath=require('node:path'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const [path,clock='30',expected='']=process.argv.slice(2);
if(!path) {
 console.log('Optional private replay: node tests/replay-optical.cjs <160x120 RGBA> <fps or ffprobe frame JSON> [expected SHA-256]');
 process.exit(0);
}
const pts=Number.isNaN(Number(clock))?JSON.parse(fs.readFileSync(clock)).frames.map(f=>Number(f.best_effort_timestamp_time)*1000):null;
const fps=pts?null:Number(clock);
assert(pts?.length||fps>0,'positive FPS or frame timestamps required');
const sourceDir=process.env.LUMA_SOURCE_DIR||'dist';
const modules=['codec','tracker','fec','screen','calibration','glow','dual'];
if(fs.existsSync(sourceDir+'/weak.js'))modules.push('weak');
const source=modules.map(n=>fs.readFileSync(sourceDir+'/'+n+'.js','utf8')).join('\n');
const exportsExpr='{OpticalTracker,GlowTracker,DualTracker,readOpticalFrame,WIDTH,HEIGHT,Weak:typeof WeakLightFinder==="undefined"?null:WeakLightFinder}';
// Only the repository's own shipped receiver modules use the ordinary
// execution realm. Explicit alternate source directories keep the same
// diagnostic VM path as before. Video pixels are data in both paths.
const shippedDir=nodePath.join(__dirname,'../dist');
const useBundled=fs.existsSync(shippedDir)&&fs.realpathSync(sourceDir)===fs.realpathSync(shippedDir)&&process.env.LUMA_REPLAY_REFERENCE!=='1';
const api=useBundled
 ? new Function('TextEncoder','TextDecoder','"use strict";\n'+source+'\nreturn '+exportsExpr+';')(TextEncoder,TextDecoder)
 : vm.runInNewContext(source+'\n('+exportsExpr+')',{TextEncoder,TextDecoder});
const fd=fs.openSync(path,'r'),n=api.WIDTH*api.HEIGHT,buf=new Uint8ClampedArray(n*4),gray=new Uint8Array(n);
const receiver=new api.OpticalTracker(),glow=new api.GlowTracker(null),dual=new api.DualTracker();
const weak=api.Weak?new api.Weak():null;
if(process.env.LUMA_DISABLE_PATCHES&&glow.patches)glow.patches.frame=()=>undefined;
let frames=0,furthest='searching',message,receivedAt=null;
for(let bytes;(bytes=fs.readSync(fd,buf,0,buf.length))>0;frames++){
 assert.equal(bytes,buf.length,'truncated RGBA frame');
 const now=pts?pts[frames]:frames*1000/fps;
 assert(Number.isFinite(now),'frame timestamp missing');
 for(let p=0;p<n;p++)gray[p]=(buf[p*4]+2*buf[p*4+1]+buf[p*4+2])/4;
 const light=glow.frame(buf,now),zones=dual.frame(buf,now);
 const possible=weak&&(!light.reading?.locked&&!zones.reading?.locked||weak.lanes.length)?weak.frame(buf,now):null;
 const f=api.readOpticalFrame(receiver,gray,now,buf,[light.packet,zones.packet,possible?.packet].filter(Boolean));
 if(f.message){message=f.message;receivedAt=now;furthest='verified';break}
 if(f.locked||light.reading?.locked||zones.reading?.locked)furthest='packet';
 else if(furthest!=='packet'&&(f.period||light.reading?.period||zones.reading?.period))furthest='cadence';
}
fs.closeSync(fd);
const digest=message===undefined?null:crypto.createHash('sha256').update(message).digest('hex');
const summary={analyzedFrames:frames+(receivedAt===null?0:1),furthest,receivedAt,digest};
console.log(process.env.LUMA_REPLAY_JSON==='1'?JSON.stringify(summary):summary);
if(expected)assert.equal(digest,expected==='none'?null:expected,'replay result must match expected content, without a supplied payload');
