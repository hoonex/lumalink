const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = ['codec','tracker','fec','screen','calibration'].map(name=>fs.readFileSync('dist/'+name+'.js','utf8')).join('\n');
const api = vm.runInNewContext(source+'\n({CalibratedScreenReader,screenPackets,transmitScreenPackets,SCREEN_COLORS})',{TextEncoder,TextDecoder});
const colors=api.SCREEN_COLORS.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
function read(symbols){
  const r=new api.CalibratedScreenReader();let packet,at;
  symbols.forEach((symbol,i)=>{
    for(let j=0;j<7;j++){
      const result=r.observe(j<4?colors[symbol]:null,(i*7+j)*32);
      if(result){packet=result;at=i+1;}
    }
  });
  return {packet,at};
}
for(let length=1;length<=8;length++){
  const data=Uint8Array.from({length},(_,i)=>i*31),tag=[3,6,1,9];
  const symbols=Array.from(api.transmitScreenPackets(data,tag)[0]);
  const clean=read(symbols);
  assert.deepEqual(Array.from(clean.packet.data),Array.from(data));
  assert.equal(clean.at,symbols.length-16);
  const damaged=symbols.slice();damaged[10]^=2;damaged[32]^=1;
  assert.deepEqual(Array.from(read(damaged).packet.data),Array.from(data));
  assert.equal(read(symbols.slice(7)).packet.tag.join(','),tag.join(','));
}
const original=api.screenPackets(new TextEncoder().encode('확인'),[1,2,3,4])[0];
assert(!read(original.slice(7,72)).packet);
assert.equal(new TextDecoder().decode(Uint8Array.from(read(original.slice(7)).packet.data)),'확인');
console.log('Short lengths 1–8, early CRC, two corrupt bytes, late entry and truncated legacy packet PASS');
