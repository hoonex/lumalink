// ── Optical reticle ─────────────────────────────────────────────────────────
// The scan guide is a canvas layer over the camera view, not a pile of DOM
// elements: four corner brackets that spring onto the detected symbol, a
// perimeter that fills as frames arrive, a sweep while it is still searching,
// and a flash the moment the four finders lock. It runs its own 60fps loop and
// only touches pixels, so nothing here can reflow the page.
class Reticle {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.target = null;      // 4 points in CSS px, or null when inactive
    this.current = null;
    this.centres = null;
    this.locked = false;
    this.lockedAt = -1;
    this.quality = 0;
    this.progress = 0;
    this.scanning = false;
    this.running = false;
    this.raf = 0;
    this.lastPaint = 0;
    this.last = 0;
    this.video = null;
    this.quadIdle = null;    // resting brackets, from the guide frame
    this.size = { w: 0, h: 0 };
  }
  // Called by the page on every analysis pass. `quad` and `centres` are
  // normalised to the camera frame; `video` gives the frame's real size.
  update(state = {}) {
    if (!this.ctx) return;
    this.video = state.video || this.video;
    this.scanning = !!state.scanning;
    this.progress = Math.max(0, Math.min(1, state.progress || 0));
    this.quality = Math.max(0, Math.min(1, state.quality || 0));
    const locked = !!state.quad;
    if (locked && !this.locked) this.lockedAt = performance.now();
    if (!locked) this.lockedAt = -1;
    this.locked = locked;
    this.centres = state.centres || null;
    this.target = locked ? this.mapQuad(state.quad) : this.idleQuad();
  }
  // Normalised camera coordinates → canvas pixels, matching object-fit:contain.
  mapQuad(quad) {
    const box = this.videoBox();
    if (!box) return null;
    return quad.map(point => ({ x: box.x + point.x * box.w, y: box.y + point.y * box.h }));
  }
  videoBox() {
    const canvas = this.canvas, video = this.video;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return null;
    const vw = video?.videoWidth || 0, vh = video?.videoHeight || 0;
    if (!vw || !vh) return { x: 0, y: 0, w: width, h: height };
    const scale = Math.min(width / vw, height / vh);
    const w = vw * scale, h = vh * scale;
    return { x: (width - w) / 2, y: (height - h) / 2, w, h };
  }
  // The resting shape follows the dashed guide frame, so the brackets that fly
  // onto the symbol start from exactly where the user aimed.
  idleQuad() {
    const canvas = this.canvas;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return null;
    const frame = canvas.parentElement?.querySelector('.scan-frame');
    let box = null;
    if (frame) {
      const outer = canvas.getBoundingClientRect(), inner = frame.getBoundingClientRect();
      box = { x: inner.left - outer.left, y: inner.top - outer.top, w: inner.width, h: inner.height };
    }
    if (!box || box.w < 8 || box.h < 8) {
      const side = Math.min(width, height) * .66;
      box = { x: (width - side) / 2, y: (height - side) / 2, w: side, h: side };
    }
    return [
      { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
      { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h }
    ];
  }
  flashing(now) { return this.lockedAt > 0 && now - this.lockedAt < 460; }
  start() {
    if (this.running || !this.ctx) return;
    this.running = true;
    this.last = performance.now();
    const step = now => {
      if (!this.running) return;
      this.draw(now);
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.ctx) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
  draw(now) {
    const canvas = this.canvas, ctx = this.ctx;
    if (!ctx) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    }
    const target = this.target || this.idleQuad();
    if (!target) return;
    // Nothing moved and nothing is animating: the canvas already shows the
    // right picture, so do not spend a frame repainting it.
    const signature = this.locked + '|' + (this.scanning ? 1 : 0) + '|' + Math.round(this.progress * 40) + '|' +
      target.map(point => Math.round(point.x) + ',' + Math.round(point.y)).join(';');
    const settled = this.current && target.every((point, index) =>
      Math.hypot(point.x - this.current[index].x, point.y - this.current[index].y) < .3);
    if (settled && signature === this.signature && !this.flashing(now)) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // Critically damped follow: fast enough to look attached to the symbol,
    // smooth enough that a jittering detection does not shake the guide.
    const dt = Math.min(64, now - this.last) / 1000;
    this.last = now;
    const ease = 1 - Math.exp(-dt * 16);
    if (!this.current) this.current = target.map(point => ({ ...point }));
    else for (let index = 0; index < 4; index++) {
      this.current[index].x += (target[index].x - this.current[index].x) * ease;
      this.current[index].y += (target[index].y - this.current[index].y) * ease;
    }
    const corners = this.current;
    const accent = this.locked ? (this.quality > .55 ? '#5ef08a' : this.quality > .28 ? '#ffcf6b' : '#ff8f6b') : '#ffffff';
    const flash = this.lockedAt > 0 ? Math.max(0, Math.min(1, 1 - (now - this.lockedAt) / 420)) : 0;
    this.signature = signature;
    // While only the search sweep moves, 30fps is indistinguishable from 60 and
    // halves the pixels this canvas pushes.
    if (settled && !this.locked && !this.flashing(now) && now - this.lastPaint < 30) return;
    this.lastPaint = now;
    const grow = flash * .12;

    // perimeter: base line, then the received-frames arc on top of it
    const perimeter = [0, 1, 2, 3].reduce((sum, index) => sum + Math.hypot(
      corners[(index + 1) % 4].x - corners[index].x, corners[(index + 1) % 4].y - corners[index].y), 0);
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let index = 1; index < 4; index++) ctx.lineTo(corners[index].x, corners[index].y);
      ctx.closePath();
    };
    path();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = this.locked ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.14)';
    ctx.stroke();
    if (this.locked && this.progress > 0) {
      ctx.save();
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = accent;
      ctx.globalAlpha = .9;
      ctx.setLineDash([perimeter * this.progress, perimeter]);
      ctx.lineDashOffset = 0;
      path();
      ctx.stroke();
      ctx.restore();
    }

    // corner brackets, drawn along the two edges that meet at each corner
    for (let index = 0; index < 4; index++) {
      const point = corners[index];
      const before = corners[(index + 3) % 4], after = corners[(index + 1) % 4];
      const armBefore = Math.min(46, Math.hypot(point.x - before.x, point.y - before.y) * .22);
      const armAfter = Math.min(46, Math.hypot(after.x - point.x, after.y - point.y) * .22);
      const dirBefore = { x: (before.x - point.x), y: (before.y - point.y) };
      const dirAfter = { x: (after.x - point.x), y: (after.y - point.y) };
      const norm = vector => { const length = Math.hypot(vector.x, vector.y) || 1; return { x: vector.x / length, y: vector.y / length }; };
      const unitBefore = norm(dirBefore), unitAfter = norm(dirAfter);
      const spread = 1 + grow;
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(point.x + unitBefore.x * armBefore * spread, point.y + unitBefore.y * armBefore * spread);
        ctx.lineTo(point.x, point.y);
        ctx.lineTo(point.x + unitAfter.x * armAfter * spread, point.y + unitAfter.y * armAfter * spread);
      };
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // a dark backing keeps the bracket readable on the white quiet zone
      path();
      ctx.strokeStyle = 'rgba(0,0,0,.45)';
      ctx.lineWidth = (this.locked ? 3.6 : 2.8) + 2.4;
      ctx.stroke();
      ctx.shadowColor = accent;
      ctx.shadowBlur = this.locked ? 16 : 6;
      ctx.strokeStyle = accent;
      ctx.globalAlpha = this.locked ? .98 : .85;
      ctx.lineWidth = this.locked ? 3.6 : 2.8;
      path();
      ctx.stroke();
      ctx.restore();
    }

    // finder centres: a small ring on each locked anchor
    if (this.locked && this.centres) {
      const box = this.videoBox();
      if (box) for (const centre of this.centres) {
        const x = box.x + centre.x * box.w, y = box.y + centre.y * box.h;
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = .5 + flash * .45;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.globalAlpha = .8;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // lock flash: one ring that expands out of the symbol and fades
    if (flash > 0) {
      const cx = corners.reduce((sum, point) => sum + point.x, 0) / 4;
      const cy = corners.reduce((sum, point) => sum + point.y, 0) / 4;
      const radius = Math.max(...corners.map(point => Math.hypot(point.x - cx, point.y - cy)));
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2, radius * (1 + .18 * (1 - flash))), 0, Math.PI * 2);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = flash * .35;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // sweep: while nothing is locked, a soft band travels down the guide so the
    // stage looks like it is searching rather than frozen
    if (!this.locked && this.scanning) {
      const box = bounds(corners);
      const phase = (now % 2200) / 2200;
      const travel = box.y - 6 + (box.h + 12) * (phase < .5 ? phase * 2 : (1 - phase) * 2);
      const gradient = ctx.createLinearGradient(0, travel - 26, 0, travel + 26);
      gradient.addColorStop(0, 'rgba(255,255,255,0)');
      gradient.addColorStop(.5, 'rgba(255,255,255,.13)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
      ctx.fillStyle = gradient;
      ctx.fillRect(box.x, travel - 26, box.w, 52);
      ctx.strokeStyle = 'rgba(255,255,255,.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(box.x, travel); ctx.lineTo(box.x + box.w, travel);
      ctx.stroke();
      ctx.restore();
    }
  }
}
function bounds(points) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
if (typeof window !== 'undefined') window.Reticle = Reticle;
