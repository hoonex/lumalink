// Synthetic camera end-to-end: a phone screen showing Spatial Grid v3 frames,
// filmed by a shaking camera in a room where a person keeps moving and the
// light keeps drifting. Nothing outside the locked symbol may influence the
// read, and the lock has to survive the shaking rather than re-acquire.
const assert = require('node:assert/strict');
const { gridAPI, makeRoom, quadOf, expose, soften, noise, seeded, downscale, cropper } = require('./lib/scene.cjs');
const api = gridAPI(['GridTracker', 'gridFrames', 'gridRenderSprite', 'gridCornersHomography']);

const W = 480, H = 360, FPS = 24;
const message = '공간 그리드 v3 테스트 42';
const data = new TextEncoder().encode(message);
const frames = api.gridFrames([11, 78, 133], data);
const passMs = frames.length * 170 + 260;

const room = makeRoom(W, H);
const random = seeded(20261206);
const tracker = new api.GridTracker();
let now = 0, pass = 1, caught = null, wrong = 0, reads = 0, samples = 0;
const outcomes = {};
const started = performance.now();

while (now < 16000 && !caught) {
  const elapsedPass = now - (pass - 1) * passMs;
  let displayed = null;
  if (elapsedPass >= 200) {
    const slot = Math.floor((elapsedPass - 200) / 170);
    if (slot < frames.length) displayed = frames[slot].cells;
  }
  const frame = room(now);
  // Hand shake at two frequencies, plus the slow tilt of a phone held in the air.
  const shakeX = Math.sin(now / 170) * 4 + Math.sin(now / 61) * 1.5;
  const shakeY = Math.cos(now / 210) * 3 + Math.cos(now / 83) * 1.2;
  const tilt = 9 * Math.PI / 180 * Math.sin(now / 1700);
  const size = 230 * (1 + .012 * Math.sin(now / 2400));
  const corners = quadOf(W * .5 + 18 * Math.sin(now / 2600) + shakeX, H * .5 + 12 * Math.cos(now / 3100) + shakeY,
    size, tilt, .06 * Math.sin(now / 2200));
  if (displayed) api.gridRenderSprite(frame, W, H, api.gridCornersHomography(corners), displayed);
  const gain = [.94 + .1 * Math.sin(now / 1900), .96 + .08 * Math.sin(now / 2300 + 1), 1 + .05 * Math.sin(now / 1700 + 2)];
  let camera = expose(frame, gain);
  camera = soften(camera, W, H, 1);
  camera = noise(camera, random, 6);
  const coarse = downscale(camera, W, H, 3);
  const result = tracker.step(coarse.pixels, coarse.width, coarse.height, now, cropper(camera, W, H, 300));
  samples++;
  outcomes[result.status] = (outcomes[result.status] || 0) + 1;
  if (result.status === 'reading') reads++;
  if (result.status === 'message') {
    if (result.message !== message) wrong++;
    else caught = { at: now, pass, quality: result.quality, repaired: result.frame?.repaired };
  }
  now += 1000 / FPS + (random() - .5) * 4;
  if (now > pass * passMs) pass++;
}

const report = {
  received: caught ? message : null, wrong, samples, reads,
  seconds: caught ? +(caught.at / 1000).toFixed(2) : null,
  pass, outcomes, stats: tracker.stats, elapsedMs: Math.round(performance.now() - started)
};
console.log(JSON.stringify(report));
assert.ok(caught, 'grid message must be received: ' + JSON.stringify(report));
assert.equal(wrong, 0, 'no wrong message may complete');
assert.ok(reads > samples * .3, 'lock must hold through shake and clutter: ' + JSON.stringify(report));
assert.ok(tracker.stats.lost < samples * .25, 'the lock is tracked, not re-acquired every frame');
console.log('Grid synthetic camera E2E (moving person + camera shake + tilt + exposure drift): PASS in ' +
  (caught.at / 1000).toFixed(2) + ' s');
