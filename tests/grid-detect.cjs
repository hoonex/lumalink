// Finder acquisition and rejection: the three corner markers must be found
// anywhere in the frame at any rotation, while a decoy pattern with the same
// finders but no calibration block must never win the lock.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '..', 'dist', 'grid.js'), 'utf8');
const api = new Function(source + `
return {GridTracker,gridStream,gridFrames,gridRenderSprite,gridDetect,gridReadCal,gridAffineFrom,gridFinders,gridChooseTriple,gridLockOf,gridModuleColor};`)();

const W = 400, H = 300;
const frame = api.gridFrames(api.gridStream([21, 34, 55, 89], new TextEncoder().encode('DETECT')))[2];

function scene() {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 40 + (x % 17); rgba[pixel + 1] = 46 + (y % 13); rgba[pixel + 2] = 54; rgba[pixel + 3] = 255;
  }
  // busy clutter: posters, a window, a chair
  const box = (x0, y0, w, h, color) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const pixel = (y * W + x) * 4;
      rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2];
    }
  };
  box(4, 6, 60, 90, [140, 70, 60]);
  box(330, 12, 50, 60, [60, 120, 90]);
  box(20, 220, 90, 60, [30, 40, 90]);
  return rgba;
}
const transform = (cx, cy, size, rotation) => {
  const module = size / 18, cos = Math.cos(rotation), sin = Math.sin(rotation);
  const ux = module * cos, uy = module * sin, vx = -module * sin, vy = module * cos;
  return { ox: cx - 5.5 * (ux + vx), oy: cy - 5.5 * (uy + vy), ux, uy, vx, vy };
};

// 1) driven across the frame, rotated and scaled
const cases = [[200, 150, 180, 0], [120, 90, 120, .5], [280, 210, 150, -.35], [90, 230, 100, 1.05], [300, 80, 130, 2.2]];
for (const [cx, cy, size, rotation] of cases) {
  const rgba = scene();
  api.gridRenderSprite(rgba, W, H, transform(cx, cy, size, rotation), frame.cells);
  const tracker = new api.GridTracker();
  const result = tracker.step(rgba, W, H, 0);
  assert.ok(['reading', 'locked'].includes(result.status), `lock at ${cx},${cy} rot ${rotation}: ${result.status}`);
  assert.equal(result.frame?.seq, frame.seq, 'sequence read at ' + rotation);
  assert.equal(result.frame?.a, frame.a);
  assert.equal(result.frame?.b, frame.b);
}

// 2) a decoy: three finder squares but no white/black/RGB calibration block
{
  const rgba = scene();
  const drawFinder = (x, y, module) => {
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) {
      const ring = Math.max(Math.abs(i - 3), Math.abs(j - 3));
      const color = ring === 3 || ring <= 1 ? [0, 0, 0] : [255, 255, 255];
      for (let dy = 0; dy < module; dy++) for (let dx = 0; dx < module; dx++) {
        const px = x + i * module + dx, py = y + j * module + dy;
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        const pixel = (py * W + px) * 4;
        rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2];
      }
    }
  };
  // white field with three finders only, no calibration: the wrong axis is
  // indistinguishable, so a lock must be refused.
  for (let y = 40; y < 240; y++) for (let x = 100; x < 300; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 255; rgba[pixel + 1] = 255; rgba[pixel + 2] = 255;
  }
  drawFinder(110, 50, 8); drawFinder(210, 50, 8); drawFinder(110, 150, 8);
  const found = api.gridFinders(rgba, W, H);
  const triple = api.gridChooseTriple(found.finders, W, H);
  assert.ok(triple, 'the decoy does have three finders');
  const lock = api.gridLockOf(rgba, W, H, triple);
  assert.equal(lock, null, 'a symbol without calibration patches must not lock');
}

// 3) calibration block alone is not enough either
{
  const rgba = scene();
  for (let y = 100; y < 220; y++) for (let x = 150; x < 270; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 255; rgba[pixel + 1] = 255; rgba[pixel + 2] = 255;
  }
  for (let y = 100; y < 220; y++) for (let x = 220; x < 250; x++) {
    const pixel = (y * W + x) * 4;
    rgba[pixel] = 0; rgba[pixel + 1] = 0; rgba[pixel + 2] = 0;
  }
  const tracker = new api.GridTracker();
  const result = tracker.step(rgba, W, H, 0);
  assert.equal(result.status, 'searching', 'no finders means no lock');
}

// 4) the symbol must be big enough to read: below ~2 px per module the frame
// is not trusted, and a partial view keeps searching instead of inventing one.
{
  const rgba = scene();
  api.gridRenderSprite(rgba, W, H, transform(200, 150, 30, 0), frame.cells);
  const tracker = new api.GridTracker();
  const result = tracker.step(rgba, W, H, 0);
  assert.equal(result.status, 'toosmall', 'a 30 px symbol has no usable module');
}
{
  const rgba = scene();
  api.gridRenderSprite(rgba, W, H, transform(-120, 150, 180, 0), frame.cells);
  const tracker = new api.GridTracker();
  const result = tracker.step(rgba, W, H, 0);
  assert.notEqual(result.status, 'message', 'half a symbol cannot complete a message');
}
console.log('Spatial grid acquisition: rotation, scale, position, decoy rejection and size gates PASS');
