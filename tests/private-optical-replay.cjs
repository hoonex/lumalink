'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {spawn}=require('node:child_process'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events');
const cli=path.resolve(__dirname,'../scripts/private-optical-replay.cjs');
const dist=path.resolve(process.argv[2]||'dist');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'replay-fixture-secret-'));
const n=160*120*4, dark=Buffer.alloc(n,12);
for(let i=3;i<n;i+=4)dark[i]=255;
const marker='s3cr3t';
const secretHash=crypto.createHash('sha256').update(marker).digest('hex');
const outHash=path.join(work,'expect-secret.sha');
fs.writeFileSync(outHash,secretHash,{mode:0o600});
const source=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync(path.join(dist,n+'.js'),'utf8')).join('\n');
const {transmitScreenPackets,SCREEN_COLORS}=new Function(source+'\nreturn {transmitScreenPackets,SCREEN_COLORS}')();
const palette=SCREEN_COLORS.map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)));
const framesPath=path.join(work,'timestamps.json');
function timestamps(count,times){fs.writeFileSync(framesPath,JSON.stringify({frames:Array.from({length:count},(_,i)=>({
 best_effort_timestamp_time:String(times?.[i]??i/30)}))}));}
async function run(args,iter,want=0){
 const before=fs.readdirSync(work).sort();
 const child=spawn(process.execPath,[cli,'--timestamps',framesPath,'--dist',dist,...args],
   {cwd:work,stdio:['pipe','pipe','pipe']});
 const done=once(child,'close');
 let stdout='',stderr='';
 child.stdout.setEncoding('utf8').on('data',x=>stdout+=x);
 child.stderr.setEncoding('utf8').on('data',x=>stderr+=x);
 child.stdin.on('error',()=>{});
 for(const bytes of iter){
  if(child.stdin.destroyed)break;
  if(!child.stdin.write(bytes))await Promise.race([once(child.stdin,'drain').catch(()=>{}),done]);
 }
 child.stdin.end();
 const [code]=await done;
 assert.equal(code,want,stdout+stderr);
 assert(!stdout.includes(secretHash)&&!stderr.includes(secretHash));
 assert(!stdout.includes(marker)&&!stderr.includes(marker));
 assert(!stdout.includes(work)&&!stderr.includes(work));
 assert.deepEqual(fs.readdirSync(work).sort(),before);
 return stdout.trim()?JSON.parse(stdout):null;
}
function * signal(data){
 const symbols=transmitScreenPackets(data,[16,2,8,3])[0],len=Math.ceil((700+symbols.length*220+700)*30/1000);
 timestamps(len);
 for(let f=0;f<len;f++){
  const t=f/30*1000-700,k=Math.floor(t/220);
  if(k<0||k>=symbols.length||t-k*220>=120){yield dark;continue}
  const data=Buffer.from(dark),bitmap=palette[symbols[k]];
  for(let y=47;y<73;y++)for(let x=61;x<97;x++){const i=4*(y*160+x);data[i]=bitmap[0];data[i+1]=bitmap[1];data[i+2]=bitmap[2];}
  yield data;
 }
}
function primed(iter){const first=iter.next();return (function*(){if(!first.done)yield first.value;yield*iter;})(); }
(async()=>{
 try{
  const ok=await run(['--dist',dist,'--expect-file',outHash],primed(signal(new TextEncoder().encode(marker))));
  assert(ok.builds.length===2&&ok.builds.every(r=>r.accepted&&r.match));
  assert.equal(ok.builds[0].firstAcceptedAtMs,ok.builds[1].firstAcceptedAtMs);
  const receipt=await run(['--expect-none'],primed(signal(new Uint8Array())));
  assert.equal(receipt.builds[0].stage,'receipt-only');
  assert.equal(receipt.builds[0].accepted,false);
  assert.equal(receipt.builds[0].firstAcceptedAtMs,null);
  assert.equal(receipt.builds[0].match,true);
  assert(!Object.hasOwn(receipt.builds[0],'receipt'));
  const receiptMismatch=await run(['--expect-file',outHash],primed(signal(new Uint8Array())),1);
  assert.equal(receiptMismatch.builds[0].stage,'receipt-only');
  assert.equal(receiptMismatch.builds[0].match,null);
  const bad=await run(['--expect-none'],primed(signal(Uint8Array.from([0xc3,0x28,0x80]))));
  assert.equal(bad.builds[0].accepted,false);assert.equal(bad.builds[0].match,true);
  assert.equal(bad.builds[0].stage,'packet','invalid UTF-8 input must reach packet, not simply miss optics');
  const wrongFile=path.join(work,'wrong.sha');fs.writeFileSync(wrongFile,'a'.repeat(64));
  const wrong=await run(['--expect-file',wrongFile],primed(signal(new TextEncoder().encode(marker))),1);
  assert(wrong.builds[0].accepted&&!wrong.builds[0].match);
  timestamps(3);
  const halves=[dark.subarray(0,331),dark.subarray(331),dark];
  const s=await run(['--prefix-frames','2','--expect-none'],halves);
  assert.equal(s.inputFrames,2);assert(s.builds[0].match);
  await run(['--expect-none'],halves,2);
  await run(['--prefix-frames','2'],[dark],2);
  await run(['--prefix-frames','2'],[dark,dark,dark],2);
  await run(['--prefix-frames','2'],[dark,dark.subarray(0,12)],2);
  await run(['--prefix-frames','4'],[],2);
  timestamps(2,[1,0]);await run([],[],2);
  fs.writeFileSync(framesPath,Buffer.from([0xc3,0x28]));await run([],[],2);
  fs.truncateSync(framesPath,8*1024*1024+1);await run([],[],2);
  timestamps(36001);await run([],[],2);
  timestamps(1);
  const largeExpectation=path.join(work,'oversize.sha');fs.writeFileSync(largeExpectation,'a'.repeat(257));await run(['--expect-file',largeExpectation],[],2);
  const oversizeBuild=path.join(work,'oversize-dist');fs.mkdirSync(oversizeBuild);const giant=path.join(oversizeBuild,'codec.js');fs.writeFileSync(giant,'');fs.truncateSync(giant,1024*1024+1);
  await run(['--dist',oversizeBuild],[],2);
  const nullableBuild=path.join(work,'nullable-dist');fs.mkdirSync(nullableBuild);
  for(const mod of ['codec','tracker','fec','screen','calibration','glow','dual']){
   fs.copyFileSync(path.join(dist,mod+'.js'),path.join(nullableBuild,mod+'.js'));
  }
  fs.appendFileSync(path.join(nullableBuild,'tracker.js'),'\nfunction readOpticalFrame(){return null;}\n');
  timestamps(1);
  const nullable=await run(['--dist',nullableBuild,'--expect-none'],[dark]);
  assert.equal(nullable.builds[1].stage,'searching');
  assert.equal(nullable.builds[1].match,true);
  console.log('PASS: local replay privacy, valid/invalid UTF-8, receipt-only, nullable legacy results, exact-prefix pipe and resource bounds');
 }finally{fs.rmSync(work,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
