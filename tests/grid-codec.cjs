// Packet and assembly layer: one packet is one frame, the header repeats in
// every packet, and Reed-Solomon parity means any k of the n frames rebuild
// the exact message.
const assert = require('node:assert/strict');
const { gridAPI } = require('./lib/scene.cjs');
const api = gridAPI(['gridPlan', 'gridFrames', 'gridParse', 'gridRecover', 'gridCRC16', 'gridCRC8',
  'gridCellsOf', 'GridAssembler', 'gridDuration', 'gridMend', 'GRID_DWELL', 'GRID_BYTES', 'GRID_LEVELS', 'GRID_CORNER_CELLS', 'GRID_CORNER_SYMBOLS', 'GRID_CHUNK']);

// 64 bytes exactly: four data frames and three parity frames.
const message = 'LUMA GRID v3 packet test 0123456789 abcdefghijklmnopqrstuvwxyz!!';
const data = new TextEncoder().encode(message);
const tag = [3, 77, 129];
const plan = api.gridPlan(data.length);
const frames = api.gridFrames(tag, data);

// ── shape ───────────────────────────────────────────────────────────────────
assert.deepEqual(plan, { k: 6, m: 3, n: 9, length: 64 }, 'a 64-byte message is 6 data + 3 parity frames');
assert.equal(data.length, 64);
assert.equal(api.GRID_CHUNK, 11, 'each frame carries eleven message bytes after its header');
assert.equal(frames.length, plan.n);
for (const [index, frame] of frames.entries()) {
  assert.equal(frame.seq, index);
  assert.equal(frame.bytes.length, api.GRID_BYTES, '25 bytes per packet');
  assert.equal(frame.cells.length, 100, '10×10 cells = 100 two-bit symbols');
  assert.equal(frame.cells.every(cell => cell >= 0 && cell <= 3), true);
  assert.deepEqual(api.gridCellsOf(frame.bytes), frame.cells, 'cells are the packet bytes, two bits each');
  // The four orientation cells are not payload, so the round trip skips them.
  const payloadCells = frame.cells.filter((_, slot) => !api.GRID_CORNER_CELLS.includes(slot));
  const back = [];
  for (let at = 0; at < payloadCells.length; at += 4) back.push(payloadCells[at] << 6 | payloadCells[at + 1] << 4 | payloadCells[at + 2] << 2 | payloadCells[at + 3]);
  assert.deepEqual(back, Array.from(frame.bytes), 'cells round-trip to the packet');
  assert.deepEqual(api.GRID_CORNER_CELLS.map(slot => frame.cells[slot]), api.GRID_CORNER_SYMBOLS, 'orientation cells are fixed');
  assert.equal(api.gridMend(frame.bytes).repaired, 0, 'a clean packet needs no repair');
  const parsed = api.gridParse(frame.bytes);
  assert.ok(parsed, 'every packet parses on its own');
  assert.equal(parsed.seq, index);
  assert.equal(parsed.version, 3);
  assert.deepEqual(parsed.tag, tag);
  assert.equal(parsed.plan.length, data.length);
}
// the header repeats, so no single frame is the key to the stream
for (const frame of frames) {
  const parsed = api.gridParse(frame.bytes);
  assert.equal(parsed.plan.k, plan.k, 'frame ' + frame.seq + ' carries k');
  assert.equal(parsed.plan.n, plan.n, 'frame ' + frame.seq + ' carries n');
}
assert.equal(api.gridDuration(data.length), plan.n * api.GRID_DWELL + 320);

// ── corruption is refused, never repaired by guesswork ──────────────────────
for (const at of [0, 6, 12, 23]) {
  const broken = Uint8Array.from(frames[2].bytes);
  broken[at] ^= 0x40;
  assert.equal(api.gridParse(broken), null, 'a flipped bit at byte ' + at + ' fails CRC16');
}
assert.equal(api.gridParse(frames[2].bytes.slice(0, 20)), null, 'a short packet is refused');
assert.equal(api.gridParse(Uint8Array.from([...frames[2].bytes].map((v, i) => i === 1 ? 2 : v))), null, 'a packet from another version is refused');

// ── any k of n frames rebuild the exact message ─────────────────────────────
function combinations(list, size) {
  const out = [];
  const walk = (start, chosen) => {
    if (chosen.length === size) { out.push(chosen.slice()); return; }
    for (let at = start; at < list.length; at++) { chosen.push(list[at]); walk(at + 1, chosen); chosen.pop(); }
  };
  walk(0, []);
  return out;
}
let subsets = 0;
for (let size = plan.k; size <= plan.n; size++) for (const subset of combinations(frames, size)) {
  const packets = subset.map(frame => api.gridParse(frame.bytes)).sort((a, b) => a.seq - b.seq);
  const built = api.gridRecover(packets, plan);
  assert.deepEqual(Array.from(built), Array.from(data), 'recovered from frames [' + subset.map(frame => frame.seq) + ']');
  subsets++;
}
assert.ok(subsets > 60, 'every k-of-n combination was exercised: ' + subsets);

// ── the assembler drives that from frames as they arrive ────────────────────
function run(list, votes = 1) {
  const assembler = new api.GridAssembler();
  let now = 0, done = null;
  for (const frame of list) {
    now += api.GRID_DWELL;
    const result = assembler.push({ packet: api.gridParse(frame.bytes), invalid: false }, now);
    if (result.message !== undefined) { done = result; break; }
  }
  return done;
}
const clean = run(frames);
assert.equal(clean?.message, message);
assert.deepEqual(clean?.receipt, tag);
assert.equal(clean?.bytes, data.length);
assert.equal(clean?.recovered, 0, 'nothing had to be rebuilt when every frame arrived');

// one dropped frame → still a complete message (that is the Reed-Solomon win)
for (const missing of frames.map(frame => frame.seq)) {
  const result = run(frames.filter(frame => frame.seq !== missing));
  assert.equal(result?.message, message, 'frame ' + missing + ' may be dropped');
}
// three dropped frames still fit the parity budget
assert.equal(run(frames.filter(frame => ![1, 3, 5].includes(frame.seq)))?.message, message, 'three of seven frames may be dropped');
// four is more than m: the assembler must not invent a message
const overBudget = run(frames.filter(frame => ![0, 1, 2, 3].includes(frame.seq)));
assert.equal(overBudget, null, 'four missing frames leave fewer than k and no message may appear');

// a repeat of a packet already in hand is not double counted
{
  const assembler = new api.GridAssembler();
  const first = assembler.push({ packet: api.gridParse(frames[0].bytes) }, 0);
  const again = assembler.push({ packet: api.gridParse(frames[0].bytes) }, 100);
  assert.equal(again.repeat, true);
  assert.equal(again.received, first.received);
}

// a different message with a different tag starts a fresh assembly
{
  const other = api.gridFrames([9, 9, 9, 9], new TextEncoder().encode('other message'));
  const assembler = new api.GridAssembler();
  assembler.push({ packet: api.gridParse(frames[0].bytes) }, 0);
  let result = null;
  for (const frame of other) {
    const step = assembler.push({ packet: api.gridParse(frame.bytes) }, 0);
    if (step.message !== undefined) result = step;
  }
  assert.equal(result?.message, 'other message');
  assert.deepEqual(result?.receipt, [9, 9, 9]);
}

// a Korean message travels as bytes, not characters
{
  const korean = '그리드 v3 코덱 · 한글 확인';
  const bytes = new TextEncoder().encode(korean);
  const result = run(api.gridFrames([5, 6, 7, 8], bytes));
  assert.equal(result?.message, korean, 'multi-byte UTF-8 survives the packet layer');
  assert.equal(result?.bytes, bytes.length);
}

// short message: one frame is the whole message
{
  const short = api.gridFrames([1, 2, 3, 4], new TextEncoder().encode('OK'));
  const result = run(short);
  assert.equal(result?.message, 'OK');
  assert.equal(api.gridPlan(2).k, 1);
  assert.equal(result?.plan.k, 1, 'a two-byte message lives in a single frame');
}

console.log('Spatial grid v3 codec: self-describing packets, CRC16 refusal, k-of-n reconstruction (' + subsets + ' subsets) PASS');
