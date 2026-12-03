const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const sourceDir = process.env.LUMA_SOURCE_DIR || 'dist';
let source = ['codec', 'tracker', 'fec', 'screen', 'calibration']
  .map(name => fs.readFileSync(path.join(sourceDir, name + '.js'), 'utf8')).join('\n');
source = source.replace('const WIDTH = 160, HEIGHT = 120;', 'const WIDTH = 64, HEIGHT = 48;');
const api = vm.runInNewContext(source + '\n({ScreenTracker, screenPackets, fecEncode, fecDecodeErasures:typeof fecDecodeErasures==="function"?fecDecodeErasures:null, SCREEN_COLORS, WIDTH, HEIGHT})', {TextEncoder, TextDecoder});

if (api.fecDecodeErasures) {
  const original = Array.from({length:18}, (_, index) => (index * 37 + 21) & 255);
  const encoded = api.fecEncode(original);
  let covered = 0;
  for (let a=0; a<22; a++) for (let b=a+1; b<22; b++) {
    for (let c=b+1; c<22; c++) for (let d=c+1; d<22; d++) {
      assert.deepEqual(Array.from(api.fecDecodeErasures(encoded, [a,b,c,d])), original);
      covered++;
    }
    for (let extra=0; extra<22; extra++) {
      if (extra === a || extra === b) continue;
      const corrupt = Array.from(encoded);
      corrupt[extra] ^= 0xa5;
      assert.deepEqual(Array.from(api.fecDecodeErasures(corrupt, [a,b])), original);
    }
  }
  assert.equal(covered, 7315);
  assert.equal(api.fecDecodeErasures(encoded, [1,2,3,4,5]), null);
  assert.equal(api.fecDecodeErasures(encoded, [6,6]), null);
  console.log('All 7,315 four-erasure combinations and 4,620 two-erasure plus one-error combinations PASS');
}

const palette = api.SCREEN_COLORS.map(hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)));
const symbols = api.screenPackets(new TextEncoder().encode('안녕'), [35,7,22,19])[0];
function trial({removed=[],changed=[],fps=30,offset=0,jitter=false,extra=false,repeats=1}) {
  const tracker = new api.ScreenTracker();
  const pixels = new Uint8ClampedArray(api.WIDTH * api.HEIGHT * 4);
  let now = offset, timeline = 0, tick = 0, received = null, repaired = 0;
  function hold(symbol, duration) {
    timeline += duration;
    while (now < timeline) {
      for (let p=0; p<pixels.length; p+=4) {
        pixels[p]=67; pixels[p+1]=43; pixels[p+2]=79; pixels[p+3]=255;
      }
      if (symbol >= 0) {
        const x = Math.round(27+Math.sin(now/900)*4);
        const y = Math.round(24+Math.cos(now/1300)*3);
        for (let row=y-2; row<=y+2; row++) for (let col=x-2; col<=x+2; col++) {
          const p = (row*api.WIDTH+col)*4;
          for (let c=0; c<3; c++) pixels[p+c] += Math.round(palette[symbol][c]*.55);
        }
      }
      const result = tracker.frame(pixels, now);
      if (result.message !== undefined) { received = result.message; repaired = result.repairedBytes||0; }
      now += 1000/fps+(jitter?[0,7,-4,4,-7][tick++%5]:0);
    }
  }
  for (let pass=0;pass<repeats;pass++) {
    hold(-1,500);
    for (const [index, symbol] of symbols.entries()) {
      const slot = index-10;
      hold(pass===0&&removed.includes(slot)?-1:pass===0&&changed.includes(slot)?(symbol+1)%4:symbol,120);
      if (extra && pass===0 && slot===12) { hold(-1,44); hold(2,56); }
      else hold(-1,100);
    }
  }
  hold(-1,600);
  return {received,repaired};
}
const cases = [
  ['one lost pulse at 30 fps', {removed:[20]}, 1],
  ['one whole byte of pulses', {removed:[20,21,22,23]}, 1],
  ['four lost pulses in distinct bytes with camera jitter', {removed:[9,26,49,72],jitter:true}, 4],
  ['two lost positions plus one incorrect byte at 24 fps', {removed:[9,26],changed:[40,41],fps:24,offset:17}, 2],
  ['low camera rate and a lost pulse', {removed:[20],fps:15,offset:24}, 1],
  ['beyond parity budget fails cleanly', {removed:[9,22,35,48,61]}, 0],
  ['missing tail is not inferred without a later pulse', {removed:[87]}, 0],
  ['unexpected extra pulse never produces a false payload', {extra:true}, null],
  ['long occlusion retries on the next clear pass', {removed:Array.from({length:20},(_,i)=>i+16),repeats:2}, 0]
];
let passed = 0;
for (const [name, options, count] of cases) {
  if (process.env.LUMA_CASE && !name.includes(process.env.LUMA_CASE)) continue;
  const actual = trial(options);
  let valid;
  if (count === null) valid = actual.received === null || actual.received === '안녕';
  else if (count || options.repeats) valid = actual.received === '안녕' && actual.repaired === count;
  else valid = actual.received === null && actual.repaired === 0;
  if (valid) passed++;
  console.log((valid?'PASS ':'FAIL ')+name+' '+JSON.stringify(actual));
}
assert.equal(passed,cases.filter(([name])=>!process.env.LUMA_CASE||name.includes(process.env.LUMA_CASE)).length);
