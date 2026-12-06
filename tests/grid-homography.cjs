// Homography layer: the four finders now pin a full projective transform, so a
// tilted or keystoned capture is rectified instead of approximated. These
// checks compare the transform and the detected corners against the quad the
// frame was actually rendered from.
const assert = require('node:assert/strict');
const { gridAPI, makeRoom, quadOf, soften, downscale, cropper } = require('./lib/scene.cjs');
const api = gridAPI(['gridCornersHomography', 'gridProject', 'gridInvert', 'gridCornerList', 'gridDetect',
  'gridReadFrame', 'gridReadCal', 'gridRenderSprite', 'gridFrames', 'gridModuleOf', 'gridCentresHomography',
  'gridInto', 'gridOutOf', 'GRID_MODULES']);

const W = 640, H = 480;
const message = 'PERSPECTIVE  TILT';
const data = new TextEncoder().encode('PERSPECTIVE AND TILT RECTIFIED 0123456789AB');
const frame = api.gridFrames([21, 43, 65, 87], data)[1];

// ── the transform itself ───────────────────────────────────────────────────
{
  const corners = quadOf(400, 240, 300, .2, .25);
  const h = api.gridCornersHomography(corners);
  const inverse = api.gridInvert(h);
  for (const [mx, my] of [[0, 0], [12, 12], [24, 24], [7.5, 16.5]]) {
    const forward = api.gridProject(h, mx, my);
    const scale = inverse[6] * forward.x + inverse[7] * forward.y + inverse[8];
    const backX = (inverse[0] * forward.x + inverse[1] * forward.y + inverse[2]) / scale;
    const backY = (inverse[3] * forward.x + inverse[4] * forward.y + inverse[5]) / scale;
    assert.ok(Math.hypot(backX - mx, backY - my) < 1e-6, 'inverse homography returns module (' + mx + ',' + my + ')');
  }
  // the four symbol corners land on the quad they were built from
  const projected = api.gridCornerList(h);
  for (let index = 0; index < 4; index++)
    assert.ok(Math.hypot(projected[index].x - corners[index].x, projected[index].y - corners[index].y) < 1e-6);
}

// The fine pass reads a crop of the same frame; the crop transform and its
// inverse must compose to the identity, or the overlay lands in the wrong place.
{
  const frame = api.gridCornersHomography(quadOf(320, 240, 300, .15, .2));
  const used = { x: .18, y: .12, w: .72, h: .8 };
  const into = api.gridInto(frame, used, 400, 333, 640, 480);
  const back = api.gridOutOf(into, used, 400, 333, 640, 480);
  for (const [mx, my] of [[0, 0], [24, 0], [24, 24], [0, 24], [12, 12]]) {
    const a = api.gridProject(frame, mx, my), b = api.gridProject(back, mx, my);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, 'crop round trip at (' + mx + ',' + my + ')');
    const c = api.gridProject(into, mx, my);
    // the crop is a pixel window of the frame scaled to 300 px wide
    // the window is chosen so the symbol sits inside it, give or take the
    // quiet zone that pokes out of the crop
    assert.ok(c.x > -30 && c.x < 430 && c.y > -30 && c.y < 365, 'crop point lands in the crop window');
    assert.ok(Math.abs(c.x - (a.x - used.x * 640) * 400 / (used.w * 640)) < 8, 'crop x follows the window');
  }
}

// ── detection accuracy and cell reads under real skew ─────────────────────
const room = makeRoom(W, H);
let worst = 0;
const cases = [
  { name: 'head-on', tilt: 0, perspective: 0 },
  { name: 'tilt +12°', tilt: 12 * Math.PI / 180, perspective: 0 },
  { name: 'tilt -12°', tilt: -12 * Math.PI / 180, perspective: 0 },
  { name: 'keystone 20%', tilt: 0, perspective: .2 },
  { name: 'keystone 35%', tilt: 0, perspective: .35 },
  { name: 'tilt +12° with keystone 25%', tilt: 12 * Math.PI / 180, perspective: .25 },
  { name: 'tilt -9° with keystone 30%', tilt: -9 * Math.PI / 180, perspective: .30 },
];
for (const item of cases) {
  const rgba = room(0);
  const corners = quadOf(400, 240, 300, item.tilt, item.perspective);
  const truth = api.gridCornersHomography(corners);
  api.gridRenderSprite(rgba, W, H, truth, frame.cells);
  const blurred = soften(rgba, W, H, 1);

  const detect = api.gridDetect(blurred, W, H);
  assert.ok(detect.h, item.name + ': four finders must lock');
  assert.ok(detect.cal.score >= 4, item.name + ': calibration strip scores ' + detect.cal.score);
  const predicted = api.gridCornerList(detect.h);
  const error = Math.max(...predicted.map((point, index) => Math.hypot(point.x - corners[index].x, point.y - corners[index].y)));
  const module = api.gridModuleOf(truth);
  // Compare the measured finder centres, which is what the transform is built
  // from; the corners are an extrapolation of those.
  const centreError = Math.max(...[[3.5, 3.5], [20.5, 3.5], [20.5, 20.5], [3.5, 20.5]].map(([x, y], index) => {
    const want = api.gridProject(truth, x, y), got = api.gridProject(detect.h, x, y);
    return Math.hypot(got.x - want.x, got.y - want.y);
  }));
  // Finder centres are measured from run-length boundaries, so they land within
  // a fraction of a module — well inside the ±.27-module probes a cell read
  // uses, and the fine pass re-measures on the crop anyway.
  assert.ok(centreError < module * .5, item.name + ': centres within .5 module (got ' +
    (centreError / module).toFixed(2) + ')');
  assert.ok(error < module, item.name + ': corners within one module (got ' + (error / module).toFixed(2) + ')');
  worst = Math.max(worst, centreError / module);

  // the homography reads cells directly, with no axis-aligned box anywhere
  for (const [label, h] of [['detected', detect.h], ['truth', truth]]) {
    const cal = api.gridReadCal(blurred, W, H, h, 2);
    const read = api.gridReadFrame(blurred, W, H, h, cal, 2);
    assert.deepEqual(Array.from(read.bytes), Array.from(frame.bytes),
      item.name + ' (' + label + ' transform): 25 bytes exact');
  }
}

// ── a keystone strong enough that an affine fit would be wrong ─────────────
// The bottom edge is 40% longer than the top edge: an affine grid placed on
// three finders puts every bottom-row cell off by more than a module.
{
  const rgba = room(0);
  const corners = quadOf(400, 240, 260, 0, .4);
  const truth = api.gridCornersHomography(corners);
  api.gridRenderSprite(rgba, W, H, truth, frame.cells);
  const detect = api.gridDetect(rgba, W, H);
  assert.ok(detect.h, 'keystone 40% still locks');
  const cal = api.gridReadCal(rgba, W, H, detect.h, 1);
  const read = api.gridReadFrame(rgba, W, H, detect.h, cal, 1);
  assert.deepEqual(Array.from(read.bytes), Array.from(frame.bytes), 'keystone 40% reads exact bytes');
  // Why the 4th correspondence matters: an affine grid through three finders
  // predicts the fourth corner this far from where it really is.
  const tl = api.gridProject(truth, 3.5, 3.5), tr = api.gridProject(truth, 20.5, 3.5), bl = api.gridProject(truth, 3.5, 20.5);
  const affineX = tl.x + (tr.x - tl.x) + (bl.x - tl.x), affineY = tl.y + (tr.y - tl.y) + (bl.y - tl.y);
  const real = api.gridProject(truth, 20.5, 20.5);
  const module = api.gridModuleOf(truth);
  const drift = Math.hypot(real.x - affineX, real.y - affineY);
  assert.ok(drift > module, 'the affine prediction is ' + (drift / module).toFixed(2) + ' modules off at the far corner');
}
console.log('Spatial grid v3 homography: inverse round-trip, corners within ' + worst.toFixed(2) + ' module, affine-drift proof and exact cells under ' + cases.length + ' tilts PASS');
