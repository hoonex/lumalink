// Synthetic camera end-to-end: a phone screen showing Spatial Grid v2 frames,
// filmed by a shaking camera in a room where a person keeps moving and
// posters keep shifting with the light. Nothing outside the locked symbol may
// influence the read.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '..', 'dist', 'grid.js'), 'utf8');
const api = new Function(source + `
return {GridTracker,gridStream,gridFrames,gridRenderSprite};`)();

const W = 480, H = 360, FPS = 24;
let seed = 20261205;
function random() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }

function room(now) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const pixel = (y * W + x) * 4;
    const floor = y > H * .72;
    const base = floor ? [62, 52, 44] : [44, 48, 56];
    const glow = 30 * Math.max(0, 1 - Math.hypot(x - W * .25, y - H * .35) / (W * .7));
    rgba[pixel] = base[0] + glow; rgba[pixel + 1] = base[1] + glow; rgba[pixel + 2] = base[2] + glow; rgba[pixel + 3] = 255;
  }
  const poster = (x0, y0, w, h, color) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const pixel = (y * W + x) * 4;
      rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2];
    }
  };
  poster(18, 26, 96, 128, [148, 66, 52]);
  poster(392, 44, 70, 96, [36, 108, 120]);
  // The person: a bright shirt whose colour keeps changing, swaying widely.
  const px = W * .33 + Math.sin(now / 900) * 62, py = H * .46 + Math.cos(now / 1300) * 24;
  const shirt = [Math.round(120 + 90 * Math.sin(now / 500)), Math.round(110 + 90 * Math.cos(now / 700)), 120];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - px) / 64, dy = (y - py) / 100;
    if (dx * dx + dy * dy < 1) {
      const pixel = (y * W + x) * 4;
      const shade = 1 - Math.min(1, Math.hypot(dx, dy) * .45);
      rgba[pixel] = shirt[0] * shade; rgba[pixel + 1] = shirt[1] * shade; rgba[pixel + 2] = shirt[2] * shade;
    }
    if (((x - px) / 27) ** 2 + ((y - py + 116) / 29) ** 2 < 1) {
      const pixel = (y * W + x) * 4;
      rgba[pixel] = 198; rgba[pixel + 1] = 160; rgba[pixel + 2] = 136;
    }
  }
  return rgba;
}

function expose(frame, gain, chroma) {
  const out = new Uint8ClampedArray(frame.length);
  for (let index = 0; index < frame.length; index += 4) {
    out[index] = Math.min(255, frame[index] * gain[0] * chroma[0] + 7);
    out[index + 1] = Math.min(255, frame[index + 1] * gain[1] * chroma[1] + 7);
    out[index + 2] = Math.min(255, frame[index + 2] * gain[2] * chroma[2] + 7);
    out[index + 3] = 255;
  }
  return out;
}
// Mild 2x2 area integration: what a small lens does to a 300 px screen.
function soften(frame) {
  const out = new Uint8ClampedArray(frame.length);
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const index = ((y + dy) * W + x + dx) * 4;
      const a = index, b = index + 4, c = index + W * 4, d = index + W * 4 + 4;
      const right = x + dx + 1 < W, down = y + dy + 1 < H;
      for (let channel = 0; channel < 3; channel++) {
        let total = frame[a + channel], count = 1;
        if (right) { total += frame[b + channel]; count++; }
        if (down) { total += frame[c + channel]; count++; }
        if (right && down) { total += frame[d + channel]; count++; }
        out[index + channel] = total / count;
      }
      out[index + 3] = 255;
    }
  }
  return out;
}
function downscale(frame) {
  const out = new Uint8ClampedArray(160 * 120 * 4);
  for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
      const index = ((y * 3 + dy) * W + (x * 3 + dx)) * 4;
      r += frame[index]; g += frame[index + 1]; b += frame[index + 2];
    }
    const index = (y * 160 + x) * 4;
    out[index] = r / 9; out[index + 1] = g / 9; out[index + 2] = b / 9; out[index + 3] = 255;
  }
  return { pixels: out, width: 160, height: 120 };
}
function cropper(frame) {
  return rect => {
    const x0 = Math.max(0, Math.floor(rect.x * W)), y0 = Math.max(0, Math.floor(rect.y * H));
    const x1 = Math.min(W, Math.ceil((rect.x + rect.w) * W)), y1 = Math.min(H, Math.ceil((rect.y + rect.h) * H));
    const width = Math.max(8, x1 - x0), height = Math.max(8, y1 - y0);
    const scale = Math.min(3, Math.max(1, 300 / Math.max(width, height)));
    const outW = Math.max(8, Math.round(width * scale)), outH = Math.max(8, Math.round(height * scale));
    const out = new Uint8ClampedArray(outW * outH * 4);
    for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
      const sx = Math.min(W - 1, x0 + Math.floor(x * width / outW));
      const sy = Math.min(H - 1, y0 + Math.floor(y * height / outH));
      const from = (sy * W + sx) * 4, to = (y * outW + x) * 4;
      out[to] = frame[from]; out[to + 1] = frame[from + 1]; out[to + 2] = frame[from + 2]; out[to + 3] = 255;
    }
    return { pixels: out, width: outW, height: outH };
  };
}

const message = '공간 그리드 v2 테스트 42';
const data = new TextEncoder().encode(message);
const stream = api.gridStream([11, 78, 133, 204], data);
const frames = api.gridFrames(stream);
const passMs = frames.length * 175 + 260;

const tracker = new api.GridTracker();
let now = 0, pass = 1, caught = null, wrong = 0, reads = 0, samples = 0;
const outcomes = {};
let started = performance.now();

while (now < 14000 && !caught) {
  const elapsedPass = now - (pass - 1) * passMs;
  let displayed = null;
  if (elapsedPass >= 200) {
    const slot = Math.floor((elapsedPass - 200) / 175);
    if (slot < frames.length) displayed = frames[slot].cells;
  }
  const frame = room(now);
  const shakeX = Math.sin(now / 170) * 4 + Math.sin(now / 61) * 1.5;
  const shakeY = Math.cos(now / 210) * 3 + Math.cos(now / 83) * 1.2;
  const scale = 300 * (1 + .012 * Math.sin(now / 2400));
  const tilt = .05 * Math.sin(now / 1700);
  const cx = W * .63 + 30 * Math.sin(now / 2600) + shakeX;
  const cy = H * .5 + 20 * Math.cos(now / 3100) + shakeY;
  const module = scale / 18;
  const ux = Math.cos(tilt) * module, uy = Math.sin(tilt) * module;
  const vx = -Math.sin(tilt) * module, vy = Math.cos(tilt) * module;
  const transform = { ox: cx - 5.5 * (ux + vx), oy: cy - 5.5 * (uy + vy), ux, uy, vx, vy };
  if (displayed) api.gridRenderSprite(frame, W, H, transform, displayed);
  const gain = [.94 + .1 * Math.sin(now / 1900), .96 + .08 * Math.sin(now / 2300 + 1), 1 + .05 * Math.sin(now / 1700 + 2)];
  const chroma = [1 + .05 * Math.sin(now / 3000), 1, 1 - .05 * Math.sin(now / 2700)];
  const camera = soften(expose(frame, gain, chroma));
  for (let index = 0; index < camera.length; index += 4) {
    const noise = (random() - .5) * 6;
    camera[index] = Math.max(0, Math.min(255, camera[index] + noise));
    camera[index + 3] = 255;
  }
  const coarse = downscale(camera);
  const result = tracker.step(coarse.pixels, coarse.width, coarse.height, now, cropper(camera));
  samples++;
  outcomes[result.status] = (outcomes[result.status] || 0) + 1;
  if (result.status === 'reading') reads++;
  if (result.status === 'message') {
    if (result.message !== message) wrong++;
    else caught = { at: now, pass, bytes: result.bytes };
  }
  now += 1000 / FPS + (random() - .5) * 4;
  if (now > pass * passMs) pass++;
}

const seconds = caught ? (caught.at / 1000).toFixed(2) : 'never';
const report = { received: caught ? message : null, wrong, samples, reads, seconds, pass, outcomes, frames: frames.length, elapsedMs: Math.round(performance.now() - started) };
console.log(JSON.stringify(report));
assert.ok(caught, 'grid message must be received: ' + JSON.stringify(report));
assert.equal(wrong, 0, 'no wrong message may complete');
assert.ok(reads > samples * .3, 'lock must hold through shake and clutter: ' + JSON.stringify(report));
console.log('Grid synthetic camera E2E (moving person + camera shake + drift): PASS in ' + seconds + ' s');
