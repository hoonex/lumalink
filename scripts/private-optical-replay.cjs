'use strict';
// Local use only. Stream cropped 160x120 RGBA frames over stdin. JSON result
// contains neither plaintext, a computed digest, nor paths from the caller.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const MAX_PTS_BYTES=8*1024*1024, MAX_FILE_BYTES=1024*1024, MAX_FRAMES=36000;
const usage='Usage: node scripts/private-optical-replay.cjs --timestamps ffprobe.json --dist dist [--dist other-dist] [--expect-file local.sha256 | --expect-none] [--prefix-frames N] < rgba-stream';
const fail=message=>{const e=new Error(message);e.public=true;throw e};
function options(argv){
 const o={dists:[],prefixFrames:null,expected:null};
 for(let i=0;i<argv.length;i++){
  const flag=argv[i];
  if(flag==='--expect-none'){if(o.expected!==null)fail('Choose only one expectation.');o.expected='none';continue}
  if(!['--timestamps','--dist','--expect-file','--prefix-frames'].includes(flag)||!argv[i+1]||argv[i+1].startsWith('--'))fail(usage);
  const v=argv[++i];
  if(flag==='--prefix-frames'){
   const n=Number(v);
   if(o.prefixFrames!==null||!/^\d+$/.test(v)||!Number.isInteger(n)||n<1||n>MAX_FRAMES)fail('Prefix requires a single positive frame count within the replay bound.');
   o.prefixFrames=n;continue;
  }
  if(flag==='--dist'){o.dists.push(v);continue}
  if(flag==='--timestamps'){if(o.pts!==undefined)fail(usage);o.pts=v;continue}
  if(flag==='--expect-file'){
   if(o.expected!==null)fail('Choose only one expectation.');
   try{o.expected=readLocal(v,256).trim().toLowerCase()}catch{fail('Cannot read expectation file.')}
   if(!/^[a-f0-9]{64}$/.test(o.expected))fail('Expectation file must contain exactly one SHA-256 in hex.');
  }
 }
 if(!o.pts||o.dists.length<1||o.dists.length>3)fail(usage);
 return o;
}
// Bound both allocation and work before reading untrusted replay metadata.
function readLocal(file,cap){
 let fd;
 try{
  fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK);
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size>cap)fail('Local input is not a bounded regular file.');
  const data=Buffer.allocUnsafe(st.size+1);
  let n=0;
  while(n<data.length){
   const count=fs.readSync(fd,data,n,data.length-n,null);
   if(!count)break;
   n+=count;
  }
  if(n!==st.size)fail('Local input changed size while being read.');
  return new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,n));
 }finally{if(fd!==undefined)fs.closeSync(fd)}
}
function readPTS(file){
 let j;
 try{j=JSON.parse(readLocal(file,MAX_PTS_BYTES))}catch{fail('Cannot parse timestamp JSON.')}
 if(!Array.isArray(j?.frames)||j.frames.length===0||j.frames.length>MAX_FRAMES)fail('Timestamp JSON must include FFprobe frames within the replay bound.');
 let prior=-Infinity;
 return j.frames.map(f=>{
   const value=f?.best_effort_timestamp_time;
   if(typeof value!=='number'&&(typeof value!=='string'||!value.trim()))fail('Presentation timestamp missing.');
   const t=Number(value)*1000;
   if(!Number.isFinite(t)||t<prior)fail('Presentation timestamps must be finite and nondecreasing.');
   prior=t;return t;
 });
}
function setup(dir,label){
 try{
  const names=['codec','tracker','fec','screen','calibration','glow','dual'];
  if(fs.existsSync(path.join(dir,'weak.js')))names.push('weak');
  const source=names.map(n=>readLocal(path.join(dir,n+'.js'),MAX_FILE_BYTES)).join('\n');
  const api=new Function(source+'\nreturn {OpticalTracker,GlowTracker,DualTracker,readOpticalFrame,WIDTH,HEIGHT,Weak:typeof WeakLightFinder==="undefined"?null:WeakLightFinder}')();
  if(api.WIDTH!==160||api.HEIGHT!==120)fail('Decoder grid does not match required 160x120 input.');
  return {build:label,api,receiver:new api.OpticalTracker(),glow:new api.GlowTracker(null),
   dual:new api.DualTracker(),weak:api.Weak?new api.Weak():null,
   analyzed:0,stage:'searching',at:null,accepted:false,match:null};
 }catch(e){if(e.public)throw e;fail('Cannot initialize a compatible decoder build.')}
}
function advance(s,gray,pixels,t,expected){
 const light=s.glow.frame(pixels,t),dual=s.dual.frame(pixels,t);
 const weak=s.weak&&(!light.reading?.locked&&!dual.reading?.locked||s.weak.lanes.length)?s.weak.frame(pixels,t):null;
 const f=s.api.readOpticalFrame(s.receiver,gray,t,pixels,[light.packet,dual.packet,weak?.packet].filter(Boolean));
 s.analyzed++;
 // Empty decoded content is a receipt ACK, not a data message. Continue
 // searching for data and preserve receipt-only as the strongest non-data stage.
 if(f?.message===''){s.stage='receipt-only';return;}
 if(f?.message!==undefined){
   if(typeof f.message!=='string'||(typeof f.message.isWellFormed==='function'&&!f.message.isWellFormed()))fail('Decoder returned an invalid message.');
   s.stage='verified';s.at=t;s.accepted=true;
   if(expected!==null) {
    s.match=expected!=='none'&&crypto.timingSafeEqual(crypto.createHash('sha256').update(f.message).digest(),Buffer.from(expected,'hex'));
   }
 }else if(s.stage!=='receipt-only'){
  if(f?.locked||light.reading?.locked||dual.reading?.locked)s.stage='packet';
  else if(s.stage!=='packet'&&(f?.period||light.reading?.period||dual.reading?.period))s.stage='cadence';
 }
}
function run(){
 if(process.argv.length===3&&process.argv[2]==='--help'){console.log(usage);return;}
 const o=options(process.argv.slice(2)),pts=readPTS(o.pts),builds=o.dists.map((d,i)=>setup(d,i+1));
 const wanted=o.prefixFrames??pts.length;
 if(wanted>pts.length)fail('Prefix exceeds available timestamps.');
 const n=160*120,pixels=new Uint8ClampedArray(n*4),gray=new Uint8Array(n);
 let frames=0;
 for(;;){
  let read=0;
  while(read<pixels.length){
    const n=fs.readSync(0,pixels,read,pixels.length-read,null);
    if(!n)break;
    read+=n;
  }
  if(!read)break;
  if(read!==pixels.length)fail('Incomplete RGBA frame.');
  if(frames>=wanted)fail('More RGBA frames than the required frame count.');
  const t=pts[frames++];
  if(builds.some(s=>!s.accepted)) {
   for(let p=0;p<n;p++)gray[p]=(pixels[p*4]+2*pixels[p*4+1]+pixels[p*4+2])/4;
   for(const b of builds)if(!b.accepted)advance(b,gray,pixels,t,o.expected);
  }
 }
 if(!frames)fail('No RGBA frames received.');
 if(frames!==wanted)fail('RGBA frame count does not match the required frame count.');
 for(const b of builds)if(o.expected==='none'&&!b.accepted)b.match=true;
 console.log(JSON.stringify({inputFrames:frames,expectation:o.expected===null?'unspecified':o.expected==='none'?'no-accept':'match',
  builds:builds.map(({build,analyzed,stage,at,accepted,match})=>({build,analyzed,stage,firstAcceptedAtMs:at,accepted,match}))}));
 if(o.expected!==null&&builds.some(b=>b.match!==true))process.exitCode=1;
}
try{run()}catch(e){process.stderr.write((e.public?e.message:'Replay failed.')+'\n');process.exitCode=2;}
