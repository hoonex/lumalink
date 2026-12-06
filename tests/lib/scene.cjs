// Shared lab for the Spatial Grid v3 tests: the engine loaded out of dist/,
// plus a physical-ish camera simulator (perspective, exposure, glare, blur,
// noise, motion) so every decode assertion runs the real code path on pixels.
const fs = require('node:fs'), path = require('node:path');

function gridAPI(names) {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'dist', 'grid.js'), 'utf8');
  return new Function(source + `\nreturn {${names.join(',')}};`)();
}

// Deterministic pseudo-random so a failure is reproducible.
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// A room: wall, floor, two posters, and a person whose bright shirt keeps
// changing colour and whose body keeps swaying.
function makeRoom(W, H) {
  return function room(now) {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const pixel = (y * W + x) * 4;
      const floor = y > H * .72;
      const base = floor ? [62, 52, 44] : [44, 48, 56];
      const glow = 28 * Math.max(0, 1 - Math.hypot(x - W * .25, y - H * .35) / (W * .7));
      rgba[pixel] = base[0] + glow; rgba[pixel + 1] = base[1] + glow; rgba[pixel + 2] = base[2] + glow; rgba[pixel + 3] = 255;
    }
    const box = (x0, y0, w, h, color) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const pixel = (y * W + x) * 4;
        rgba[pixel] = color[0]; rgba[pixel + 1] = color[1]; rgba[pixel + 2] = color[2];
      }
    };
    box(18, 26, 96, 128, [148, 66, 52]);
    box(W - 148, 44, 70, 96, [36, 108, 120]);
    const px = W * .3 + Math.sin(now / 900) * 54, py = H * .48 + Math.cos(now / 1300) * 22;
    const shirt = [Math.round(125 + 85 * Math.sin(now / 500)), Math.round(115 + 85 * Math.cos(now / 700)), 122];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = (x - px) / 58, dy = (y - py) / 92;
      if (dx * dx + dy * dy < 1) {
        const pixel = (y * W + x) * 4;
        const shade = 1 - Math.min(1, Math.hypot(dx, dy) * .42);
        rgba[pixel] = shirt[0] * shade; rgba[pixel + 1] = shirt[1] * shade; rgba[pixel + 2] = shirt[2] * shade;
      }
      if (((x - px) / 24) ** 2 + ((y - py + 106) / 26) ** 2 < 1) {
        const pixel = (y * W + x) * 4;
        rgba[pixel] = 198; rgba[pixel + 1] = 160; rgba[pixel + 2] = 136;
      }
    }
    return rgba;
  };
}

// Rotated, keystoned square: the phone held at an angle and seen from the
// side. `tilt` is the in-plane rotation in radians, `perspective` the ratio
// between the far and near edge (1 = head-on).
function quadOf(cx, cy, size, tilt = 0, perspective = 0, squash = 1) {
  const half = size / 2, near = half * (1 + perspective), far = half * (1 - perspective);
  const points = [[-far, -near], [far, -near], [half, near], [-half, near]]
    .map(([x, y]) => [x, y * squash]);
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  return points.map(([x, y]) => ({ x: cx + x * cos - y * sin, y: cy + x * sin + y * cos }));
}

// Exposure and white balance drift, then a softly out-of-focus lens.
function expose(frame, gain = [1, 1, 1], lift = 0) {
  const out = new Uint8ClampedArray(frame.length);
  for (let index = 0; index < frame.length; index += 4) {
    out[index] = Math.min(255, frame[index] * gain[0] + lift);
    out[index + 1] = Math.min(255, frame[index + 1] * gain[1] + lift);
    out[index + 2] = Math.min(255, frame[index + 2] * gain[2] + lift);
    out[index + 3] = 255;
  }
  return out;
}
function soften(frame, W, H, radius = 1) {
  if (radius <= 0) return frame;
  const out = new Uint8ClampedArray(frame.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const total = [0, 0, 0];
    let count = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const sx = Math.max(0, Math.min(W - 1, x + dx)), sy = Math.max(0, Math.min(H - 1, y + dy));
      const index = (sy * W + sx) * 4;
      total[0] += frame[index]; total[1] += frame[index + 1]; total[2] += frame[index + 2]; count++;
    }
    const index = (y * W + x) * 4;
    out[index] = total[0] / count; out[index + 1] = total[1] / count; out[index + 2] = total[2] / count; out[index + 3] = 255;
  }
  return out;
}
// A specular reflection: a soft disc pulled towards white. This is what a
// ceiling light does on a glossy phone screen.
function glare(frame, W, H, spot) {
  if (!spot) return frame;
  const out = new Uint8ClampedArray(frame);
  const { x, y, radius, strength = .95 } = spot;
  for (let py = Math.max(0, Math.floor(y - radius)); py < Math.min(H, Math.ceil(y + radius)); py++)
    for (let px = Math.max(0, Math.floor(x - radius)); px < Math.min(W, Math.ceil(x + radius)); px++) {
      const distance = Math.hypot(px - x, py - y) / radius;
      if (distance > 1) continue;
      const weight = Math.pow(1 - distance, 1.6) * strength;
      const index = (py * W + px) * 4;
      for (let channel = 0; channel < 3; channel++) out[index + channel] = out[index + channel] + (255 - out[index + channel]) * weight;
      out[index + 3] = 255;
    }
  return out;
}
function noise(frame, random, amount = 3) {
  for (let index = 0; index < frame.length; index += 4) {
    const value = (random() - .5) * amount;
    frame[index] = Math.max(0, Math.min(255, frame[index] + value));
    frame[index + 1] = Math.max(0, Math.min(255, frame[index + 1] + value));
    frame[index + 2] = Math.max(0, Math.min(255, frame[index + 2] + value));
  }
  return frame;
}
// Area-averaged downscale, the way the page builds its coarse frame.
function downscale(frame, W, H, factor) {
  const width = Math.floor(W / factor), height = Math.floor(H / factor);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < factor; dy++) for (let dx = 0; dx < factor; dx++) {
      const index = ((y * factor + dy) * W + (x * factor + dx)) * 4;
      r += frame[index]; g += frame[index + 1]; b += frame[index + 2];
    }
    const total = factor * factor, index = (y * width + x) * 4;
    out[index] = r / total; out[index + 1] = g / total; out[index + 2] = b / total; out[index + 3] = 255;
  }
  return { pixels: out, width, height };
}
// The crop the page's canvas pull produces: a rect of the frame, scaled up to
// at most `cap` pixels on the long side.
function cropper(frame, W, H, cap = 300) {
  return rect => {
    const x0 = Math.max(0, Math.floor(rect.x * W)), y0 = Math.max(0, Math.floor(rect.y * H));
    const x1 = Math.min(W, Math.ceil((rect.x + rect.w) * W)), y1 = Math.min(H, Math.ceil((rect.y + rect.h) * H));
    const width = Math.max(8, x1 - x0), height = Math.max(8, y1 - y0);
    const scale = Math.min(3, Math.max(1, cap / Math.max(width, height)));
    const outW = Math.max(8, Math.round(width * scale)), outH = Math.max(8, Math.round(height * scale));
    const out = new Uint8ClampedArray(outW * outH * 4);
    for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
      const sx = Math.min(W - 1, x0 + Math.floor(x * width / outW));
      const sy = Math.min(H - 1, y0 + Math.floor(y * height / outH));
      const from = (sy * W + sx) * 4, to = (y * outW + x) * 4;
      out[to] = frame[from]; out[to + 1] = frame[from + 1]; out[to + 2] = frame[from + 2]; out[to + 3] = 255;
    }
    return { pixels: out, width: outW, height: outH, rect: { x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H } };
  };
}

module.exports = { gridAPI, seeded, makeRoom, quadOf, expose, soften, glare, noise, downscale, cropper };
