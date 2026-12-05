// ── Spatial Grid v2 ─────────────────────────────────────────────────────────
// A screen symbol made of three QR-style finder patterns, a white/black/RGB
// calibration block and a 4×4 data grid (32 bits = 4 bytes per frame).
//
// Why it survives a moving person: the receiver never hunts for "pixels that
// changed colour". It looks for the three finders on a coarse image, fits an
// affine grid through their centres, and from then on only reads cells inside
// that locked quadrilateral. Background motion is outside the lock, so it is
// never sampled; camera shake is absorbed by re-fitting the same three
// finders on a finer crop of the same frame.
//
// Symbol geometry (18×18 modules, 1.4-module white quiet zone):
//   modules 0..6 × 0..6      finder 1 (top-left, its centre is the origin)
//   modules 11..17 × 0..6    finder 2 (top-right)
//   modules 0..6 × 11..17    finder 3 (bottom-left)
//   modules 7..10 × 7..10    data grid, row-major, 2 bits per cell
//   modules 11..17 × 11..17  calibration: white(11-12) black(13-14) R(15) G(16) B(17)
const GRID_MODULES = 18, GRID_QUIET = 1.4, GRID_DWELL = 175;
const GRID_TL = 3.5, GRID_SPAN = 11, GRID_DATA = 7, GRID_SIZE = 4;
const GRID_LEVELS = [[255, 48, 64], [64, 255, 96], [64, 80, 255], [255, 255, 255]];
const GRID_TARGETS = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]];
// x, y, width (modules) of the five reference patches
const GRID_CAL = [[12, 14.5, 2], [14, 14.5, 2], [15.5, 14.5, 1], [16.5, 14.5, 1], [17.5, 14.5, 1]];

function gridCRC8(bytes) {
  let crc = 0x5a;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 255 : (crc << 1) & 255;
  }
  return crc;
}
function gridCRC16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

// Stream: tag(4) length(1) data(n) crc16(2). Two stream bytes travel in each
// 4-byte frame, so a lost frame only costs that pair (the next repeat refills
// it) and the message-level CRC16 still has the last word.
function gridStream(tag, data) {
  const body = [tag[0] & 255, tag[1] & 255, tag[2] & 255, tag[3] & 255, data.length & 255, ...data];
  const check = gridCRC16(body);
  return Uint8Array.from([...body, check >> 8, check & 255]);
}
function gridCellsOf(bytes) {
  const cells = [];
  for (const byte of bytes) for (let shift = 6; shift >= 0; shift -= 2) cells.push((byte >> shift) & 3);
  return cells;
}
function gridFrames(stream) {
  const frames = [];
  for (let index = 0; index * 2 < stream.length; index++) {
    const seq = index & 255, a = stream[index * 2], b = index * 2 + 1 < stream.length ? stream[index * 2 + 1] : 0;
    const bytes = [seq, a, b, gridCRC8([seq, a, b])];
    frames.push({ seq, a, b, bytes, cells: gridCellsOf(bytes) });
  }
  return frames;
}
function gridBitsOf(bytes) { return bytes.map(byte => [7, 6, 5, 4, 3, 2, 1, 0].map(bit => (byte >> bit) & 1)); }
// Binary variant: 16 cells carry seq(8) + one data byte. Delivered bytes need
// two agreeing frames, which is what makes it usable on a slow camera.
function gridBinaryFrames(stream) {
  const frames = [];
  for (let index = 0; index < stream.length; index++) {
    const bits = [(index & 255)].concat([stream[index]]).flatMap(gridBitsOf);
    frames.push({ seq: index & 255, data: stream[index], cells: bits });
  }
  return frames;
}

// ── geometry ────────────────────────────────────────────────────────────────
function gridAffineFrom(tl, tr, bl) {
  return {
    ox: tl.x, oy: tl.y,
    ux: (tr.x - tl.x) / GRID_SPAN, uy: (tr.y - tl.y) / GRID_SPAN,
    vx: (bl.x - tl.x) / GRID_SPAN, vy: (bl.y - tl.y) / GRID_SPAN
  };
}
function gridAt(t, mx, my) {
  const dx = mx - GRID_TL, dy = my - GRID_TL;
  return { x: t.ox + t.ux * dx + t.vx * dy, y: t.oy + t.uy * dx + t.vy * dy };
}
function gridModuleOf(t) { return Math.hypot(t.ux, t.uy); }
function gridModulePx(t, width) { return gridModuleOf(t) * width; }
function gridSample(rgba, width, height, x, y, radius) {
  let r = 0, g = 0, b = 0, count = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const px = Math.max(0, Math.min(width - 1, Math.round(x + dx * radius)));
    const py = Math.max(0, Math.min(height - 1, Math.round(y + dy * radius)));
    const index = (py * width + px) * 4;
    r += rgba[index]; g += rgba[index + 1]; b += rgba[index + 2]; count++;
  }
  return [r / count, g / count, b / count];
}
function gridLuma(rgb) { return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]; }

function gridReadCal(rgba, width, height, t) {
  const module = gridModuleOf(t);
  const values = GRID_CAL.map(([mx, my, w]) => {
    const point = gridAt(t, mx, my);
    return gridSample(rgba, width, height, point.x, point.y, Math.max(.5, module * Math.min(.32, w * .22)));
  });
  const [white, black, red, green, blue] = values;
  const contrast = gridLuma(white) - gridLuma(black);
  let score = 0;
  if (contrast > 30) score += 2;
  const sat = (rgb, channel) => rgb[channel] - Math.max(...rgb.filter((_, index) => index !== channel));
  if (sat(red, 0) > 26) score++;
  if (sat(green, 1) > 26) score++;
  if (sat(blue, 2) > 26) score++;
  return { white, black, red, green, blue, contrast, score };
}
function gridClassify(rgb, cal) {
  const norm = [0, 1, 2].map(channel =>
    Math.max(0, Math.min(1.35, (rgb[channel] - cal.black[channel]) /
      Math.max(26, cal.white[channel] - cal.black[channel]))));
  let best = 0, first = Infinity, second = Infinity;
  for (let symbol = 0; symbol < 4; symbol++) {
    const target = GRID_TARGETS[symbol];
    const distance = Math.hypot(norm[0] - target[0], norm[1] - target[1], norm[2] - target[2]);
    if (distance < first) { second = first; first = distance; best = symbol; }
    else if (distance < second) second = distance;
  }
  return { symbol: best, distance: first, margin: second - first };
}
function gridDecodeBytes(cells) {
  const bytes = [];
  for (let index = 0; index < cells.length; index += 4)
    bytes.push((cells[index] & 3) << 6 | (cells[index + 1] & 3) << 4 | (cells[index + 2] & 3) << 2 | (cells[index + 3] & 3));
  return bytes;
}
// Reads the 16 cells of one displayed frame. Returns the four frame bytes only
// when its own CRC8 passes; a torn or misaligned frame costs one repeat.
function gridReadFrame(rgba, width, height, t, cal, binary = false) {
  const module = gridModuleOf(t);
  const radius = Math.max(.5, module * .24);
  const symbols = [], margins = [];
  for (let row = 0; row < GRID_SIZE; row++) for (let col = 0; col < GRID_SIZE; col++) {
    const point = gridAt(t, GRID_DATA + col + .5, GRID_DATA + row + .5);
    const rgb = gridSample(rgba, width, height, point.x, point.y, radius);
    if (binary) {
      const level = (gridLuma(rgb) - gridLuma(cal.black)) / Math.max(20, cal.contrast);
      symbols.push(level > .5 ? 1 : 0);
      margins.push(Math.abs(level - .5));
    } else {
      const read = gridClassify(rgb, cal);
      symbols.push(read.symbol);
      margins.push(read.margin);
    }
  }
  if (binary) {
    let bits = 0;
    for (const bit of symbols) bits = bits << 1 | bit;
    return { seq: bits >> 8, a: bits & 255, b: null, symbols, confidence: Math.max(0, ...margins.map(m => Math.min(1, m * 2))), binary: true };
  }
  const bytes = gridDecodeBytes(symbols);
  const confidence = Math.min(1, Math.max(0, ...margins));
  if (gridCRC8(bytes.slice(0, 3)) !== bytes[3]) return { seq: bytes[0], invalid: true, symbols, confidence };
  return { seq: bytes[0], a: bytes[1], b: bytes[2], bytes, symbols, confidence, binary: false };
}

// ── coarse detection: Otsu, run-length finder scan, triple fit ──────────────
function gridGray(rgba, width, height) {
  const gray = new Uint8Array(width * height);
  for (let index = 0; index < gray.length; index++) {
    const pixel = index * 4;
    gray[index] = (rgba[pixel] * 77 + rgba[pixel + 1] * 150 + rgba[pixel + 2] * 29) >> 8;
  }
  return gray;
}
function gridOtsu(gray) {
  const hist = new Uint32Array(256);
  for (const value of gray) hist[value]++;
  const total = gray.length;
  let sum = 0;
  for (let value = 0; value < 256; value++) sum += value * hist[value];
  let sumLow = 0, weightLow = 0, best = 0, bestVariance = -1;
  for (let value = 0; value < 256; value++) {
    weightLow += hist[value];
    if (!weightLow) continue;
    const weightHigh = total - weightLow;
    if (!weightHigh) break;
    sumLow += value * hist[value];
    const meanLow = sumLow / weightLow, meanHigh = (sum - sumLow) / weightHigh;
    const variance = weightLow * weightHigh * (meanLow - meanHigh) * (meanLow - meanHigh);
    if (variance > bestVariance) { bestVariance = variance; best = value; }
  }
  return best;
}
function gridRuns(values) {
  const runs = [];
  let start = 0, dark = values[0];
  for (let index = 1; index < values.length; index++) {
    const next = values[index];
    if (next !== dark) { runs.push({ start, len: index - start, dark }); start = index; dark = next; }
  }
  runs.push({ start, len: values.length - start, dark });
  return runs;
}
// A finder row is dark 1, light 1, dark 3, light 1, dark 1 (module units),
// with a light quiet zone on both sides.
function gridFinderRun(runs, index, minModule) {
  if (index < 0 || index + 5 > runs.length) return null;
  const r0 = runs[index], r1 = runs[index + 1], r2 = runs[index + 2], r3 = runs[index + 3], r4 = runs[index + 4];
  if (!r0.dark || r1.dark || !r2.dark || r3.dark || !r4.dark) return null;
  const total = r0.len + r1.len + r2.len + r3.len + r4.len, module = total / 7;
  if (module < minModule) return null;
  if (Math.abs(r2.len - 3 * module) > module * 1.6) return null;
  if (Math.abs(r0.len - module) > module * .8) return null;
  if (Math.abs(r4.len - module) > module * .8) return null;
  if (Math.abs(r1.len - module) > module * .8) return null;
  if (Math.abs(r3.len - module) > module * .8) return null;
  const before = runs[index - 1], after = runs[index + 5];
  if (before && (before.dark || before.len < module * .8)) return null;
  if (after && (after.dark || after.len < module * .8)) return null;
  return { center: r0.start + total / 2, module };
}
function gridScanLines(gray, width, height, threshold, horizontal, minModule, points, step = 1) {
  const length = horizontal ? width : height, lines = horizontal ? height : width;
  const values = new Uint8Array(length);
  for (let line = 0; line < lines; line += step) {
    for (let step = 0; step < length; step++) {
      const value = horizontal ? gray[line * width + step] : gray[step * width + line];
      values[step] = value <= threshold ? 1 : 0;
    }
    const runs = gridRuns(values);
    for (let index = 0; index < runs.length; index++) {
      const found = gridFinderRun(runs, index, minModule);
      if (!found) continue;
      points.push(horizontal
        ? { x: found.center, y: line, m: found.module, axis: 0 }
        : { x: line, y: found.center, m: found.module, axis: 1 });
    }
  }
}
function gridClusterPoints(points) {
  const clusters = [];
  for (const point of points) {
    let hit = null;
    for (const cluster of clusters) {
      const module = Math.max(cluster.m, point.m);
      if (Math.abs(point.x - cluster.x) <= module * 1.4 && Math.abs(point.y - cluster.y) <= module * 1.4 &&
        Math.abs(point.m - cluster.m) <= module * .55) { hit = cluster; break; }
    }
    if (hit) {
      const count = hit.n + 1;
      hit.x = (hit.x * hit.n + point.x) / count;
      hit.y = (hit.y * hit.n + point.y) / count;
      hit.m = (hit.m * hit.n + point.m) / count;
      hit.n = count;
    } else clusters.push({ x: point.x, y: point.y, m: point.m, n: 1 });
  }
  return clusters;
}
// The perpendicular line through a cluster must show the same 1:1:3:1:1.
function gridCrossCheck(gray, width, height, threshold, cluster, horizontalOther) {
  const half = Math.max(4, Math.round(cluster.m * 5));
  const values = new Uint8Array(half * 2 + 1);
  for (let index = 0; index < values.length; index++) {
    const offset = index - half;
    const x = Math.round(horizontalOther ? cluster.x + offset : cluster.x);
    const y = Math.round(horizontalOther ? cluster.y : cluster.y + offset);
    if (x < 0 || y < 0 || x >= width || y >= height) { values[index] = 0; continue; }
    values[index] = gray[y * width + x] <= threshold ? 1 : 0;
  }
  const runs = gridRuns(values);
  for (let index = 0; index < runs.length; index++) {
    const found = gridFinderRun(runs, index, cluster.m * .55);
    if (found && Math.abs(found.center - half) <= cluster.m * 1.3 &&
      Math.abs(found.module - cluster.m) <= cluster.m * .4) return true;
  }
  return false;
}
function gridFinders(rgba, width, height, minModule = 1.3, step = 1) {
  const gray = gridGray(rgba, width, height), threshold = gridOtsu(gray);
  const points = [];
  gridScanLines(gray, width, height, threshold, true, minModule, points, step);
  gridScanLines(gray, width, height, threshold, false, minModule, points, step);
  const clusters = gridClusterPoints(points);
  const finders = [];
  for (const cluster of clusters) {
    if (cluster.n < 2) continue;
    const other = cluster.axis === 0;
    if (!gridCrossCheck(gray, width, height, threshold, cluster, other)) continue;
    finders.push(cluster);
  }
  return { finders, gray, threshold };
}
function gridChooseTriple(finders, width, height) {
  const top = finders.slice().sort((a, b) => b.n - a.n).slice(0, 6);
  let best = null;
  for (let first = 0; first < top.length; first++) {
    for (let second = first + 1; second < top.length; second++) {
      for (let third = second + 1; third < top.length; third++) {
        const points = [top[first], top[second], top[third]];
        const sides = [[0, 1], [1, 2], [0, 2]].map(([a, b]) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y));
        const hypotenuse = sides.indexOf(Math.max(...sides));
        const [a, b] = [[0, 1], [1, 2], [0, 2]][hypotenuse];
        const vertex = 3 - a - b, legA = points[a], legB = points[b], corner = points[vertex];
        const lengthA = Math.hypot(legA.x - corner.x, legA.y - corner.y);
        const lengthB = Math.hypot(legB.x - corner.x, legB.y - corner.y);
        const ratio = Math.max(lengthA, lengthB) / Math.max(1, Math.min(lengthA, lengthB));
        const dot = ((legA.x - corner.x) * (legB.x - corner.x) + (legA.y - corner.y) * (legB.y - corner.y)) /
          Math.max(1, lengthA * lengthB);
        const modules = [points[0].m, points[1].m, points[2].m];
        const moduleRatio = Math.max(...modules) / Math.max(.5, Math.min(...modules));
        if (ratio > 1.55 || Math.abs(dot) > .45 || moduleRatio > 1.55) continue;
        const module = (lengthA + lengthB) / (2 * GRID_SPAN);
        const center = { x: corner.x + (legA.x - corner.x) * .5 + (legB.x - corner.x) * .5, y: corner.y + (legA.y - corner.y) * .5 + (legB.y - corner.y) * .5 };
        if (center.x < 0 || center.y < 0 || center.x >= width || center.y >= height) continue;
        const score = (points[0].n + points[1].n + points[2].n) * 2 - Math.abs(dot) * 8 - Math.abs(Math.log(ratio)) * 4 - Math.abs(Math.log(moduleRatio)) * 5;
        if (!best || score > best.score) best = { corner, legA, legB, module, score, hits: points[0].n + points[1].n + points[2].n };
      }
    }
  }
  return best;
}
// The two legs are indistinguishable geometrically; the calibration block is
// not, so both axis assignments are scored and the wrong one is discarded.
function gridLockOf(rgba, width, height, triple) {
  const options = [];
  for (const [tr, bl] of [[triple.legA, triple.legB], [triple.legB, triple.legA]]) {
    const t = gridAffineFrom(triple.corner, tr, bl);
    const cal = gridReadCal(rgba, width, height, t);
    options.push({ t, cal, score: cal.score, module: gridModulePx(t, width), corners: [triple.corner, tr, bl] });
  }
  options.sort((a, b) => b.score - a.score);
  return options[0].score >= 4 ? options[0] : null;
}
function gridFindNearLock(rgba, width, height, predicted, tolerance = .07) {
  // Once the symbol is large, every other scan line already crosses the 7-row
  // finder band several times: halving the work keeps the track without loss.
  const module = gridModulePx(predicted, width);
  const found = gridFinders(rgba, width, height, Math.max(1.1, module * .5), module >= 6 ? 2 : 1);
  const triple = gridChooseTriple(found.finders, width, height);
  if (!triple) return null;
  const lock = gridLockOf(rgba, width, height, triple);
  if (!lock) return null;
  const expected = [gridAt(predicted, GRID_TL, GRID_TL), gridAt(predicted, GRID_TL + GRID_SPAN, GRID_TL), gridAt(predicted, GRID_TL, GRID_TL + GRID_SPAN)];
  const actual = lock.corners.map(point => ({ x: point.x / width, y: point.y / height }));
  const error = Math.max(...expected.map((point, index) => Math.hypot(point.x - actual[index].x, point.y - actual[index].y)));
  if (error > tolerance) return null;
  const t = lock.t;
  return { t: { ...t, ox: t.ox / width, oy: t.oy / height, ux: t.ux / width, uy: t.uy / height, vx: t.vx / width, vy: t.vy / height }, cal: lock.cal, error };
}
function gridDetect(rgba, width, height) {
  const found = gridFinders(rgba, width, height);
  const triple = gridChooseTriple(found.finders, width, height);
  if (!triple) return null;
  const lock = gridLockOf(rgba, width, height, triple);
  if (!lock) return null;
  const t = lock.t;
  return {
    t: { ox: t.ox / width, oy: t.oy / height, ux: t.ux / width, uy: t.uy / height, vx: t.vx / width, vy: t.vy / height },
    cal: lock.cal, module: lock.module / width, finders: found.finders.length, hits: triple.hits
  };
}
// Normalised bounding box of the symbol plus quiet zone, padded for motion.
function gridSymbolRect(t, pad = .06) {
  const corners = [gridAt(t, -GRID_QUIET, -GRID_QUIET), gridAt(t, GRID_MODULES + GRID_QUIET, -GRID_QUIET),
    gridAt(t, -GRID_QUIET, GRID_MODULES + GRID_QUIET), gridAt(t, GRID_MODULES + GRID_QUIET, GRID_MODULES + GRID_QUIET)];
  let x0 = Math.min(...corners.map(point => point.x)), x1 = Math.max(...corners.map(point => point.x));
  let y0 = Math.min(...corners.map(point => point.y)), y1 = Math.max(...corners.map(point => point.y));
  const grow = Math.max(.012, Math.max(x1 - x0, y1 - y0) * pad);
  x0 = Math.max(0, x0 - grow); y0 = Math.max(0, y0 - grow);
  x1 = Math.min(1, x1 + grow); y1 = Math.min(1, y1 + grow);
  return { x: x0, y: y0, w: Math.max(.04, x1 - x0), h: Math.max(.04, y1 - y0) };
}
function gridToPixels(t, width, height) {
  return { ox: t.ox * width, oy: t.oy * height, ux: t.ux * width, uy: t.uy * height, vx: t.vx * width, vy: t.vy * height };
}
function gridDuration(length) {
  const stream = 4 + 1 + Math.max(0, Math.min(64, length)) + 2;
  return Math.ceil(stream / 2) * GRID_DWELL + 460;
}
function gridMapTransform(t, map) {
  return { ox: (t.ox - map.x) / map.sx, oy: (t.oy - map.y) / map.sy, ux: t.ux / map.sx, uy: t.uy / map.sy, vx: t.vx / map.sx, vy: t.vy / map.sy };
}

// ── per-frame assembly ──────────────────────────────────────────────────────
// Frames of one message share a random 4-byte tag. Each byte must arrive twice
// with the same value before it counts, so a rare CRC collision cannot poison
// the stream, and a bad pass is simply refilled by the next repeat.
class GridAssembler {
  constructor(votes = 2, limit = 72) {
    this.votes = votes; this.limit = limit;
    this.reset();
  }
  reset() {
    this.buffer = new Uint8Array(this.limit);
    this.hits = new Uint8Array(this.limit);
    this.confirmed = new Uint8Array(this.limit);
    this.tag = null; this.total = null; this.last = 0; this.frames = 0; this.invalid = 0;
  }
  get verified() {
    if (this.total === null) return 0;
    let count = 0;
    for (let index = 5; index < 5 + this.total && index < this.limit; index++) count += this.confirmed[index];
    return count;
  }
  put(offset, value) {
    if (offset < 0 || offset >= this.limit) return;
    if (this.hits[offset] && this.buffer[offset] !== value) { this.hits[offset] = 0; this.confirmed[offset] = 0; }
    if (!this.hits[offset]) this.buffer[offset] = value;
    if (this.hits[offset] < 255) this.hits[offset]++;
    if (this.hits[offset] >= this.votes) this.confirmed[offset] = 1;
  }
  push(frame, now) {
    if (!frame || frame.invalid || !Number.isInteger(frame.seq) || frame.seq < 0 || frame.seq > 255) {
      this.invalid++; return { invalid: true };
    }
    if (frame.bytes && (frame.bytes.length !== 4 || gridCRC8(frame.bytes.slice(0, 3)) !== frame.bytes[3])) {
      this.invalid++; return { invalid: true };
    }
    const offset = frame.binary ? frame.seq : frame.seq * 2;
    if (offset >= this.limit) return {};
    if (frame.binary) {
      this.frames++;
      this.put(offset, frame.a);
      this.last = now;
      return this.settle(now);
    }
    if (offset + 1 >= this.limit) return {};
    this.frames++;
    // A new pass starts at sequence 0. A different first pair means a different
    // message, so the stale partial is dropped instead of being mixed in.
    if (frame.seq === 0 && this.hits[0] && this.buffer[0] !== frame.a) this.reset();
    if (frame.seq === 1 && this.hits[2] && this.buffer[2] !== frame.a) this.reset();
    this.put(offset, frame.a);
    this.put(offset + 1, frame.b);
    this.last = now;
    return this.settle(now);
  }
  settle(now) {
    if (this.confirmed[0] && this.confirmed[1] && this.confirmed[2] && this.confirmed[3] && this.confirmed[4]) {
      const total = this.buffer[4];
      if (total > 64) { this.reset(); return { invalid: true }; }
      this.total = total;
      this.tag = Array.from(this.buffer.slice(0, 4));
    }
    if (this.total === null) return { bytes: 0, total: null };
    const need = 5 + this.total + 2;
    for (let index = 0; index < need && index < this.limit; index++) if (!this.confirmed[index]) return { bytes: this.verified, total: this.total };
    const body = Array.from(this.buffer.slice(0, need - 2));
    if (gridCRC16(body) !== (this.buffer[need - 2] << 8 | this.buffer[need - 1])) { this.reset(); return { invalid: true }; }
    const data = this.buffer.slice(5, 5 + this.total);
    let message;
    try { message = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { this.reset(); return { invalid: true }; }
    const receipt = this.tag.slice();
    this.reset();
    return { message, receipt, bytes: data.length, total: data.length };
  }
}

// ── tracker: coarse lock → fine refinement → cells ─────────────────────────
class GridTracker {
  constructor() {
    this.lock = null;          // { t (normalised), cal, module, seen, misses }
    this.assembler = new GridAssembler();
    this.mode = 'quad';
    this.stats = { scans: 0, finds: 0, locks: 0, reads: 0, frames: 0 };
    this.debug = { finders: 0, module: 0, candidates: 0 };
    this.lastLock = 0;
  }
  reset() { this.lock = null; this.assembler.reset(); }
  // coarsePixels: low-resolution frame (square pixels). finePull(rect) returns
  // {pixels,width,height} cropped from the same camera frame, or null.
  step(rgba, width, height, now, finePull = null) {
    this.stats.scans++;
    let best = null;
    if (this.lock) {
      const near = gridFindNearLock(rgba, width, height, this.lock.t, .1);
      if (near) best = near;
    }
    if (!best) {
      const detect = gridDetect(rgba, width, height);
      if (detect) { best = detect; this.stats.finds++; }
    }
    if (!best) {
      if (this.lock && now - this.lock.seen > 1200) this.lock = null;
      this.debug.finders = 0; this.debug.module = 0;
      return { status: this.lock ? 'lost' : 'searching', bytes: this.assembler.verified, total: this.assembler.total };
    }
    const rect = gridSymbolRect(best.t);
    let readPixels = rgba, readWidth = width, readHeight = height, readTransform = gridToPixels(best.t, width, height), cal = best.cal, source = 'coarse';
    let scene = best.t;
    if (finePull) {
      const crop = finePull(rect);
      if (crop && crop.width > 8 && crop.height > 8) {
        const used = crop.rect || rect;
        const map = { x: used.x, y: used.y, sx: used.w / crop.width, sy: used.h / crop.height };
        const predicted = gridMapTransform(best.t, map);
        const near = gridFindNearLock(crop.pixels, crop.width, crop.height, predicted, .09);
        if (near) {
          readPixels = crop.pixels; readWidth = crop.width; readHeight = crop.height;
          readTransform = gridToPixels(near.t, crop.width, crop.height); cal = near.cal; source = 'fine';
          scene = { ox: map.x + near.t.ox * map.sx, oy: map.y + near.t.oy * map.sy,
            ux: near.t.ux * map.sx, uy: near.t.uy * map.sy, vx: near.t.vx * map.sx, vy: near.t.vy * map.sy };
        }
      }
    }
    const frame = gridReadFrame(readPixels, readWidth, readHeight, readTransform, cal, this.mode === 'binary');
    this.stats.reads++;
    this.debug = { finders: best.finders || 3, module: Math.round(gridModulePx(scene, width)), candidates: best.hits || 0, source };
    const module = gridModulePx(scene, width);
    // Below ~2 px per module the finder centres are too coarse to trust: keep
    // hunting instead of showing a lock that cannot read a cell.
    if (module < 2.2) return { status: 'toosmall', lock: null, rect, module, bytes: this.assembler.verified, total: this.assembler.total };
    this.lock = { t: scene, cal, module, seen: now, misses: 0 };
    this.stats.locks++;
    if (frame && !frame.invalid) {
      this.stats.frames++;
      const assembled = this.assembler.push(frame, now);
      if (assembled.message !== undefined) return { status: 'message', message: assembled.message, receipt: assembled.receipt, bytes: assembled.bytes, total: assembled.total, lock: scene, rect, frame, source };
      return { status: 'reading', lock: scene, rect, frame, bytes: assembled.bytes, total: assembled.total, confidence: frame.confidence, source };
    }
    return { status: 'locked', lock: scene, rect, frame: null, bytes: this.assembler.verified, total: this.assembler.total, source };
  }
}

// ── drawing ────────────────────────────────────────────────────────────────
// Everything is derived from one module table so the phone-side drawing and
// the test renderer cannot drift apart.
function gridModuleColor(i, j, cells) {
  if ((i < 7 && j < 7) || (i >= 11 && j < 7) || (i < 7 && j >= 11)) {
    const di = i < 7 ? i : i - 11, dj = j < 7 ? j : j - 11;
    const ring = Math.max(Math.abs(di - 3), Math.abs(dj - 3));
    return ring === 3 || ring <= 1 ? [0, 0, 0] : [255, 255, 255];
  }
  if (i >= 11 && j >= 11) {
    if (i <= 12) return [255, 255, 255];
    if (i <= 14) return [0, 0, 0];
    if (i === 15) return [255, 0, 0];
    if (i === 16) return [0, 255, 0];
    return [0, 0, 255];
  }
  if (i >= GRID_DATA && i < GRID_DATA + GRID_SIZE && j >= GRID_DATA && j < GRID_DATA + GRID_SIZE) {
    return GRID_LEVELS[(cells[(j - GRID_DATA) * GRID_SIZE + (i - GRID_DATA)] | 0) & 3];
  }
  return [255, 255, 255];
}
// Renders a symbol into an RGBA buffer through an affine transform (px units).
// Used by the camera simulator and by the in-page preview.
function gridRenderSprite(rgba, width, height, t, cells) {
  const determinant = t.ux * t.vy - t.uy * t.vx;
  if (!determinant) return;
  const corners = [gridAt(t, -GRID_QUIET, -GRID_QUIET), gridAt(t, GRID_MODULES + GRID_QUIET, -GRID_QUIET),
    gridAt(t, -GRID_QUIET, GRID_MODULES + GRID_QUIET), gridAt(t, GRID_MODULES + GRID_QUIET, GRID_MODULES + GRID_QUIET)];
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map(point => point.x))));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(...corners.map(point => point.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map(point => point.y))));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(...corners.map(point => point.y))));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x + .5 - t.ox, dy = y + .5 - t.oy;
    const mx = (dx * t.vy - dy * t.vx) / determinant + GRID_TL;
    const my = (-dx * t.uy + dy * t.ux) / determinant + GRID_TL;
    if (mx < -GRID_QUIET || my < -GRID_QUIET || mx >= GRID_MODULES + GRID_QUIET || my >= GRID_MODULES + GRID_QUIET) continue;
    const color = mx < 0 || my < 0 || mx >= GRID_MODULES || my >= GRID_MODULES
      ? [255, 255, 255] : gridModuleColor(Math.floor(mx), Math.floor(my), cells);
    const pixel = (y * width + x) * 4;
    rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2]; rgba[pixel + 3] = 255;
  }
}
function gridDrawSymbol(canvas, cells, dpr = 1) {
  const css = Math.max(1, Math.round(Math.min(canvas.clientWidth || 320, canvas.clientHeight || 320)));
  const size = Math.max(240, Math.round(css * Math.min(2, dpr || 1)));
  if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return size;
  ctx.fillStyle = '#050506';
  ctx.fillRect(0, 0, size, size);
  if (!cells) return size;
  const module = Math.max(1, Math.floor(size / (GRID_MODULES + GRID_QUIET * 2)));
  const left = Math.round((size - module * GRID_MODULES) / 2);
  const top = left;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(left - Math.round(module * GRID_QUIET), top - Math.round(module * GRID_QUIET),
    module * GRID_MODULES + Math.round(module * GRID_QUIET * 2), module * GRID_MODULES + Math.round(module * GRID_QUIET * 2));
  for (let j = 0; j < GRID_MODULES; j++) {
    let runStart = 0, runColor = gridModuleColor(0, j, cells);
    for (let i = 1; i <= GRID_MODULES; i++) {
      const color = i < GRID_MODULES ? gridModuleColor(i, j, cells) : null;
      if (color && color[0] === runColor[0] && color[1] === runColor[1] && color[2] === runColor[2]) continue;
      const x = left + runStart * module, w = (i - runStart) * module;
      const inGrid = j >= GRID_DATA && j < GRID_DATA + GRID_SIZE && runStart >= GRID_DATA && i <= GRID_DATA + GRID_SIZE;
      if (inGrid) {
        // A hairline gap turns the data area into a readable 4x4 tile grid
        // even when a whole row happens to share one colour.
        const pad = Math.max(1, module * .07);
        for (let cell = runStart; cell < i; cell++) {
          const tint = gridModuleColor(cell, j, cells);
          if (tint[0] === 255 && tint[1] === 255 && tint[2] === 255) continue;
          ctx.fillStyle = 'rgb(' + tint[0] + ',' + tint[1] + ',' + tint[2] + ')';
          ctx.fillRect(left + cell * module + pad, top + j * module + pad, Math.max(1, module - pad * 2), Math.max(1, module - pad * 2));
        }
      } else if (!(runColor[0] === 255 && runColor[1] === 255 && runColor[2] === 255)) {
        ctx.fillStyle = 'rgb(' + runColor[0] + ',' + runColor[1] + ',' + runColor[2] + ')';
        ctx.fillRect(x, top + j * module, w, module);
      }
      runStart = i; runColor = color || runColor;
    }
  }
  return size;
}
if (typeof window !== 'undefined') {
  window.gridSymbolVersion = 'v2';
}
