// ── Spatial Grid v3 ─────────────────────────────────────────────────────────
// The receiver never hunts for "pixels that changed colour". It looks for four
// QR-style finder patterns, fits a full projective transform (homography)
// through their centres, and from then on only reads cells inside that warped
// quadrilateral. Background motion is outside the lock, so it is never
// sampled; tilt and perspective are undone by the homography instead of being
// approximated by an axis-aligned box.
//
// Symbol geometry (24×24 modules, 1.2-module white quiet zone):
//   modules 0..6 × 0..6      finder 1 (top-left)
//   modules 17..23 × 0..6    finder 2 (top-right)
//   modules 0..6 × 17..23    finder 3 (bottom-left)
//   modules 17..23 × 17..23  finder 4 (bottom-right — the 4th correspondence
//                            that turns a 6-DOF affine fit into an 8-DOF one)
//   modules 8..14 × 0..6     calibration strip (white, black, R, G, B bars)
//   modules 8..14 × 17..23   the same strip mirrored along the bottom edge, so
//                            a glare spot on one edge still leaves a reference
//   modules 7..16 × 7..16    data: 10×10 cells, 2 bits per cell = 25 bytes
//
// One packet is one frame: [ver, len, tag(4), seq, payload(16), crc16(2)].
// k data packets plus m Reed-Solomon parity packets cover the stream, so any k
// of the k+m frames rebuild the message: one dropped or glared frame costs a
// frame, never the whole transfer.
const GRID_MODULES = 24, GRID_QUIET = 1.2, GRID_DWELL = 170;
const GRID_FINDER = 7, GRID_DATA = 7, GRID_SIZE = 10, GRID_SPAN = 17;
// Finder centres in the order TL, TR, BR, BL — the same cyclic order the
// detector produces, so a candidate cycle can be handed straight to
// gridHomography.
const GRID_LOCAL = [[3.5, 3.5], [20.5, 3.5], [20.5, 20.5], [3.5, 20.5]];
const GRID_LEVELS = [[255, 48, 64], [64, 255, 96], [64, 80, 255], [255, 255, 255]];
const GRID_TARGETS = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]];
const GRID_LIMIT = 64;
// Calibration strip: x centre and role of each bar (modules 8-9, 10-11, 12,
// 13, 14). One strip sits at y 3.5 (top edge), one at y 20.5 (bottom edge).
const GRID_BARS = [[9, 0, 2], [11, 1, 2], [12.5, 2, 1], [13.5, 3, 1], [14.5, 4, 1]];
const GRID_BAR_COLORS = [[255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]];
const GRID_CAL_Y = [3.5, 20.5];
// Four corner cells are not payload: they carry the orientation. The top-left
// data cell is red and the other three are white, which no rotation or mirror
// of the symbol can reproduce — that is what settles which of the eight ways to
// label the four finders is the real one.
const GRID_CORNER_CELLS = [0, GRID_SIZE - 1, GRID_SIZE * GRID_SIZE - 1, GRID_SIZE * (GRID_SIZE - 1)];
const GRID_CORNER_SYMBOLS = [0, 3, 3, 3];
// 24 bytes fit the 96 payload cells (100 minus the four orientation cells):
// seq(1) | body(16) | mend(5) | crc16(2). The body is [ver, len, tag(3), chunk]
// and the mend bytes are a Reed-Solomon codeword over seq+body, so up to five
// damaged bytes in one frame — glare over a few cells, a blurred edge, a
// thumbprint — are rebuilt inside that frame instead of losing it.
const GRID_BYTES = 24, GRID_BODY = 16, GRID_MEND = 5, GRID_BLOCK = 22;
const GRID_CHUNK = GRID_BODY - 5, GRID_HEADER = 1, GRID_TAG = 3;
const GRID_VERSION = 3;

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

// ── Reed-Solomon over GF(256) ───────────────────────────────────────────────
// A Reed-Solomon codeword is a polynomial of degree < k evaluated at n fixed
// points: data symbols at x = 0..k-1, parity at x = k..n-1. Any k of the n
// values determine the polynomial, so erasure decoding is Lagrange
// interpolation over the k frames that did arrive — exact, not a heuristic,
// for up to m missing frames.
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
(function () {
  let value = 1;
  for (let index = 0; index < 255; index++) {
    GF_EXP[index] = value; GF_LOG[value] = index;
    value <<= 1; if (value & 256) value ^= 0x11d;
  }
  for (let index = 255; index < 512; index++) GF_EXP[index] = GF_EXP[index - 255];
})();
function gfMul(a, b) { return a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0; }
function gfInv(a) { return GF_EXP[255 - GF_LOG[a]]; }

function gridPlan(length) {
  const size = Math.max(0, Math.min(GRID_LIMIT, length | 0));
  const k = Math.max(1, Math.ceil(size / GRID_CHUNK));
  const m = Math.min(8, Math.max(3, Math.ceil(k / 2)));
  return { k, m, n: k + m, length: size };
}
// Systematic evaluation code: parity[step] = p(k+step) for the polynomial p
// that passes through (0..k-1, data). O(k²) per byte position, k ≤ 4 here.
function gridParity(values, m) {
  const k = values.length, out = new Array(m).fill(0);
  const scale = new Array(k);
  for (let slot = 0; slot < k; slot++) {
    let total = 1;
    for (let other = 0; other < k; other++) if (other !== slot) total = gfMul(total, slot ^ other);
    scale[slot] = gfInv(total);
  }
  for (let step = 0; step < m; step++) {
    const x = k + step;
    let sum = 0;
    for (let slot = 0; slot < k; slot++) {
      let weight = 1;
      for (let other = 0; other < k; other++) if (other !== slot) weight = gfMul(weight, x ^ other);
      sum ^= gfMul(values[slot], gfMul(weight, scale[slot]));
    }
    out[step] = sum;
  }
  return out;
}
// points: [{x, value}] with exactly k entries. Returns a function of x that
// reproduces the polynomial, i.e. the packets that never arrived.
function gridInterpolate(points) {
  const k = points.length, scale = new Array(k);
  for (let slot = 0; slot < k; slot++) {
    let total = 1;
    for (let other = 0; other < k; other++) if (other !== slot) total = gfMul(total, points[slot].x ^ points[other].x);
    scale[slot] = gfInv(total);
  }
  return x => {
    let sum = 0;
    for (let slot = 0; slot < k; slot++) {
      let weight = 1;
      for (let other = 0; other < k; other++) if (other !== slot) weight = gfMul(weight, x ^ points[other].x);
      sum ^= gfMul(points[slot].value, gfMul(weight, scale[slot]));
    }
    return sum;
  };
}

// ── packets ─────────────────────────────────────────────────────────────────
// Every packet repeats the header (version, length, tag), so losing any single
// frame — including the first — never blinds the receiver to what the stream
// is. The frame count follows from the length, so k, m and n need no space.
function gridPackets(tag, data) {
  const plan = gridPlan(data.length), chunks = [];
  const source = data instanceof Uint8Array ? data : Uint8Array.from(data);
  for (let slot = 0; slot < plan.k; slot++) {
    const chunk = new Uint8Array(GRID_CHUNK);
    chunk.set(source.subarray(slot * GRID_CHUNK, Math.min(source.length, (slot + 1) * GRID_CHUNK)));
    chunks.push(chunk);
  }
  const originals = chunks.slice(0, plan.k);
  for (let step = 0; step < plan.m; step++) {
    const parity = new Uint8Array(GRID_CHUNK);
    for (let at = 0; at < GRID_CHUNK; at++) parity[at] = gridParity(originals.map(chunk => chunk[at]), plan.m)[step];
    chunks.push(parity);
  }
  return { plan, tag: Array.from(tag).slice(0, GRID_TAG), chunks };
}
function gridPacketBytes(version, length, tag, seq, chunk) {
  const bytes = new Uint8Array(GRID_BYTES);
  bytes[0] = seq;
  bytes[1] = version; bytes[2] = length;
  bytes[3] = tag[0]; bytes[4] = tag[1]; bytes[5] = tag[2];
  bytes.set(chunk, GRID_HEADER + 5);
  // The 22-byte codeword is seq + body; its last five symbols are parity.
  const symbols = Array.from(bytes.slice(0, GRID_BLOCK - GRID_MEND));
  const parity = gridParity(symbols, GRID_MEND);
  for (let step = 0; step < GRID_MEND; step++) bytes[GRID_BLOCK - GRID_MEND + step] = parity[step];
  const check = gridCRC16(bytes.slice(0, GRID_BLOCK));
  bytes[GRID_BLOCK] = check >> 8; bytes[GRID_BLOCK + 1] = check & 255;
  return bytes;
}
// Packet bytes → 100 data cells, with the four orientation cells fixed.
function gridCellsOf(bytes) {
  const cells = new Array(GRID_SIZE * GRID_SIZE).fill(0);
  GRID_CORNER_CELLS.forEach((slot, index) => { cells[slot] = GRID_CORNER_SYMBOLS[index]; });
  let slot = 0;
  for (const byte of bytes) for (let shift = 6; shift >= 0; shift -= 2) {
    while (GRID_CORNER_CELLS.includes(slot)) slot++;
    cells[slot++] = (byte >> shift) & 3;
  }
  return cells;
}
function gridFrames(tag, data) {
  const { plan, chunks } = gridPackets(tag, data);
  return chunks.map((chunk, seq) => {
    const bytes = gridPacketBytes(GRID_VERSION, plan.length, tag, seq, chunk);
    return { seq, chunk, bytes, cells: gridCellsOf(bytes) };
  });
}
// Rebuilds up to GRID_MEND damaged bytes of one frame from its parity. The
// erasures are chosen by how little the cells of that byte are trusted, so a
// glare smear or a blurred edge is repaired instead of thrown away; the CRC16
// still has the last word, so a wrong guess can only cost the frame.
function gridMend(bytes, trust = null) {
  if (!bytes || bytes.length !== GRID_BYTES) return null;
  const block = Array.from(bytes.slice(0, GRID_BLOCK));
  const check = bytes[GRID_BLOCK] << 8 | bytes[GRID_BLOCK + 1];
  if (gridCRC16(block) === check) return { bytes: Uint8Array.from(bytes), repaired: 0 };
  const rank = Array.from({ length: GRID_BLOCK }, (_, index) => index)
    .sort((a, b) => (trust ? trust[a] - trust[b] : 0) || a - b);
  const erased = rank.slice(0, GRID_MEND);
  const known = [];
  for (let x = 0; x < GRID_BLOCK; x++) if (!erased.includes(x)) known.push({ x, value: block[x] });
  if (known.length < GRID_BLOCK - GRID_MEND) return null;
  const curve = gridInterpolate(known);
  for (const x of erased) block[x] = curve(x);
  if (gridCRC16(block) !== check) return null;
  const repaired = Uint8Array.from(bytes);
  repaired.set(block, 0);
  return { bytes: repaired, repaired: GRID_MEND };
}
// Everything the receiver needs, from one packet alone.
function gridParse(bytes) {
  if (!bytes || bytes.length !== GRID_BYTES) return null;
  const check = bytes[GRID_BLOCK] << 8 | bytes[GRID_BLOCK + 1];
  if (gridCRC16(bytes.slice(0, GRID_BLOCK)) !== check) return null;
  if (bytes[1] !== GRID_VERSION) return null;
  const plan = gridPlan(bytes[2]);
  if (bytes[0] >= plan.n) return null;
  return {
    version: bytes[1], plan, seq: bytes[0],
    tag: [bytes[3], bytes[4], bytes[5]],
    payload: bytes.slice(GRID_HEADER + 5, GRID_HEADER + 5 + GRID_CHUNK)
  };
}
// Rebuilds the message from any k of the n packets. Either exact bytes or
// nothing: the caller validates with UTF-8 and the tag.
function gridRecover(packets, plan) {
  if (packets.length < plan.k) return null;
  const chosen = packets.slice(0, plan.k);
  const data = new Uint8Array(plan.length);
  for (let at = 0; at < GRID_CHUNK; at++) {
    const curve = gridInterpolate(chosen.map(packet => ({ x: packet.seq, value: packet.payload[at] })));
    for (let slot = 0; slot < plan.k; slot++) {
      const index = slot * GRID_CHUNK + at;
      if (index < plan.length) data[index] = curve(slot);
    }
  }
  return data;
}

// ── geometry: homography ────────────────────────────────────────────────────
// H maps module coordinates to pixels: x' = (h0·x + h1·y + h2) / (h6·x + h7·y + 1).
function gridSolve(matrix, vector) {
  const size = vector.length, rows = matrix.map((row, index) => row.concat([vector[index]]));
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    if (pivot !== column) { const swap = rows[pivot]; rows[pivot] = rows[column]; rows[column] = swap; }
    const scale = rows[column][column];
    for (let row = column + 1; row < size; row++) {
      const factor = rows[row][column] / scale;
      if (!factor) continue;
      for (let at = column; at <= size; at++) rows[row][at] -= factor * rows[column][at];
    }
  }
  const out = new Array(size).fill(0);
  for (let row = size - 1; row >= 0; row--) {
    let total = rows[row][size];
    for (let at = row + 1; at < size; at++) total -= rows[row][at] * out[at];
    out[row] = total / rows[row][row];
  }
  return out;
}
function gridHomography(src, dst) {
  const matrix = [], vector = [];
  for (let index = 0; index < 4; index++) {
    const { x, y } = src[index], target = dst[index];
    matrix.push([x, y, 1, 0, 0, 0, -target.x * x, -target.x * y]);
    matrix.push([0, 0, 0, x, y, 1, -target.y * x, -target.y * y]);
    vector.push(target.x, target.y);
  }
  return gridSolve(matrix, vector);
}
const GRID_CORNER_SRC = [{ x: 0, y: 0 }, { x: GRID_MODULES, y: 0 }, { x: GRID_MODULES, y: GRID_MODULES }, { x: 0, y: GRID_MODULES }];
const GRID_CENTRE_SRC = GRID_LOCAL.map(([x, y]) => ({ x, y }));
function gridCornersHomography(corners) { return gridHomography(GRID_CORNER_SRC, corners); }
function gridCentresHomography(centres) { return gridHomography(GRID_CENTRE_SRC, centres); }
function gridProject(h, mx, my) {
  const scale = h[6] * mx + h[7] * my + 1;
  return { x: (h[0] * mx + h[1] * my + h[2]) / scale, y: (h[3] * mx + h[4] * my + h[5]) / scale };
}
// 3×3 inverse of [h0 h1 h2; h3 h4 h5; h6 h7 1], normalised so [8] is 1.
function gridInvert(h) {
  const [a, b, c, d, e, f, g, i] = h;
  const co = [e - f * i, c * i - b, b * f - c * e,
    f * g - d, a - c * g, c * d - a * f,
    d * i - e * g, b * g - a * i, a * e - b * d];
  const det = a * co[0] + b * co[3] + c * co[6];
  if (!det) return null;
  // Any non-zero multiple of the adjugate is the same map, so normalise by
  // co[8] to keep the homogeneous denominator at 1.
  const scale = co[8] ? 1 / co[8] : 1;
  return co.map(value => value * scale);
}
function gridCornerList(h, margin = 0) {
  const at = GRID_MODULES + margin;
  return [gridProject(h, -margin, -margin), gridProject(h, at, -margin), gridProject(h, at, at), gridProject(h, -margin, at)];
}
function gridModuleOf(h) {
  const origin = gridProject(h, 0, 0), across = gridProject(h, 1, 0), down = gridProject(h, 0, 1);
  return (Math.hypot(across.x - origin.x, across.y - origin.y) + Math.hypot(down.x - origin.x, down.y - origin.y)) / 2;
}
// Pixel-space homography → normalised (0..1 of width/height) homography.
function gridNormalise(h, width, height) {
  return [h[0] / width, h[1] / width, h[2] / width, h[3] / height, h[4] / height, h[5] / height, h[6], h[7]];
}
function gridRectOf(h, pad = .06) {
  const corners = gridCornerList(h, GRID_QUIET);
  let x0 = Math.min(...corners.map(point => point.x)), x1 = Math.max(...corners.map(point => point.x));
  let y0 = Math.min(...corners.map(point => point.y)), y1 = Math.max(...corners.map(point => point.y));
  const grow = Math.max(.012, Math.max(x1 - x0, y1 - y0) * pad);
  x0 = Math.max(0, x0 - grow); y0 = Math.max(0, y0 - grow);
  x1 = Math.min(1, x1 + grow); y1 = Math.min(1, y1 + grow);
  return { x: x0, y: y0, w: Math.max(.04, x1 - x0), h: Math.max(.04, y1 - y0) };
}
// Composes a pixel-space lock with a crop taken out of the same frame, so the
// fine pass can search in its own pixel coordinates.
function gridInto(h, used, cropWidth, cropHeight, width, height) {
  if (!used || !used.w || !used.h) return h.slice();
  const offsetX = used.x * cropWidth / used.w, offsetY = used.y * cropHeight / used.h;
  const scaleX = cropWidth / (used.w * width), scaleY = cropHeight / (used.h * height);
  return [
    h[0] * scaleX - offsetX * h[6], h[1] * scaleX - offsetX * h[7], h[2] * scaleX - offsetX,
    h[3] * scaleY - offsetY * h[6], h[4] * scaleY - offsetY * h[7], h[5] * scaleY - offsetY,
    h[6], h[7]
  ];
}
function gridOutOf(h, used, cropWidth, cropHeight, width, height) {
  if (!used || !used.w || !used.h) return h.slice();
  // crop = (frame - used.x·width) · cropWidth/(used.w·width), so frame takes the
  // crop's pixel offset back in frame pixels, not crop pixels.
  const offsetX = used.x * width, offsetY = used.y * height;
  const scaleX = used.w * width / cropWidth, scaleY = used.h * height / cropHeight;
  return [
    h[0] * scaleX + offsetX * h[6], h[1] * scaleX + offsetX * h[7], h[2] * scaleX + offsetX,
    h[3] * scaleY + offsetY * h[6], h[4] * scaleY + offsetY * h[7], h[5] * scaleY + offsetY,
    h[6], h[7]
  ];
}

// ── sampling ────────────────────────────────────────────────────────────────
function gridLuma(rgb) { return .299 * rgb[0] + .587 * rgb[1] + .114 * rgb[2]; }
function gridPick(rgba, width, height, x, y, box) {
  const x0 = Math.max(0, Math.min(width - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.round(y)));
  if (box <= 1) { const index = (y0 * width + x0) * 4; return [rgba[index], rgba[index + 1], rgba[index + 2]]; }
  const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
  const total = [0, 0, 0];
  for (let down = y0; down <= y1; down++) for (let across = x0; across <= x1; across++) {
    const index = (down * width + across) * 4;
    total[0] += rgba[index]; total[1] += rgba[index + 1]; total[2] += rgba[index + 2];
  }
  const count = (x1 - x0 + 1) * (y1 - y0 + 1);
  return [total[0] / count, total[1] / count, total[2] / count];
}
// Median of five probes: one specular pixel or a dust fleck cannot move a cell.
const GRID_PROBES = [[0, 0], [.27, 0], [-.27, 0], [0, .27], [0, -.27]];
function gridProbe(rgba, width, height, h, mx, my, box) {
  const channels = [[], [], []];
  for (const [dx, dy] of GRID_PROBES) {
    const point = gridProject(h, mx + dx, my + dy);
    const rgb = gridPick(rgba, width, height, point.x, point.y, box);
    channels[0].push(rgb[0]); channels[1].push(rgb[1]); channels[2].push(rgb[2]);
  }
  return [channels[0].sort((a, b) => a - b)[2], channels[1].sort((a, b) => a - b)[2], channels[2].sort((a, b) => a - b)[2]];
}
function gridMix(a, b, weight) {
  return [a[0] + (b[0] - a[0]) * weight, a[1] + (b[1] - a[1]) * weight, a[2] + (b[2] - a[2]) * weight];
}
function gridClamp01(value, low, high) { return Math.max(0, Math.min(1, (value - low) / (high - low))); }

// White and black observed at each finder, interpolated to the cell being read.
// A phone screen lit by a window has a brightness ramp across it; one global
// threshold turns that ramp into misread cells near the bright edge.
function gridLocalRefs(rgba, width, height, h, box) {
  const white = [], black = [];
  for (const [cx, cy] of GRID_LOCAL) {
    const originX = cx - 3.5, originY = cy - 3.5;
    const ring = [[1.5, 3.5], [5.5, 3.5], [3.5, 1.5], [3.5, 5.5]].map(([x, y]) => {
      const point = gridProject(h, originX + x, originY + y);
      return gridPick(rgba, width, height, point.x, point.y, box);
    });
    white.push([0, 1, 2].map(channel => ring.reduce((sum, rgb) => sum + rgb[channel], 0) / 4));
    const centre = gridProject(h, cx, cy);
    black.push(gridPick(rgba, width, height, centre.x, centre.y, box));
  }
  return { white, black };
}
function gridRefsAt(refs, mx, my) {
  const tx = gridClamp01(mx, 3.5, 20.5), ty = gridClamp01(my, 3.5, 20.5);
  // refs are in TL, TR, BR, BL order: blend the top pair then the bottom pair.
  const pair = points => gridMix(gridMix(points[0], points[1], tx), gridMix(points[3], points[2], tx), ty);
  return { white: pair(refs.white), black: pair(refs.black) };
}

// ── calibration strips ──────────────────────────────────────────────────────
function gridReadStrip(rgba, width, height, h, box, y) {
  const values = GRID_BARS.map(([x]) => {
    const point = gridProject(h, x, y);
    return gridPick(rgba, width, height, point.x, point.y, box);
  });
  const [white, black, red, green, blue] = values;
  const contrast = gridLuma(white) - gridLuma(black);
  const saturation = (rgb, channel) => rgb[channel] - Math.max(...rgb.filter((_, index) => index !== channel));
  let score = 0;
  if (contrast > 22) score += 2;
  if (saturation(red, 0) > 18) score++;
  if (saturation(green, 1) > 18) score++;
  if (saturation(blue, 2) > 18) score++;
  return { white, black, red, green, blue, contrast, score, y };
}
// Both strips are graded; the better one is the reference, so a glare spot over
// the top edge costs nothing.
function gridReadCal(rgba, width, height, h, box) {
  const strips = GRID_CAL_Y.map(y => gridReadStrip(rgba, width, height, h, box, y));
  strips.sort((a, b) => b.score - a.score || b.contrast - a.contrast);
  return strips[0];
}
// How many of the four orientation cells read what the symbol says they must.
// A rotation or a mirror scores 0..2. A cell that is blown to pure white could
// be glare over the marker rather than a real white, so it is counted as
// inconclusive instead of as a disagreement — glare must not be able to veto a
// lock it cannot actually see through.
function gridOrientation(rgba, width, height, h, cal, box) {
  let score = 0, seen = 0;
  GRID_CORNER_CELLS.forEach((slot, index) => {
    const col = slot % GRID_SIZE, row = Math.floor(slot / GRID_SIZE);
    const rgb = gridProbe(rgba, width, height, h, GRID_DATA + col + .5, GRID_DATA + row + .5, box);
    const symbol = gridClassify(rgb, cal.black, cal.white).symbol;
    const blown = Math.min(...rgb) >= 244;
    if (blown && symbol === 3) return;
    seen++;
    if (symbol === GRID_CORNER_SYMBOLS[index]) score++;
  });
  return { score, seen };
}

// ── cell reading ────────────────────────────────────────────────────────────
function gridClassify(rgb, black, white) {
  const norm = [0, 1, 2].map(channel =>
    Math.max(0, Math.min(1.35, (rgb[channel] - black[channel]) / Math.max(16, white[channel] - black[channel]))));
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
  const values = [];
  for (let slot = 0; slot < cells.length; slot++) if (!GRID_CORNER_CELLS.includes(slot)) values.push(cells[slot] & 3);
  const bytes = new Uint8Array(Math.floor(values.length / 4));
  for (let index = 0; index < bytes.length; index++)
    bytes[index] = values[index * 4] << 6 | values[index * 4 + 1] << 4 | values[index * 4 + 2] << 2 | values[index * 4 + 3];
  return bytes;
}
// Reads the 100 cells of one displayed frame. Each cell contributes a trust
// value (how far it is from the decision boundary, and whether a white cell is
// really as bright as this screen's white); bytes whose cells are least
// trusted are handed to the in-frame parity. The packet's CRC16 is the final
// gate, so a wrong repair can only cost this frame.
function gridReadFrame(rgba, width, height, h, cal, box) {
  const refs = gridLocalRefs(rgba, width, height, h, box);
  const symbols = new Uint8Array(GRID_SIZE * GRID_SIZE), margins = new Float32Array(GRID_SIZE * GRID_SIZE);
  const trust = new Float32Array(GRID_SIZE * GRID_SIZE);
  let washout = 0, blown = 0;
  for (let row = 0; row < GRID_SIZE; row++) for (let col = 0; col < GRID_SIZE; col++) {
    const mx = GRID_DATA + col + .5, my = GRID_DATA + row + .5;
    const rgb = gridProbe(rgba, width, height, h, mx, my, box);
    const local = gridRefsAt(refs, mx, my);
    // Local reference steadied by the strip: one mis-sampled finder ring cannot
    // swing a whole quadrant.
    const black = [0, 1, 2].map(channel => local.black[channel] * .6 + cal.black[channel] * .4);
    const white = [0, 1, 2].map(channel => local.white[channel] * .6 + cal.white[channel] * .4);
    const level = gridClassify(rgb, black, white);
    const slot = row * GRID_SIZE + col;
    symbols[slot] = level.symbol;
    margins[slot] = level.margin;
    // A cell that says "white" but is dimmer than this screen's white is a
    // colour that glare has washed out; it must not be trusted.
    const tint = level.symbol === 3 ? Math.min(1, Math.min(...rgb) / Math.max(1, Math.min(...white))) : 1;
    trust[slot] = Math.min(Math.max(0, Math.min(1, level.margin * 2.2)), tint);
    if (Math.min(...black) > 120 || Math.min(...white) < 210) washout++;
    if (Math.min(...rgb) >= 246 && Math.min(...cal.white) < 252) blown++;
  }
  const bytes = gridDecodeBytes(symbols);
  const byteTrust = new Float32Array(GRID_BYTES).fill(1);
  let slot = 0;
  for (let index = 0; index < symbols.length; index++) {
    if (GRID_CORNER_CELLS.includes(index)) continue;
    const byte = Math.floor(slot / 4);
    if (byte < GRID_BYTES) byteTrust[byte] = Math.min(byteTrust[byte], trust[index]);
    slot++;
  }
  const mended = gridMend(bytes, byteTrust);
  const final = mended ? mended.bytes : bytes;
  const sorted = Array.from(margins).sort((a, b) => a - b);
  const quality = Math.max(0, Math.min(1, sorted[Math.floor(sorted.length * .2)] * 2.4));
  const packet = mended ? gridParse(final) : null;
  const orientation = gridOrientation(rgba, width, height, h, cal, box);
  // Corner cells only veto a frame when they can be seen and disagree; the
  // packet CRC16 is what certifies the bytes.
  const misoriented = orientation.seen >= 2 && orientation.score < orientation.seen;
  return {
    symbols, margins, bytes: final, quality, orientation: orientation.score, orientationSeen: orientation.seen,
    repaired: mended ? mended.repaired : 0,
    washout: washout / (GRID_SIZE * GRID_SIZE), blown,
    seq: final[0], packet, invalid: !packet || misoriented
  };
}

// ── coarse detection ────────────────────────────────────────────────────────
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
// The five finder runs are equally spaced in module units (0,1,2,5,6,7) but a
// tilted screen projects them non-linearly. Fitting the 1-D projective map
// x = (a·m + b) / (c·m + 1) through the six boundaries and evaluating it at
// module 3.5 recovers the true centre; a plain pixel midpoint is biased by up
// to a third of a module under strong keystone.
function gridProjectiveCentre(bounds) {
  const modules = [0, 1, 2, 5, 6, 7];
  let s11 = 0, s12 = 0, s13 = 0, s22 = 0, s23 = 0, s33 = 0, t1 = 0, t2 = 0, t3 = 0;
  for (let index = 0; index < 6; index++) {
    const m = modules[index], p = bounds[index], z = -m * p;
    s11 += m * m; s12 += m; s13 += m * z;
    s22 += 1; s23 += z; s33 += z * z;
    t1 += m * p; t2 += p; t3 += z * p;
  }
  const solved = gridSolve([[s11, s12, s13], [s12, s22, s23], [s13, s23, s33]], [t1, t2, t3]);
  if (!solved) return (bounds[0] + bounds[5]) / 2;
  const [a, b, c] = solved;
  const value = (a * 3.5 + b) / (c * 3.5 + 1);
  return Number.isFinite(value) ? value : (bounds[0] + bounds[5]) / 2;
}
// Re-reads one scan line through a cluster and returns the finder centre along
// that axis, perspective corrected.
function gridAxisCentre(gray, width, height, threshold, cluster, horizontal) {
  const half = Math.max(4, Math.round(cluster.m * 4.2));
  const length = half * 2 + 1;
  const values = new Uint8Array(length), base = horizontal
    ? Math.round(cluster.x) - half : Math.round(cluster.y) - half;
  for (let index = 0; index < length; index++) {
    const along = base + index;
    const x = horizontal ? along : Math.round(cluster.x);
    const y = horizontal ? Math.round(cluster.y) : along;
    values[index] = x < 0 || y < 0 || x >= width || y >= height ? 0 : (gray[y * width + x] <= threshold ? 1 : 0);
  }
  const runs = gridRuns(values);
  let best = null;
  for (let index = 1; index + 5 <= runs.length; index++) {
    const found = gridFinderRun(runs, index, cluster.m * .5);
    if (!found) continue;
    const centre = base + found.center;
    const distance = Math.abs(centre - (horizontal ? cluster.x : cluster.y));
    if (!best || distance < best.distance) {
      const bounds = [];
      let at = runs[index].start;
      bounds.push(base + at);
      for (let step = 0; step < 5; step++) { at += runs[index + step].len; bounds.push(base + at); }
      best = { distance, value: gridProjectiveCentre(bounds) };
    }
  }
  return best && best.distance <= cluster.m * 1.6 ? best.value : null;
}
// One refined centre per cluster: a scan line through the middle in each axis,
// with the perspective correction above. Sub-pixel, and free of the averaging
// bias that many off-centre chords used to introduce.
function gridRefineCluster(gray, width, height, threshold, cluster) {
  const x = gridAxisCentre(gray, width, height, threshold, cluster, true);
  const y = gridAxisCentre(gray, width, height, threshold, cluster, false);
  if (x === null || y === null) return cluster;
  return { ...cluster, x, y };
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
// with a light run beside it. The 1:3:1 core is what makes the pattern rare in
// ordinary scenes, so the scan almost never reports anything else.
function gridFinderRun(runs, index, minModule) {
  if (index < 1 || index + 5 > runs.length) return null;
  const r0 = runs[index], r1 = runs[index + 1], r2 = runs[index + 2], r3 = runs[index + 3], r4 = runs[index + 4];
  if (!r0.dark || r1.dark || !r2.dark || r3.dark || !r4.dark) return null;
  const total = r0.len + r1.len + r2.len + r3.len + r4.len, module = total / 7;
  if (module < minModule) return null;
  if (Math.abs(r2.len - 3 * module) > module * 1.6) return null;
  if (Math.abs(r0.len - module) > module * .85) return null;
  if (Math.abs(r4.len - module) > module * .85) return null;
  if (Math.abs(r1.len - module) > module * .85) return null;
  if (Math.abs(r3.len - module) > module * .85) return null;
  const before = runs[index - 1], after = runs[index + 5];
  if (before && before.dark) return null;
  if (after && after.dark) return null;
  return { center: r0.start + total / 2, module };
}
function gridScanLines(gray, width, height, threshold, horizontal, minModule, points, step = 1) {
  const length = horizontal ? width : height, lines = horizontal ? height : width;
  const values = new Uint8Array(length);
  for (let line = 0; line < lines; line += step) {
    for (let at = 0; at < length; at++) values[at] = (horizontal ? gray[line * width + at] : gray[at * width + line]) <= threshold ? 1 : 0;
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
      if (Math.abs(point.x - cluster.x) <= module * 1.5 && Math.abs(point.y - cluster.y) <= module * 1.5 &&
        Math.abs(point.m - cluster.m) <= module * .6) { hit = cluster; break; }
    }
    if (hit) {
      const count = hit.n + 1;
      hit.x = (hit.x * hit.n + point.x) / count;
      hit.y = (hit.y * hit.n + point.y) / count;
      hit.m = (hit.m * hit.n + point.m) / count;
      hit.n = count;
      if (point.axis === 0) hit.rows++; else hit.cols++;
    } else clusters.push({ x: point.x, y: point.y, m: point.m, n: 1, rows: point.axis === 0 ? 1 : 0, cols: point.axis === 1 ? 1 : 0 });
  }
  return clusters;
}
// The perpendicular line through a cluster must show the same 1:1:3:1:1.
function gridCrossCheck(gray, width, height, threshold, cluster, horizontal) {
  const half = Math.max(4, Math.round(cluster.m * 5));
  const values = new Uint8Array(half * 2 + 1);
  for (let index = 0; index < values.length; index++) {
    const offset = index - half;
    const x = Math.round(horizontal ? cluster.x + offset : cluster.x);
    const y = Math.round(horizontal ? cluster.y : cluster.y + offset);
    if (x < 0 || y < 0 || x >= width || y >= height) { values[index] = 0; continue; }
    values[index] = gray[y * width + x] <= threshold ? 1 : 0;
  }
  const runs = gridRuns(values);
  for (let index = 0; index < runs.length; index++) {
    const found = gridFinderRun(runs, index, cluster.m * .5);
    if (found && Math.abs(found.center - half) <= cluster.m * 1.6 &&
      Math.abs(found.module - cluster.m) <= cluster.m * .5) return true;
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
    if (cluster.n < 2 || !cluster.rows || !cluster.cols) continue;
    if (!gridCrossCheck(gray, width, height, threshold, cluster, true)) continue;
    if (!gridCrossCheck(gray, width, height, threshold, cluster, false)) continue;
    finders.push(cluster);
  }
  finders.sort((a, b) => b.n - a.n);
  // Only the strongest dozen can matter, and each refinement costs two short
  // scan lines, so the per-frame budget stays flat.
  for (let index = 0; index < Math.min(12, finders.length); index++)
    finders[index] = gridRefineCluster(gray, width, height, threshold, finders[index]);
  finders.sort((a, b) => b.n - a.n);
  return { finders, gray, threshold };
}
// Four finders in convex position, ordered into a cycle: corner order is then
// known up to rotation and direction, which the calibration strip settles.
function gridOrderQuad(points) {
  const cx = points.reduce((sum, point) => sum + point.x, 0) / 4;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / 4;
  const ordered = points.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let sign = 0;
  for (let index = 0; index < 4; index++) {
    const a = ordered[index], b = ordered[(index + 1) % 4], c = ordered[(index + 2) % 4];
    const next = Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
    if (!next) return null;
    if (sign && next !== sign) return null;
    sign = next;
  }
  return ordered;
}
// Candidate quads, best first. Geometry only — the calibration strip decides
// whether a quad is really a symbol (gridLockOf).
function gridQuadCandidates(finders) {
  const top = finders.slice(0, 9), out = [];
  for (let a = 0; a < top.length; a++) for (let b = a + 1; b < top.length; b++)
    for (let c = b + 1; c < top.length; c++) for (let d = c + 1; d < top.length; d++) {
      const ordered = gridOrderQuad([top[a], top[b], top[c], top[d]]);
      if (!ordered) continue;
      const sides = [0, 1, 2, 3].map(index => Math.hypot(ordered[index].x - ordered[(index + 1) % 4].x, ordered[index].y - ordered[(index + 1) % 4].y));
      const longest = Math.max(...sides), shortest = Math.min(...sides);
      if (shortest < 16 || longest / shortest > 3.2) continue;
      const modules = ordered.map(point => point.m);
      if (Math.max(...modules) / Math.max(.5, Math.min(...modules)) > 2.4) continue;
      // Opposite sides stay in the same ballpark: real perspective skews a
      // rectangle by tens of percent, a random foursome by far more.
      // A rectangle seen at 40% keystone still has opposite sides in a 2.3:1
      // ratio, so the gate has to sit above that; the calibration strip is what
      // actually rejects a wrong foursome.
      if (Math.max(sides[0], sides[2]) / Math.min(sides[0], sides[2]) > 2.8) continue;
      if (Math.max(sides[1], sides[3]) / Math.min(sides[1], sides[3]) > 2.8) continue;
      const hits = ordered.reduce((sum, point) => sum + point.n, 0);
      out.push({ corners: ordered, hits, score: hits * 2 + Math.min(longest, 400) * .02 });
    }
  out.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const candidate of out) {
    const duplicate = kept.some(other => candidate.corners.every(point =>
      other.corners.some(match => Math.abs(match.x - point.x) < 2 && Math.abs(match.y - point.y) < 2)));
    if (!duplicate) kept.push(candidate);
    if (kept.length >= 3) break;
  }
  return kept;
}
// The four cycle corners can be labelled (TL, TR, BR, BL) eight ways. Only one
// puts a white/black/RGB strip along the top edge, so the strip is the
// orientation oracle — and a decoy with finders but no strip never locks.
function gridLockOf(rgba, width, height, candidate, box) {
  const points = candidate.corners, options = [];
  for (let step = 0; step < 4; step++) for (const direction of [1, -1]) {
    const cycle = [0, 1, 2, 3].map(index => points[(((step + direction * index) % 4) + 4) % 4]);
    const h = gridCentresHomography(cycle.map(point => ({ x: point.x, y: point.y })));
    if (!h) continue;
    const cal = gridReadCal(rgba, width, height, h, box);
    // The corner cells settle the labelling: the right orientation gets +6, a
    // rotated or mirrored one is pushed out of the running.
    // The corner cells are a tie-breaker here: at coarse resolution one cell is
    // a few pixels and may misread, so they reorder the eight labellings
    // without ever being able to block a lock on their own.
    const orientation = gridOrientation(rgba, width, height, h, cal, box);
    const confident = orientation.seen >= 3 && orientation.score === orientation.seen;
    options.push({ h, cal, cycle, orientation: orientation.score, contrast: cal.contrast,
      score: cal.score * 2 + (confident ? 14 : orientation.score) });
  }
  options.sort((a, b) => b.score - a.score || b.contrast - a.contrast);
  const best = options[0];
  if (!best || best.cal.score < 4) return null;
  return best;
}
function gridDetect(rgba, width, height, box = 1) {
  const found = gridFinders(rgba, width, height);
  const candidates = gridQuadCandidates(found.finders);
  let best = null;
  for (const candidate of candidates) {
    const lock = gridLockOf(rgba, width, height, candidate, box);
    if (!lock) continue;
    // Corner cells that agree three or four times are a much stronger statement
    // than a strip that happens to score: a stray pattern in the data area can
    // imitate the strip, but not the fixed corners.
    const score = lock.cal.score * 2 + (lock.orientation >= 3 ? 14 : lock.orientation);
    if (!best || score > best.score) best = { ...lock, score, hits: candidate.hits };
  }
  if (best) return { ...best, candidates: candidates.length, detected: found.finders.length, found: found.finders };
  return { finders: [], candidates: candidates.length, detected: found.finders.length, found: found.finders };
}
// Once locked, a finder has to sit where the transform predicts: the coarse
// scan still runs, but only the four expected neighbourhoods are accepted.
function gridFindNear(rgba, width, height, probe, tolerance, box, minModule = 1.1, step = 1) {
  const found = gridFinders(rgba, width, height, minModule, step);
  if (found.finders.length < 4) return null;
  const predicted = GRID_LOCAL.map(([x, y]) => gridProject(probe, x, y));
  const used = [], matched = [];
  for (let index = 0; index < 4; index++) {
    let best = null, bestDistance = Infinity, bestAt = -1;
    for (let at = 0; at < found.finders.length; at++) {
      if (used[at]) continue;
      const finder = found.finders[at];
      const distance = Math.hypot(finder.x - predicted[index].x, finder.y - predicted[index].y);
      if (distance < bestDistance) { bestDistance = distance; best = finder; bestAt = at; }
    }
    if (!best || bestDistance > tolerance) return null;
    used[bestAt] = 1;
    matched.push({ x: best.x, y: best.y });
  }
  const h = gridCentresHomography(matched);
  if (!h) return null;
  const cal = gridReadCal(rgba, width, height, h, box);
  if (cal.score < 4) return null;
  return { h, cal, cycle: matched };
}

// ── per-message assembly ────────────────────────────────────────────────────
// Any k of the n frames rebuild the message. `received` is what the progress
// ring shows; `recovered` counts the frames that had to come back from parity
// instead of a frame of their own.
class GridAssembler {
  constructor(limit = 16) {
    this.limit = limit;
    this.reset();
  }
  reset() {
    this.packets = new Array(this.limit).fill(null);
    this.plan = null; this.tag = null;
    this.received = 0; this.invalid = 0; this.frames = 0; this.last = 0; this.glareFrames = 0;
  }
  get ready() { return !!this.plan && this.received >= this.plan.k; }
  push(frame, now = 0) {
    if (!frame || frame.invalid || !frame.packet) {
      this.invalid++;
      if (frame && frame.blown > 8) this.glareFrames++;
      const plan = this.plan;
      return { invalid: true, received: this.received, need: plan ? plan.k : null, total: plan ? plan.n : null };
    }
    const packet = frame.packet;
    if (this.tag && (this.tag.join(',') !== packet.tag.join(',') || this.plan.length !== packet.plan.length)) this.reset();
    if (!this.tag) { this.tag = packet.tag; this.plan = packet.plan; }
    this.frames++;
    this.last = now;
    if (this.packets[packet.seq]) return { received: this.received, need: this.plan.k, total: this.plan.n, repeat: true };
    this.packets[packet.seq] = packet;
    this.received++;
    if (this.received < this.plan.k) return { received: this.received, need: this.plan.k, total: this.plan.n };
    const known = this.packets.filter(Boolean).sort((a, b) => a.seq - b.seq);
    const data = gridRecover(known, this.plan);
    let text = null;
    if (data) {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { text = null; }
    }
    if (text === null) {
      // Parity rebuilt something that is not the message. Drop the earliest
      // frame and keep the rest, so the next pass finishes without starting over.
      const first = this.packets.findIndex(Boolean);
      if (first >= 0) { this.packets[first] = null; this.received--; }
      return { invalid: true, received: this.received, need: this.plan.k, total: this.plan.n };
    }
    const receipt = this.tag.slice(), plan = this.plan;
    const recovered = plan.k - known.filter(packet => packet.seq < plan.k).length;
    this.reset();
    return { message: text, receipt, bytes: data.length, total: data.length, recovered, plan };
  }
}

class GridTracker {
  constructor() {
    this.h = null;        // pixel-space homography of the last measured lock
    this.cal = null;
    this.seen = 0;        // last time a lock was actually measured
    this.assembler = new GridAssembler();
    this.stats = { scans: 0, locks: 0, reads: 0, invalid: 0, lost: 0, glare: 0 };
    this.debug = { finders: 0, candidates: 0, module: 0, source: 'none' };
    this.quality = 0;
  }
  reset() { this.h = null; this.assembler.reset(); }
  // rgba/width/height: coarse frame (long side ~180px). finePull(rect) returns
  // {pixels,width,height,rect} cropped from the same camera frame at up to 3×
  // the coarse resolution, or null.
  step(rgba, width, height, now, finePull = null) {
    this.stats.scans++;
    let lock = null, source = 'none';
    if (this.h) {
      const module = gridModuleOf(this.h);
      const tolerance = Math.max(module * 1.5, Math.min(width, height) * .02);
      lock = gridFindNear(rgba, width, height, this.h, tolerance, module >= 4.5 ? 2 : 1, Math.max(1.1, module * .45), module >= 7 ? 2 : 1);
      if (lock) source = 'track';
    }
    if (!lock) {
      const found = gridDetect(rgba, width, height);
      this.debug.finders = found.detected || 0;
      this.debug.candidates = found.candidates || 0;
      if (found.h) { lock = found; source = 'search'; }
    }
    const stale = !lock && this.h && now - this.seen < 600;
    if (!lock && !stale) {
      if (this.h) { this.stats.lost++; this.h = null; }
      this.debug.module = 0; this.debug.source = 'none';
      const plan = this.assembler.plan;
      return {
        status: 'searching', quad: null, centres: null, quality: 0, stats: this.stats,
        received: this.assembler.received, need: plan ? plan.k : null, total: plan ? plan.n : null
      };
    }
    const module = lock ? gridModuleOf(lock.h) : gridModuleOf(this.h);
    // Below ~2 px per module the finder centres are too coarse to trust: keep
    // hunting rather than showing a lock that cannot read a cell.
    if (module < 2.0) {
      const plan = this.assembler.plan;
      return {
        status: 'toosmall', quad: null, centres: null, module, quality: 0, stats: this.stats,
        received: this.assembler.received, need: plan ? plan.k : null, total: plan ? plan.n : null
      };
    }
    if (lock) {
      this.h = lock.h; this.cal = lock.cal; this.seen = now; this.stats.locks++;
    }
    this.debug.source = source;
    let readH = this.h, readCal = this.cal, readPixels = rgba, readWidth = width, readHeight = height;
    let readBox = module >= 4.5 ? 2 : 1, source2 = source;
    if (finePull && lock) {
      const cropRect = gridRectOf(gridNormalise(this.h, width, height));
      const crop = finePull(cropRect);
      if (crop && crop.width > 16 && crop.height > 16) {
        const used = crop.rect || cropRect;
        const predict = gridInto(this.h, used, crop.width, crop.height, width, height);
        const fineModule = gridModuleOf(predict);
        const near = gridFindNear(crop.pixels, crop.width, crop.height, predict,
          Math.max(fineModule * 1.1, 4), fineModule >= 5 ? 2 : 1, Math.max(1.1, fineModule * .45));
        if (near) {
          readH = near.h; readCal = near.cal; readPixels = crop.pixels; readWidth = crop.width; readHeight = crop.height;
          readBox = fineModule >= 5 ? 2 : 1;
          source2 = source + '+fine';
          this.h = gridOutOf(near.h, used, crop.width, crop.height, width, height);
          this.cal = near.cal;
          this.seen = now;
        }
      }
    }
    const frame = gridReadFrame(readPixels, readWidth, readHeight, readH, readCal, readBox);
    this.stats.reads++;
    this.quality = frame.quality;
    this.debug.module = Math.round(gridModuleOf(readH));
    const scene = gridCornerList(this.h).map(point => ({ x: point.x / width, y: point.y / height }));
    const centres = GRID_LOCAL.map(([x, y]) => {
      const point = gridProject(this.h, x, y);
      return { x: point.x / width, y: point.y / height };
    });
    const settled = this.assembler.push(frame, now);
    const state = this.assembler.plan;
    const base = {
      quad: scene, centres, module: gridModuleOf(readH), quality: frame.quality,
      rect: gridRectOf(gridNormalise(this.h, width, height)), glare: frame.blown,
      washout: frame.washout, source: source2, stats: this.stats, frame,
      received: settled.received, need: settled.need, total: settled.total,
      recovered: settled.recovered || 0
    };
    if (settled.message !== undefined) return { ...base, status: 'message', message: settled.message, receipt: settled.receipt, bytes: settled.bytes };
    if (frame.invalid) {
      this.stats.invalid++;
      if (frame.blown > 8) this.stats.glare++;
      return { ...base, status: 'locked', invalid: true };
    }
    return { ...base, status: 'reading' };
  }
}

// ── drawing ─────────────────────────────────────────────────────────────────
// One module table, so the phone-side drawing, the browser check and the
// Python simulator cannot drift apart. i = column (x), j = row (y).
const GRID_BAR_TABLE = new Array(GRID_MODULES).fill(-1);
for (const [x, role, width] of GRID_BARS) for (let step = 0; step < width; step++) GRID_BAR_TABLE[Math.floor(x) + step] = role;
function gridModuleColor(i, j, cells) {
  const inColumn = i < 7 || i >= 17, inRow = j < 7 || j >= 17;
  if (inColumn && inRow) {
    const di = i >= 17 ? i - 17 : i, dj = j >= 17 ? j - 17 : j;
    const ring = Math.max(Math.abs(di - 3), Math.abs(dj - 3));
    return ring === 3 || ring <= 1 ? [0, 0, 0] : [255, 255, 255];
  }
  if (inRow && GRID_BAR_TABLE[i] >= 0) return GRID_BAR_COLORS[GRID_BAR_TABLE[i]];
  if (i >= GRID_DATA && i < GRID_DATA + GRID_SIZE && j >= GRID_DATA && j < GRID_DATA + GRID_SIZE && cells)
    return GRID_LEVELS[(cells[(j - GRID_DATA) * GRID_SIZE + (i - GRID_DATA)] | 0) & 3];
  return [255, 255, 255];
}
// Rasterises a symbol through an arbitrary homography. The simulators and the
// tests use it: perspective, rotation and glare are applied on top.
function gridRenderSprite(rgba, width, height, h, cells) {
  const inverse = gridInvert(h);
  if (!inverse) return;
  const corners = gridCornerList(h, GRID_QUIET);
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map(point => point.x))));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(...corners.map(point => point.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map(point => point.y))));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(...corners.map(point => point.y))));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + .5, py = y + .5, scale = inverse[6] * px + inverse[7] * py + inverse[8];
    const mx = (inverse[0] * px + inverse[1] * py + inverse[2]) / scale;
    const my = (inverse[3] * px + inverse[4] * py + inverse[5]) / scale;
    if (mx < -GRID_QUIET || my < -GRID_QUIET || mx >= GRID_MODULES + GRID_QUIET || my >= GRID_MODULES + GRID_QUIET) continue;
    const color = mx < 0 || my < 0 || mx >= GRID_MODULES || my >= GRID_MODULES
      ? [255, 255, 255] : gridModuleColor(Math.floor(mx), Math.floor(my), cells);
    const pixel = (y * width + x) * 4;
    rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2]; rgba[pixel + 3] = 255;
  }
}
function gridDrawSymbol(canvas, cells, dpr = 1) {
  const css = Math.max(1, Math.round(Math.min(canvas.clientWidth || 320, canvas.clientHeight || 320)));
  const size = Math.max(160, Math.round(css * Math.min(2, dpr || 1)));
  if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return size;
  ctx.fillStyle = '#050506';
  ctx.fillRect(0, 0, size, size);
  if (!cells) return size;
  const module = Math.max(1, Math.floor(size / (GRID_MODULES + GRID_QUIET * 2)));
  const left = Math.round((size - module * GRID_MODULES) / 2), top = left;
  const quiet = Math.round(module * GRID_QUIET);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(left - quiet, top - quiet, module * GRID_MODULES + quiet * 2, module * GRID_MODULES + quiet * 2);
  const finder = (x, y) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(left + x * module, top + y * module, GRID_FINDER * module, GRID_FINDER * module);
    ctx.fillStyle = '#fff';
    ctx.fillRect(left + (x + 1) * module, top + (y + 1) * module, (GRID_FINDER - 2) * module, (GRID_FINDER - 2) * module);
    ctx.fillStyle = '#000';
    ctx.fillRect(left + (x + 2) * module, top + (y + 2) * module, 3 * module, 3 * module);
  };
  finder(0, 0); finder(17, 0); finder(0, 17); finder(17, 17);
  for (const row of [0, 17]) for (const [x, role, width] of GRID_BARS) {
    const color = GRID_BAR_COLORS[role];
    ctx.fillStyle = 'rgb(' + color.join(',') + ')';
    ctx.fillRect(left + Math.floor(x) * module, top + row * module, width * module, GRID_FINDER * module);
  }
  // Data cells: a hairline gap keeps the 10×10 tile grid readable even when a
  // whole row happens to share one colour; white cells stay background.
  const pad = Math.max(1, module * .06);
  for (let row = 0; row < GRID_SIZE; row++) for (let col = 0; col < GRID_SIZE; col++) {
    const symbol = (cells[row * GRID_SIZE + col] | 0) & 3;
    if (symbol === 3) continue;
    ctx.fillStyle = 'rgb(' + GRID_LEVELS[symbol].join(',') + ')';
    ctx.fillRect(left + (GRID_DATA + col) * module + pad, top + (GRID_DATA + row) * module + pad,
      Math.max(1, module - pad * 2), Math.max(1, module - pad * 2));
  }
  return size;
}
function gridDuration(length) {
  return gridPlan(length).n * GRID_DWELL + 320;
}
if (typeof window !== 'undefined') {
  window.gridSymbolVersion = 'v3';
}
