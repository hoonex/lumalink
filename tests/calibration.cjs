const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function runtime() {
  let source = ['codec', 'tracker', 'fec', 'screen', 'calibration']
    .map(name => fs.readFileSync('dist/' + name + '.js', 'utf8')).join('\n');
  // A smaller image keeps the algorithm tests fast. Browser QA uses the full capture size.
  source = source.replace('const WIDTH = 160, HEIGHT = 120;', 'const WIDTH = 64, HEIGHT = 48;');
  return vm.runInNewContext(source + '\n({ScreenTracker,OpticalTracker,CalibratedScreenReader,screenPackets,SCREEN_COLORS,WIDTH,HEIGHT,crc,pulses,UNIT})',
    {TextEncoder, TextDecoder, Uint8Array, Int8Array, Int32Array, Uint8ClampedArray, Set});
}

function videoTrial(api, options = {}) {
  const tracker = new api.ScreenTracker();
  const palette = api.SCREEN_COLORS.map(hex => [1, 3, 5].map(index =>
    parseInt(hex.slice(index, index + 2), 16)));
  const data = new TextEncoder().encode(options.message || '안녕');
  const packets = api.screenPackets(data, [1, 2, 3, 4]);
  let now = 0, result, calibrated = false, firstSync = null;
  let prior = -1, dropped = false;

  function paint(symbol, duration, transition = false) {
    const end = now + duration;
    while (now < end) {
      const pixels = new Uint8ClampedArray(api.WIDTH * api.HEIGHT * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = 31; pixels[i + 1] = 33; pixels[i + 2] = 35; pixels[i + 3] = 255;
      }
      const x = Math.round(api.WIDTH * (options.moving ? 0.45 + 0.1 * Math.sin(now / 1300) : 0.45));
      const y = Math.round(api.HEIGHT * (0.45 + 0.08 * Math.cos(now / 1500)));
      if (symbol >= 0) {
        const color = palette[symbol];
        const previous = prior >= 0 ? palette[prior] : [8, 8, 8];
        const radius = options.small ? 1 : 5;
        for (let py = y - radius; py <= y + radius; py++) {
          for (let px = x - radius; px <= x + radius; px++) {
            const index = (py * api.WIDTH + px) * 4;
            for (let channel = 0; channel < 3; channel++) {
              let value = transition
                ? color[channel] * 0.35 + previous[channel] * 0.65 : color[channel];

              pixels[index + channel] = value;
            }
          }
        }
      }
      if (options.warm) {
        for (let pixel=0;pixel<pixels.length;pixel+=4) {
          for (let channel=0;channel<3;channel++) {
            pixels[pixel+channel]=Math.min(255,pixels[pixel+channel]*[2,0.45,0.6][channel]+9);
          }
        }
      }
      const found = tracker.frame(pixels, now);
      if (found.locked && firstSync === null) firstSync = now;
      if (found.calibrated) calibrated = true;
      if (found.message !== undefined) result = found.message;
      now += 1000 / (options.fps || 30);
    }
  }

  paint(-1, 500);
  for (let repeat = 0; repeat < (options.repeats || 1); repeat++) {
    for (let index = 0; index < packets.length; index++) {
      if (options.dropChunk && repeat === 0 && index === 1) { dropped = true; continue; }
      for (const symbol of packets[index]) {
        if (options.transitions) paint(symbol, 1000 / 30, true);
        paint(symbol, options.transitions ? 106 : 140);
        paint(-1, options.gap || 100);
        prior = symbol;
      }
      paint(-1, 500);
    }
  }
  return {result, calibrated, firstSync, elapsed: now, dropped};
}

const api = runtime();
for (const [name, options] of [
  ['clean moving emitter', {moving: true}],
  ['camera white balance', {warm: true}],
  ['transition blending', {warm: true, transitions: true, moving: true}],
  ['small distant-looking source', {warm: true, small: true, moving: true}],
  ['15fps frame delivery', {warm: true, fps: 15}]
]) {
  const actual = videoTrial(api, options);
  assert.equal(actual.result, options.message || '안녕', name);
  assert(actual.calibrated, name + ' must learn the observed palette');
  console.log(name + ' PASS, first sync ' + Math.round(actual.firstSync) + 'ms');
}

const collector = new api.ScreenTracker();
const text = '중간 조각 재수신';
const chunks = api.screenPackets(new TextEncoder().encode(text), [5, 6, 7, 8]);
const reader = new api.CalibratedScreenReader();
const colors = api.SCREEN_COLORS.map(hex => [1, 3, 5].map(index => parseInt(hex.slice(index,index+2),16)));
let clock = 0, complete;
function sendChunk(symbols) {
  for (const symbol of symbols) {
    for(let sample=0;sample<3;sample++) {
      reader.sample(colors[symbol], clock);clock+=33;
    }
    const packet=reader.sample(null,clock);clock+=140;
    if(packet)complete=collector.collect(packet,clock);
  }
}
for(let index=0;index<chunks.length;index++)if(index!==1)sendChunk(chunks[index]);
assert.equal(complete.message,undefined);
assert(complete.bytes>0);
sendChunk(chunks[1]);
assert.equal(complete.message,text);
console.log('Keep learned colors and verified chunks across a missing middle packet PASS');

const legacy = new api.OpticalTracker();
const legacyTag=[10,20,30,40];
let legacyClock=0,legacyResult;
function legacyRun(color,duration) {
  const end=legacyClock+duration;
  while(legacyClock<end) {
    const pixels=new Uint8ClampedArray(api.WIDTH*api.HEIGHT*4);
    const gray=new Uint8Array(api.WIDTH*api.HEIGHT).fill(8);
    for(let y=18;y<30;y++)for(let x=20;x<32;x++) {
      const index=y*api.WIDTH+x;
      for(let channel=0;channel<3;channel++)pixels[index*4+channel]=color[channel];
      gray[index]=(color[0]+2*color[1]+color[2])/4;
    }
    const found=legacy.frame(gray,legacyClock,pixels);
    if(found.message!==undefined)legacyResult=found;
    legacyClock+=1000/30;
  }
}
legacyRun([8,8,8],500);
for(const duration of api.pulses(new TextEncoder().encode('Hi'),legacyTag)){
  legacyRun(duration>api.UNIT*1.5?[80,255,112]:[68,112,255],duration);
  legacyRun([8,8,8],api.UNIT);
}
assert.equal(legacyResult.message,'Hi');
assert.equal(legacyResult.receipt.join(','),legacyTag.join(','));
console.log('Existing two-color protocol remains reachable through OpticalTracker PASS');
