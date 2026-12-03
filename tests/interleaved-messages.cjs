'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = process.env.LUMA_SOURCE_DIR || 'dist';
const source = ['codec', 'tracker', 'fec', 'screen', 'calibration']
  .map(name => fs.readFileSync(path.join(dir, name + '.js'), 'utf8')).join('\n');
const { screenPackets, ScreenReader, ScreenTracker } = vm.runInNewContext(
  source + '\n({ screenPackets, ScreenReader, ScreenTracker })', { TextEncoder, TextDecoder });

const textA = '첫 문장하나';
const textB = '둘 문장하나';
const tagA = [1, 13, 81, 105];
const tagB = [2, 17, 82, 112];
const timeout = 180000;

function packets(text, tag) {
  return screenPackets(new TextEncoder().encode(text), tag).map(symbols => {
    const reader = new ScreenReader();
    let time = 0, result;
    for (const symbol of symbols) {
      reader.sample(-1, time);
      result = reader.sample(symbol, time += 120) || result;
      time += 100;
    }
    assert(result, 'fixture must come through the real packet validator');
    return result;
  });
}

const [a0, a1] = packets(textA, tagA);
const [b0, b1] = packets(textB, tagB);
assert(a1 && b1 && a0.total === b0.total && a0.offset === b0.offset);
const copyTag = x => Array.from(x);
const equalTag = (a, b) => copyTag(a).join('.') === copyTag(b).join('.');

function feedAndValidate(s, sequence) {
  const messages = [];
  for (const [packet, now] of sequence) {
    const result = s.collect(packet, now);
    if (result.message === undefined) continue;
    const expected = [[tagA, textA], [tagB, textB]].find(([tag]) => equalTag(tag, result.receipt));
    assert(expected, 'verified message must retain its own receipt tag');
    assert.equal(result.message, expected[1], 'message bytes must never mix across distinct tags');
    messages.push(result.message);
  }
  return messages;
}

const duplicate = new ScreenTracker();
assert.equal(duplicate.collect({ ...a0, erasureBytes: 2 }, 100).bytes, 8);
const first = JSON.parse(JSON.stringify(duplicate.checkpoint()));
assert.equal(first.repairedBytes, 2);
assert.equal(duplicate.collect({ ...a0, erasureBytes: 2 }, 200).bytes, 8);
assert.equal(duplicate.checkpoint().repairedBytes, 2, 'duplicate must not inflate repair count');
assert.deepEqual(Array.from(duplicate.checkpoint().seen), Array.from(first.seen));
const resumed = new ScreenTracker();
assert(resumed.restore(first, 1000));
assert.equal(resumed.collect(a1, 1200).message, textA);
assert.equal(resumed.checkpoint(), null);
assert.equal(first.seen.reduce((n, x) => n + x, 0), 8, 'restoring must copy checkpoint data');

const expired = new ScreenTracker();
expired.collect(a0, 100);
assert.equal(expired.collect(a1, 101 + timeout).message, undefined, 'stale prefix must not combine with tail');
assert.equal(expired.collect(a0, 102 + timeout).message, textA, 'tail may start a fresh compatible assembly');

const differentSize = packets('길이가 다른 두 번째 문장', tagA).at(-1);
assert.notEqual(differentSize.total, a0.total);
const wrongSize = new ScreenTracker();
wrongSize.collect(a0, 100);
assert.equal(wrongSize.collect(differentSize, 200).message, undefined, 'same tag but different totals must not join');

const interleaved = feedAndValidate(new ScreenTracker(), [[a0, 10], [b0, 20], [a1, 30], [b1, 40]]);
const fromResume = new ScreenTracker();
assert(fromResume.restore(first, 10));
const resumedInterleaved = feedAndValidate(fromResume, [[b0, 20], [a1, 30], [b1, 40]]);
const replay = new ScreenTracker();
replay.collect(a0, 100);
// Returning the same chunk before each timeout should not necessarily revive
// arbitrarily old progress. Report this policy separately from tag integrity.
replay.collect(a0, timeout);
const duplicateKeepsPartial = replay.collect(a1, 2 * timeout - 1).message === textA;

console.log(JSON.stringify({ interleaved, resumedInterleaved, duplicateKeepsPartial }));
if (process.env.LUMA_REQUIRE_MULTI_ASSEMBLY === '1') {
  assert(interleaved.includes(textA) && interleaved.includes(textB), 'both interleaved messages must be retained');
  assert.deepEqual(resumedInterleaved, [textA,textB], 'a restored partial must survive a second sender');
  assert.equal(duplicateKeepsPartial, false, 'a duplicate cannot refresh fragment TTL');

  const conflicting = new ScreenTracker();
  assert.equal(conflicting.collect(a0, 10).bytes, 8);
  const [collision] = packets(textB, tagA);
  assert.equal(conflicting.collect(collision, 20).bytes, 8, 'verified overlapping disagreement adds no bytes');
  assert.deepEqual(copyTag(conflicting.checkpoint().tag), tagA);
  assert.equal(conflicting.checkpoint().stamp, 10, 'a conflicting packet must not refresh TTL');
  assert.equal(conflicting.collect(a1, 30).message, textA, 'overlapping conflict cannot replace accepted bytes');

  const bounded = new ScreenTracker();
  const [c0,c1] = packets(textA,[3,17,82,112]);
  const [d0] = packets(textA,[4,17,82,112]);
  bounded.collect(a0,10);
  bounded.collect(b0,20);
  assert.deepEqual(copyTag(bounded.checkpoint().tag),tagA,'an unrelated equally complete partial cannot replace the checkpoint');
  bounded.collect(c0,30);
  assert.equal(bounded.collect(packets('go',[12,13,14,15])[0],35).message,'go');
  assert.equal(bounded.assemblies.size,3,'single packet does not displace retained partials');
  bounded.collect(d0,40);
  assert.equal(bounded.assemblies.size,3);
  assert.equal(bounded.collect(b1,50).message,textB);
  assert.equal(bounded.collect(c1,60).message,textA);
  assert.equal(bounded.collect(a1,70).message,undefined,'oldest equally complete candidate was evicted');
}
console.log('Verified tag separation, duplicate accounting, replayable checkpoint and stale-fragment expiry PASS');
