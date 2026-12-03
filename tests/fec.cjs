const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const code=fs.readFileSync('dist/fec.js','utf8');
const {fecEncode,fecDecode,fecEvaluate,FEC_EXP}=vm.runInNewContext(code+'\n({fecEncode,fecDecode,fecEvaluate,FEC_EXP})');
const data=Array.from({length:18},(_,index)=>(index*37+21)&255);
const encoded=fecEncode(data);
for(let root=0;root<4;root++)assert.equal(fecEvaluate(encoded,FEC_EXP[root]),0);
for(let first=0;first<22;first++){
  for(let second=first+1;second<22;second++){
    const corrupted=encoded.slice();corrupted[first]^=0x59;corrupted[second]^=0xe3;
    assert.equal(fecDecode(corrupted).join(','),data.join(','));
  }
}
console.log('Reed-Solomon parity and all 231 two-byte error positions PASS');
