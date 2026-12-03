const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=['codec','tracker','fec','screen','calibration'].map(name=>fs.readFileSync('dist/'+name+'.js','utf8')).join('\n');
const api=vm.runInNewContext(source+'\n({ScreenReader,CalibratedScreenReader,screenPackets,SCREEN_COLORS,SCREEN_STRONG_SYNC,colorFeature,learnPalette})',{TextEncoder,TextDecoder});
const tag=[12,34,56,78],payload=new TextEncoder().encode('안녕');
const original=Array.from(api.screenPackets(payload,tag)[0]);
function parse(symbols){
 const reader=new api.ScreenReader();let now=0,result;
 for(const symbol of symbols){reader.sample(-1,now);now+=140;const packet=reader.sample(symbol,now);if(packet)result=packet;now+=140}
 return result;
}
for(const positions of [[0,6],[2,9],[8,12],[16,21]]){
 const symbols=original.slice();
 for(const byte of positions)for(let pair=0;pair<4;pair++)symbols[10+byte*4+pair]^=3;
 const result=parse(symbols);
 assert(result);assert.equal(result.data.join(','),Array.from(payload).join(','));assert.equal(result.tag.join(','),tag.join(','));
}
console.log('Full packet path recovers damaged header, text, CRC and parity bytes PASS');
const reader=new api.CalibratedScreenReader(),palette=api.SCREEN_COLORS.map(hex=>[1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)));
let now=0,result,history=[];
for(const [index,symbol] of original.entries()){
 let rgb=palette[symbol];
 // Same intended red, varying tint during synchronization. Fixed classification remains valid.
 if(index<10&&symbol===0)rgb=index===0?[255,48,128]:[255,48,48];
 if(index<10)history.push(api.colorFeature(rgb));
 for(let sample=0;sample<4;sample++){reader.sample(rgb,now);now+=33}
 const packet=reader.sample(null,now);if(packet)result=packet;now+=140;
}
assert.equal(api.learnPalette(history,api.SCREEN_STRONG_SYNC),null);
assert(result);assert.equal(result.data.join(','),Array.from(payload).join(','));
assert.equal(reader.calibrated,true);
console.log('A unique color outlier in synchronization is excluded while learning the palette PASS');
const independent=new api.CalibratedScreenReader();let independentTime=0,independentResult;
for(const [index,symbol] of original.entries()){
 let rgb=palette[symbol];
 if(index===0)rgb=[255,48,128];if(index===2)rgb=[128,80,255];
 for(let sample=0;sample<4;sample++){independent.sample(rgb,independentTime);independentTime+=33}
 const packet=independent.sample(null,independentTime);if(packet)independentResult=packet;independentTime+=140;
}
assert(independentResult);assert.equal(independentResult.data.join(','),Array.from(payload).join(','));assert.equal(independent.calibrated,false);
console.log('Ambiguous training with two color outliers retains independent fixed-color decoding PASS');
const broken=original.slice();
for(const byte of [1,8,12])for(let pair=0;pair<4;pair++)broken[10+byte*4+pair]^=3;
assert.equal(parse(broken),undefined);
console.log('Reject damage beyond correction budget using CRC16 PASS');
