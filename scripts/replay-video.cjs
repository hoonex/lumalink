'use strict';
// Optional local tool: never sends video or starts a browser.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
const WIDTH=160,HEIGHT=120,LIMIT=6000;
function parse(argv){
 const flags=new Map();let file=null;
 for(let i=0;i<argv.length;i++){
   const a=argv[i];
   if(a==='--crop'||a==='--expect'){
     if(flags.has(a)||i+1>=argv.length)throw Error('invalid or repeated option');
     flags.set(a,argv[++i]);continue;
   }
   if(file!==null||a.startsWith('--'))throw Error('expected one local video file');
   file=a;
 }
 const crop=flags.get('--crop')?.split(',').map(s=>/^\d{1,5}$/.test(s)?Number(s):NaN);
 if(crop&&(crop.length!==4||crop.some(x=>!Number.isInteger(x)||x>16384)||crop[2]<2||crop[3]<2))throw Error('crop must be x,y,width,height in source pixels');
 const expect=flags.get('--expect');
 if(expect!==undefined&&!/^(?:none|[a-f0-9]{64})$/.test(expect))throw Error('expected value must be a lowercase SHA-256 or none');
 if(!file||/^[a-z][a-z0-9+.-]*:\/\//i.test(file)||!/\.(mp4|mov|webm|mkv)$/i.test(file))throw Error('choose a local MP4, MOV, WebM or MKV file');
 const abs=path.resolve(file);
 if(!fs.statSync(abs).isFile())throw Error('input is not a file');
 return {abs,crop,expect};
}
function timestamps(log){
 // Ignore showinfo's color/side-data continuation lines. Both pixels and
 // timestamps come from the same filter, after the crop/resize, not via a second decode.
 const records=[],timebases=[];
 for(const line of log.split('\n')){
   if(!line.includes('Parsed_showinfo_'))continue;
   const time=line.match(/config in time_base:\s*(\d+)\s*\/\s*(\d+)/);
   if(time){timebases.push(Number(time[1])/Number(time[2]));continue}
   const value=line.match(/\bn:\s*(\d+)\s+pts:\s*(-?\d+)\s+pts_time:[^\s]+.*\bfmt:rgba\b/);
   if(value)records.push({i:Number(value[1]),pts:Number(value[2])});
 }
 if(timebases.length!==1||!(Number.isFinite(timebases[0])&&timebases[0]>0))throw Error('unstable video time base; replay was stopped');
 if(!records.length||records.length>=LIMIT||records.some((r,i)=>r.i!==i||!Number.isSafeInteger(r.pts)||i>0&&r.pts<=records[i-1].pts))
   throw Error('missing, repeated or out-of-order frame times, or frame limit reached');
 return records.map(r=>({best_effort_timestamp_time:(r.pts-records[0].pts)*timebases[0]}));
}
function go(opts){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'luma-replay-'));
 const raw=path.join(folder,'frames.rgba'),pts=path.join(folder,'timestamps.json');
 try{
   const f=opts.crop?[`crop=${opts.crop[2]}:${opts.crop[3]}:${opts.crop[0]}:${opts.crop[1]}:exact=1`]:[];
   f.push('setpts=PTS-STARTPTS',`scale=${WIDTH}:${HEIGHT}:flags=area`,'format=rgba','showinfo');
   const result=spawnSync('ffmpeg',['-nostdin','-hide_banner','-nostats','-loglevel','info','-protocol_whitelist','file,pipe',
    '-format_whitelist','mov,matroska,webm','-i',opts.abs,'-map','0:v:0','-an','-sn','-dn','-filter_threads','1','-vf',f.join(','),
    '-frames:v',String(LIMIT),'-fps_mode','passthrough','-pix_fmt','rgba','-f','rawvideo',raw],
    {encoding:'utf8',timeout:90000,maxBuffer:12*1024*1024});
   if(result.error||result.status!==0)throw Error('video export failed; check FFmpeg, format and crop');
   const frames=timestamps(result.stderr);
   if(fs.statSync(raw).size!==frames.length*WIDTH*HEIGHT*4)throw Error('frame bytes and timestamps do not match');
   fs.writeFileSync(pts,JSON.stringify({frames}));
   const decode=spawnSync(process.execPath,[path.join(ROOT,'tests','replay-optical.cjs'),raw,pts,opts.expect||''],
     {cwd:ROOT,encoding:'utf8',timeout:90000,maxBuffer:1024*1024,
      env:{...process.env,LUMA_SOURCE_DIR:path.join(ROOT,'dist'),LUMA_REPLAY_JSON:'1'}});
   if(decode.error||decode.status!==0)throw Error('replay failed or did not match expectation');
   const resultData=JSON.parse(decode.stdout);
   const {analyzedFrames,furthest,receivedAt}=resultData;
   console.log(JSON.stringify({
     sourceFrames:frames.length, sourceDurationMs:Math.round(frames.at(-1).best_effort_timestamp_time*1000),
     largestFrameGapMs:Math.round(1000*frames.reduce((max,r,i)=>i?Math.max(max,r.best_effort_timestamp_time-frames[i-1].best_effort_timestamp_time):max,0)),
     analyzedFrames, furthest, verified:furthest==='verified', receivedAtMs:receivedAt===null?null:Math.round(receivedAt),
     ...(opts.expect?{matchesExpectation:true}:{})
   }));
 } finally {fs.rmSync(folder,{recursive:true,force:true});}
}
if(require.main===module){
 if(!process.argv[2]||process.argv[2]==='--help'){
   console.log('Optional private replay: node scripts/replay-video.cjs VIDEO [--crop x,y,width,height] [--expect SHA256|none]');
   process.exit(process.argv[2]?0:1);
 }
 try{go(parse(process.argv.slice(2)))}catch(e){console.error('Replay: '+(e.code?'local input could not be opened':e.message));process.exitCode=1;}
}
module.exports={parse,timestamps};
