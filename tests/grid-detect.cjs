// Acquisition and rejection: four finders anywhere, at any rotation or scale,
// must lock and read — while three finders, four finders without a calibration
// strip, and a strip without finders must never produce a lock.
const assert = require('node:assert/strict');
const { gridAPI, downscale, cropper } = require('./lib/scene.cjs');
const api = gridAPI(['GridTracker', 'gridFrames', 'gridRenderSprite', 'gridCornersHomography', 'gridDetect',
  'gridFinders', 'gridQuadCandidates', 'gridLockOf', 'gridModuleColor']);

const W = 640, H = 480;
const frame = api.gridFrames([21, 34, 55, 89], new TextEncoder().encode('DETECT'))[2];

function scene() {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 40 + (x % 17); rgba[pixel + 1] = 46 + (y % 13); rgba[pixel + 2] = 54; rgba[pixel + 3] = 255;
  }
  const box = (x0, y0, w, h, color) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const pixel = (y * W + x) * 4;
      rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2];
    }
  };
  box(6, 10, 90, 130, [140, 70, 60]);
  box(520, 16, 80, 96, [60, 120, 90]);
  box(30, 350, 140, 96, [30, 40, 90]);
  return rgba;
}
function quad(cx, cy, size, rotation) {
  const half = size / 2, cos = Math.cos(rotation), sin = Math.sin(rotation);
  return [[-half, -half], [half, -half], [half, half], [-half, half]]
    .map(([x, y]) => ({ x: cx + x * cos - y * sin, y: cy + x * sin + y * cos }));
}
// The page builds a coarse frame at about 180 px and then pulls a crop from the
// same camera frame; both steps are reproduced here.
function look(rgba) {
  const coarse = downscale(rgba, W, H, 3);
  return { coarse, pull: cropper(rgba, W, H) };
}

// 1) anywhere, rotated, scaled — the transform reads the frame exactly
const cases = [[320, 240, 300, 0], [190, 140, 200, .5], [450, 340, 240, -.35], [170, 320, 170, 1.05], [460, 160, 190, 2.2]];
for (const [cx, cy, size, rotation] of cases) {
  const rgba = scene();
  api.gridRenderSprite(rgba, W, H, api.gridCornersHomography(quad(cx, cy, size, rotation)), frame.cells);
  const { coarse, pull } = look(rgba);
  const tracker = new api.GridTracker();
  const result = tracker.step(coarse.pixels, coarse.width, coarse.height, 0, pull);
  assert.ok(['reading', 'message'].includes(result.status), `lock at ${cx},${cy} rot ${rotation}: ${result.status}`);
  assert.equal(result.frame?.seq, frame.seq, 'sequence read at rotation ' + rotation);
  assert.deepEqual(Array.from(result.frame.bytes), Array.from(frame.bytes), 'packet read at rotation ' + rotation);
  assert.ok(result.quad && result.quad.length === 4, 'a quad is reported for the overlay');
  assert.ok(result.quality > .3, 'quality reported at rotation ' + rotation + ': ' + result.quality);
}

// 2) three finders are not enough any more: the fourth correspondence is what
// makes the projective fit honest, so a three-finder shape must not lock.
{
  const rgba = scene();
  const fill = (x0, y0, w, h, color) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const pixel = (y * W + x) * 4;
      rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2];
    }
  };
  const finder = (x, y, module) => {
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) {
      const ring = Math.max(Math.abs(i - 3), Math.abs(j - 3));
      fill(x + i * module, y + j * module, module, module, ring === 3 || ring <= 1 ? [0, 0, 0] : [255, 255, 255]);
    }
  };
  fill(60, 40, 300, 240, [255, 255, 255]);
  finder(70, 50, 9); finder(200, 50, 9); finder(70, 180, 9);
  const found = api.gridFinders(rgba, W, H);
  assert.ok(found.finders.length >= 3, 'the three-finder decoy does have three finders');
  assert.equal(api.gridQuadCandidates(found.finders).length, 0, 'three finders cannot form a quad');
  assert.equal(api.gridDetect(rgba, W, H).h, undefined, 'no lock from three finders');

  // 3) four finders but no calibration strip: geometrically a perfect quad,
  // still refused — this is what keeps posters and windows out.
  finder(200, 180, 9);
  const four = api.gridFinders(rgba, W, H);
  const candidates = api.gridQuadCandidates(four.finders);
  assert.ok(candidates.length > 0, 'four finders do form a candidate quad');
  assert.equal(api.gridLockOf(rgba, W, H, candidates[0], 1), null, 'without a strip the quad must not lock');
  assert.equal(api.gridDetect(rgba, W, H).h, undefined, 'no lock without calibration');
}

// 4) a strip alone is not a symbol either
{
  const rgba = scene();
  for (let y = 160; y < 340; y++) for (let x = 240; x < 420; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 255; rgba[pixel + 1] = 255; rgba[pixel + 2] = 255;
  }
  for (let y = 160; y < 340; y++) for (let x = 350; x < 396; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 0; rgba[pixel + 1] = 0; rgba[pixel + 2] = 0;
  }
  const { coarse } = look(rgba);
  const tracker = new api.GridTracker();
  const result = tracker.step(coarse.pixels, coarse.width, coarse.height, 0);
  assert.equal(result.status, 'searching', 'white and black blocks with no finders do not lock');
}

// 5) size gate: a symbol too small to sample must not pretend to be locked
{
  const rgba = scene();
  api.gridRenderSprite(rgba, W, H, api.gridCornersHomography(quad(320, 240, 44, 0)), frame.cells);
  const { coarse, pull } = look(rgba);
  const tracker = new api.GridTracker();
  const result = tracker.step(coarse.pixels, coarse.width, coarse.height, 0, pull);
  assert.ok(['searching', 'toosmall'].includes(result.status), 'a 44 px symbol is not locked: ' + result.status);
}

// 6) half a symbol in frame: nothing may complete from it
{
  const rgba = scene();
  api.gridRenderSprite(rgba, W, H, api.gridCornersHomography(quad(-120, 240, 260, 0)), frame.cells);
  const { coarse, pull } = look(rgba);
  const tracker = new api.GridTracker();
  const result = tracker.step(coarse.pixels, coarse.width, coarse.height, 0, pull);
  assert.notEqual(result.status, 'message', 'half a symbol cannot complete a message');
}

console.log('Spatial grid v3 acquisition: rotation, scale, position, quad requirement, decoy rejection and size gate PASS');
