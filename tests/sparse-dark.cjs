const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function load(path){
 const src=['codec','tracker','fec','screen','calibration'].map(n=>fs.readFileSync(path+'/'+n+'.js','utf8')).join('\n');
 return vm.runInNewContext(src+'\n({CalibratedScreenReader,transmitScreenPackets,SCREEN_COLORS,screenTiming})',{TextEncoder,TextDecoder});
}
function run(api){
 const colors=api.SCREEN_COLORS.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
 const data=new TextEncoder().encode('안녕'),seq=api.transmitScreenPackets(data,[11,19,2,8])[0];
 const stats={clean:0,sparse:0,glitch:0,invalid:0};
 for(const mode of ['normal','fast','steady'])for(let seed=0;seed<16;seed++)for(const test of Object.keys(stats)){
   const [on,off]=api.screenTiming(mode),period=on+off;
   const r=new api.CalibratedScreenReader();let packet;
   let seq2=Array.from(seq);
   if(test==='invalid') for(const ix of [16,25,30,38,51,60,69,72])seq2[ix]^=2;
   const start=500;
   for(let tick=0,t=0;t<start+seq.length*period+300;t+=1000/30+[0,-4,3,2,-1][(tick++ + seed)%5]){
     const dt=t-start-seed*2,s=Math.floor(dt/period),pos=dt-s*period;
     if(test==='sparse'&&s>=0&&s<seq.length&&pos>=on&&pos<period-37&&(s+seed)%9<4) continue;
     let color=s>=0&&s<seq.length&&pos<on?colors[seq2[s]]:null;
     if(test==='glitch'&&color&&pos>=33&&pos<70&&(s+seed)%7===0)color=null;
     const result=r.observe(color,t);
     if(result){assert.equal(new TextDecoder().decode(Uint8Array.from(result.data)),'안녕');packet=result;break}
   }
   stats[test]+=+!!packet;
 }
 return stats;
}
const candidate=run(load('dist'));
console.log('Candidate / 48 per group:',candidate);
if(process.env.LUMA_BASELINE)console.log('Baseline:',run(load(process.env.LUMA_BASELINE)));
assert.equal(candidate.clean,48);
assert.equal(candidate.invalid,0);
assert.equal(candidate.sparse,48);assert.equal(candidate.glitch,48);
