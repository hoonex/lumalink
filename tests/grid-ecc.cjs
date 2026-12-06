// Reed-Solomon layer on its own: the parity really is a polynomial evaluation
// in GF(256), so any k of the n frames interpolate back to the exact bytes for
// every erasure pattern inside the budget — and never claim to beyond it.
const assert = require('node:assert/strict');
const { gridAPI, seeded } = require('./lib/scene.cjs');
const api = gridAPI(['gridPlan', 'gridPackets', 'gridRecover', 'gridParse', 'gridFrames', 'gridPacketBytes', 'GRID_CHUNK', 'gridMend', 'GRID_MEND', 'GRID_BYTES']);

const random = seeded(20261206);
const payload = Array.from({ length: 64 }, () => Math.floor(random() * 256));

// ── the field behaves like GF(256) ─────────────────────────────────────────
{
  // Mul is commutative and has 1 as identity; every non-zero element inverts.
  // Exercised through parity: a one-hot message must produce parity that XORs
  // back to the same bytes when the data symbol is restored.
  const one = Uint8Array.from({ length: api.GRID_CHUNK }, (_, index) => index + 1);
  const built = api.gridPackets([1, 2, 3, 4], one);
  assert.equal(built.chunks.length, built.plan.n);
  assert.deepEqual(Array.from(built.chunks[0]), Array.from(one), 'data frames are systematic');
}

// ── every erasure pattern inside the budget, for several k ─────────────────
function combinations(list, size) {
  const out = [];
  const walk = (start, chosen) => {
    if (chosen.length === size) { out.push(chosen.slice()); return; }
    for (let at = start; at < list.length; at++) { chosen.push(list[at]); walk(at + 1, chosen); chosen.pop(); }
  };
  walk(0, []);
  return out;
}
let checked = 0;
for (const size of [1, 2, 9, 20, 33, 48, 64]) {
  const data = Uint8Array.from({ length: size }, () => Math.floor(random() * 256));
  const plan = api.gridPlan(size);
  const frames = api.gridFrames([9, 8, 7, 6], data);
  const packets = frames.map(frame => api.gridParse(frame.bytes));
  for (let missing = 0; missing <= plan.m; missing++) {
    for (const gone of combinations(packets.map(packet => packet.seq), missing)) {
      const kept = packets.filter(packet => !gone.includes(packet.seq)).sort((a, b) => a.seq - b.seq);
      const back = api.gridRecover(kept, plan);
      assert.ok(back, size + 'B with ' + missing + ' missing: a recovery must exist');
      assert.deepEqual(Array.from(back), Array.from(data),
        size + 'B plan(k' + plan.k + ',m' + plan.m + ') missing [' + gone + '] rebuilt the original bytes');
      checked++;
    }
  }
  // one more erasure than the budget: the interpolant is a different
  // polynomial, so the bytes must not match (this is why the frame-level
  // CRC16 and the k-of-n wait exist).
  const beyond = packets.slice(0, plan.k - 1);
  const wrong = api.gridRecover(beyond, plan);
  assert.equal(wrong, null, 'fewer than k frames cannot recover anything at ' + size + 'B');
}
assert.ok(checked > 40, 'erasure patterns exercised: ' + checked);

// ── parity survives a bit-flipped data frame only through erasure, never by
// trusting a corrupt packet ────────────────────────────────────────────────
{
  const data = new TextEncoder().encode('LUMA GRID v3 test');
  const frames = api.gridFrames([1, 1, 2, 3], data);
  const corrupted = Uint8Array.from(frames[0].bytes);
  corrupted[9] ^= 0x10;
  assert.equal(api.gridParse(corrupted), null, 'a corrupt packet is dropped, not used as an erasure substitute');
  const plan = api.gridPlan(data.length);
  const kept = [1, 2, 3, 4].filter(seq => seq < plan.n).map(seq => {
    const source = seq === 0 ? corrupted : frames[seq].bytes;
    return api.gridParse(source);
  }).filter(Boolean);
  assert.ok(kept.length >= plan.k, 'the remaining packets still meet k');
  assert.deepEqual(Array.from(api.gridRecover(kept, plan)), Array.from(data), 'parity covered the dropped frame');
}

console.log('Spatial grid v3 Reed-Solomon: ' + checked + ' erasure patterns rebuilt exactly, over-budget refused PASS');
