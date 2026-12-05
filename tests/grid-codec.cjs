// Frame and stream layer: tags, sequence gaps, duplicate votes, CRC rejection
// and a message that is only completed by the repeat pass.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '..', 'dist', 'grid.js'), 'utf8');
const api = new Function(source + `
return {gridStream,gridFrames,gridCellsOf,gridCRC8,gridCRC16,GridAssembler,GRID_DWELL,GRID_LEVELS,gridModuleColor};`)();

const message = '그리드 코덱 32비트 4x4';
const data = new TextEncoder().encode(message);
const tag = [3, 77, 129, 200];
const stream = api.gridStream(tag, data);
const frames = api.gridFrames(stream);

// every frame is four bytes, sixteen 2-bit cells
assert.equal(frames.length, Math.ceil(stream.length / 2), 'frame count');
for (const frame of frames) {
  assert.equal(frame.cells.length, 16, 'sixteen cells');
  assert.equal(frame.cells.every(cell => cell >= 0 && cell <= 3), true, 'two bits per cell');
  const back = [];
  for (let index = 0; index < 16; index += 4) {
    back.push(frame.cells[index] << 6 | frame.cells[index + 1] << 4 | frame.cells[index + 2] << 2 | frame.cells[index + 3]);
  }
  assert.deepEqual(back, frame.bytes, 'cells round-trip to the frame bytes');
  assert.equal(api.gridCRC8(frame.bytes.slice(0, 3)), frame.bytes[3], 'frame CRC8');
}
assert.equal(api.gridCRC16(Array.from(stream.slice(0, -2))), stream.at(-2) << 8 | stream.at(-1), 'stream CRC16');

function feed(assembler, list) {
  let now = 0, done = null;
  for (const frame of list) {
    now += 175;
    const result = assembler.push(frame, now);
    if (result.message !== undefined) { done = result; break; }
  }
  return done;
}
const twice = frames.flatMap(frame => [frame, frame]);

// clean pass, each frame seen twice (a 30 fps camera sees ~5 samples per frame)
const clean = feed(new api.GridAssembler(), twice);
assert.equal(clean?.message, message);
assert.deepEqual(clean?.receipt, tag);
assert.equal(clean?.total, data.length);

// one whole pass that loses three frames, completed by the next pass
const lossy = frames.filter((_, index) => ![4, 6, 9].includes(index));
const assembler = new api.GridAssembler();
assert.equal(feed(assembler, lossy.flatMap(frame => [frame, frame])), null, 'an incomplete pass must not complete the message');
assert.ok(assembler.verified > 0 && assembler.verified < data.length, 'partial progress is reported');
const filled = feed(assembler, frames.flatMap(frame => [frame, frame]));
assert.equal(filled?.message, message, 'next pass fills the gaps');

// a torn frame (CRC mismatch) is rejected and never corrupts the stream
const torn = frames.map(frame => ({ ...frame, bytes: frame.bytes.slice(), cells: frame.cells.slice() }));
torn[3].bytes[3] ^= 21;
torn[3].cells = api.gridCellsOf(torn[3].bytes);
const tornAssembler = new api.GridAssembler();
const tornRun = feed(tornAssembler, [...frames.filter((_, index) => index !== 3).flatMap(frame => [frame, frame]), torn[3], torn[3], torn[3]]);
assert.equal(tornRun, null, 'a damaged frame must not assemble');
assert.ok(tornAssembler.invalid >= 1, 'damage is counted as invalid');

// a different message with a different tag must not mix into the partial
const otherFrames = api.gridFrames(api.gridStream([9, 9, 9, 9], new TextEncoder().encode('other')));
const mixedAssembler = new api.GridAssembler();
feed(mixedAssembler, frames.slice(0, 4).flatMap(frame => [frame, frame]));
const mixed = feed(mixedAssembler, otherFrames.flatMap(frame => [frame, frame]));
assert.equal(mixed?.message, 'other', 'a new tag restarts the assembly');

// binary path: 16 bits per frame, seq + one byte, two agreeing votes
const binaryFrames = [];
for (let index = 0; index < stream.length; index++) binaryFrames.push({ seq: index & 255, a: stream[index], binary: true });
const binary = feed(new api.GridAssembler(2), [...binaryFrames, ...binaryFrames]);
assert.equal(binary?.message, message, 'binary frames assemble with two votes');

console.log('Spatial grid codec: tags, sequence gaps, duplicate votes, CRC rejection, refill and binary path PASS');
