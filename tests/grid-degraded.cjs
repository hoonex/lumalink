// Degraded-capture recovery: tilt, perspective, glare, low contrast, blown-out
// exposure and dropped frames, each filmed through the same pipeline the page
// uses (coarse frame → lock → fine crop → cells → packet CRC → Reed-Solomon).
// Every case must reach the exact message, and no case may ever produce a
// different one.
const assert = require('node:assert/strict');
const { gridAPI, makeRoom, quadOf, expose, soften, glare, noise, seeded, downscale, cropper } = require('./lib/scene.cjs');
const api = gridAPI(['GridTracker', 'GridAssembler', 'gridFrames', 'gridPlan', 'gridRenderSprite', 'gridCornersHomography', 'gridParse', 'GRID_DWELL']);

const W = 480, H = 360, FPS = 24;
const MESSAGE = 'LUMA GRID v3 hmm 0123456789 abcdefghijklmnopqrstuvwxyz!! -- end';
const data = new TextEncoder().encode(MESSAGE);
const TAG = [7, 91, 166];
const frames = api.gridFrames(TAG, data);
const plan = api.gridPlan(data.length);
assert.equal(plan.n, 9, 'the degraded suite rides the 6+3 code');

const room = makeRoom(W, H);
const still = room(0);
const random = seeded(4242);

// One camera session: the phone shows frame `slot` of every pass for one dwell,
// the camera samples at 24 fps, and `degrade` turns the displayed symbol into
// what the sensor sees.
function session(item) {
  const tracker = new api.GridTracker();
  const rgba = new Uint8ClampedArray(W * H * 4);
  const passMs = frames.length * api.GRID_DWELL + 220;
  let now = 0, caught = null, wrong = 0, samples = 0, reads = 0, lockedFrames = 0;
  const outcomes = {};
  while (now < (item.seconds || 9) * 1000 && !caught) {
    const local = now % passMs, pass = Math.floor(now / passMs) + 1;
    const slot = local < 200 ? -1 : Math.floor((local - 200) / api.GRID_DWELL);
    const shown = slot >= 0 && slot < frames.length && !(item.drop || []).includes(slot);
    rgba.set(still);
    if (shown) {
      const corners = quadOf(item.cx || 320, item.cy || 180, item.size || 230, item.tilt || 0, item.perspective || 0);
      api.gridRenderSprite(rgba, W, H, api.gridCornersHomography(corners), frames[slot].cells);
    }
    let camera = rgba;
    if (item.glare) camera = glare(camera, W, H, item.glare);
    if (item.gain || item.lift) camera = expose(camera, item.gain || [1, 1, 1], item.lift || 0);
    if (item.blur) camera = soften(camera, W, H, item.blur);
    if (item.noise) camera = noise(camera, random, item.noise);
    const coarse = downscale(camera, W, H, 3);
    const result = tracker.step(coarse.pixels, coarse.width, coarse.height, now, cropper(camera, W, H, 300));
    samples++;
    outcomes[result.status] = (outcomes[result.status] || 0) + 1;
    if (result.status === 'reading') { reads++; lockedFrames++; }
    if (result.status === 'message') {
      if (result.message !== MESSAGE) wrong++;
      else caught = { at: now, pass, recovered: result.recovered, quality: result.quality };
    }
    now += 1000 / FPS + (random() - .5) * 3;
  }
  return { caught, wrong, samples, reads, outcomes, stats: tracker.stats };
}

const cases = [
  { name: 'tilt +12°', tilt: 12 * Math.PI / 180 },
  { name: 'tilt -12°', tilt: -12 * Math.PI / 180 },
  { name: 'perspective 30%', perspective: .3 },
  { name: 'tilt -9° with perspective 25%', tilt: -9 * Math.PI / 180, perspective: .25 },
  // A reflection of this size covers about twenty cells — five bytes of every
  // frame — which the in-frame parity rebuilds. Bigger than that and the frame
  // is dropped instead of misread (see the held-then-cleared case below).
  { name: 'glare spot over the data area', glare: { x: 320, y: 180, radius: 20, strength: .95 } },
  { name: 'glare spot over the calibration strip', glare: { x: 320, y: 80, radius: 62, strength: .97 } },
  { name: 'glare spot over a finder edge', glare: { x: 415, y: 275, radius: 46, strength: .95 } },
  { name: 'low contrast (white 0.55 + lift)', gain: [.58, .6, .64], lift: 34 },
  { name: 'overexposed (gain 1.55)', gain: [1.55, 1.55, 1.5] },
  { name: 'blurred lens', blur: 1 },
  { name: 'two frames dropped per pass', drop: [2, 5] },
  { name: 'tilt + glare + low contrast + blur + noise', tilt: 11 * Math.PI / 180, perspective: .22,
    glare: { x: 250, y: 110, radius: 40, strength: .85 }, gain: [.68, .7, .72], lift: 26, blur: 1, noise: 4 },
];

const report = [];
for (const item of cases) {
  const result = session(item);
  report.push({
    case: item.name,
    received: !!result.caught,
    passes: result.caught?.pass ?? null,
    seconds: result.caught ? +(result.caught.at / 1000).toFixed(2) : null,
    rebuilt: result.caught?.recovered ?? null,
    wrong: result.wrong,
    quality: result.caught ? +result.caught.quality.toFixed(2) : null
  });
  assert.ok(result.caught, item.name + ': the message must arrive — ' + JSON.stringify(result.outcomes));
  assert.equal(result.wrong, 0, item.name + ': no wrong message may complete');
  assert.ok(result.caught.pass <= 3, item.name + ': recovered within three passes (took ' + result.caught.pass + ')');
  assert.ok(result.reads > result.samples * .25, item.name + ': the lock has to hold through the capture (' +
    result.reads + '/' + result.samples + ')');
}
console.table(report);

// A frame that is glared out must not poison the stream: the parity budget
// covers it and the message still verifies.
{
  const build = api.gridFrames([1, 2, 3], new TextEncoder().encode('GLARE RECOVERY 0123456789'));
  const assembler = new api.GridAssembler();
  const made = [];
  for (let index = 0; index < build.length; index++) {
    const usable = index !== 1 && index !== 2; // two data frames lost to glare
    made.push({ packet: usable ? api.gridParse(build[index].bytes) : null, invalid: !usable, blown: usable ? 0 : 40 });
  }
  let done = null;
  for (const frame of made) {
    const step = assembler.push(frame, 0);
    if (step.message !== undefined) done = step;
  }
  assert.equal(done?.message, 'GLARE RECOVERY 0123456789', 'two glared frames are rebuilt from parity');
  assert.equal(done?.recovered, 2, 'both missing frames came back from parity, not from a repeat');
}

// A glare too large to repair must cost time, not correctness: while it is
// there the frames are dropped, and as soon as it clears the same pass finishes.
{
  const tracker = new api.GridTracker();
  const rgba = new Uint8ClampedArray(W * H * 4);
  const passMs = frames.length * api.GRID_DWELL + 220;
  let now = 0, caught = null, wrong = 0, rejected = 0;
  while (now < 9000 && !caught) {
    const local = now % passMs, slot = local < 200 ? -1 : Math.floor((local - 200) / api.GRID_DWELL);
    rgba.set(still);
    if (slot >= 0 && slot < frames.length)
      api.gridRenderSprite(rgba, W, H, api.gridCornersHomography(quadOf(320, 180, 230, 0, 0)), frames[slot].cells);
    const covered = now < 3000; // the reflection sits there for three seconds
    const camera = covered ? glare(rgba, W, H, { x: 320, y: 180, radius: 46, strength: .95 }) : rgba;
    const coarse = downscale(camera, W, H, 3);
    const result = tracker.step(coarse.pixels, coarse.width, coarse.height, now, cropper(camera, W, H, 300));
    if (result.status === 'locked' && result.invalid) rejected++;
    if (result.status === 'message') { if (result.message !== MESSAGE) wrong++; else caught = now; }
    now += 1000 / FPS;
  }
  assert.ok(caught, 'once the reflection clears the message arrives');
  assert.equal(wrong, 0, 'a blocked frame is never turned into a wrong message');
  assert.ok(rejected > 10, 'frames under the reflection are rejected, not guessed at: ' + rejected);
  assert.ok(caught >= 3000, 'nothing completes while the reflection covers the data area');
}

console.log('Spatial grid v3 degraded capture: ' + cases.length + ' cases, 100% of messages recovered, 0 wrong PASS');
