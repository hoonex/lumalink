#!/usr/bin/env python3
"""Layout QA for Luma Link: opens Receive+camera in a real Chromium, injects a
worst-case live-decode readout, then screenshots and numerically audits every
visible text box for overlap.

Usage: python3 tools/qa_layout.py <base_url> <outdir>
"""
import asyncio
import json
import sys
from playwright.async_api import async_playwright

VIEWPORTS = [
    ("portrait-390x844", 390, 844, True),
    ("portrait-390x740", 390, 740, True),
    ("phone-landscape-844x390", 844, 390, False),
    ("tablet-1024x768", 1024, 768, False),
    ("tablet-1280x800", 1280, 800, False),
    ("tablet-portrait-820x1180", 820, 1180, False),
]

AUDIT = r"""
() => {
  // Visible box = the element box clipped by every scrolling/hidden ancestor,
  // so cards that are merely scrolled out of the centre column are not counted
  // as sitting on top of the fixed dock.
  const clipRect = el => {
    const r = el.getBoundingClientRect();
    let x = r.x, y = r.y, w = r.width, h = r.height;
    for (let a = el.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const ar = a.getBoundingClientRect();
      const nx = Math.max(x, ar.x), ny = Math.max(y, ar.y);
      const nr = Math.min(x + w, ar.x + ar.width), nb = Math.min(y + h, ar.y + ar.height);
      x = nx; y = ny; w = Math.max(0, nr - nx); h = Math.max(0, nb - ny);
    }
    return {x, y, w, h};
  };
  const vis = el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    const r = clipRect(el);
    if (r.w < 1 || r.h < 1) return false;
    if (r.y + r.h <= 0 || r.y >= innerHeight || r.x + r.w <= 0 || r.x >= innerWidth) return false;
    if (el.checkVisibility && !el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) return false;
    return true;
  };
  const hasOwnText = el => Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim().length);
  const isControl = el => ['BUTTON','SELECT','TEXTAREA','INPUT','VIDEO','CANVAS','PROGRESS'].includes(el.tagName);
  const nodes = Array.from(document.querySelectorAll('body *')).filter(el => {
    if (el.closest('[hidden]')) return false;
    if (!vis(el)) return false;
    if (!hasOwnText(el) && !isControl(el)) return false;
    if (el.closest('.scan-overlay')) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    if (el.id === 'mark') return false;
    return true;
  });
  const items = nodes.map((el, i) => {
    const r = clipRect(el);
    return {i, el, tag: el.tagName.toLowerCase(), id: el.id || '',
      cls: (el.className && el.className.baseVal === undefined ? el.className : '') || '',
      text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 34),
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.w.toFixed(1), h: +r.h.toFixed(1)};
  });
  const pairs = [];
  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length; b++) {
      const A = items[a], B = items[b];
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const ix = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
      const iy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
      if (ix > 2 && iy > 2) pairs.push({a: A, b: B, area: +(ix * iy).toFixed(1), ix: +ix.toFixed(1), iy: +iy.toFixed(1)});
    }
  }
  const clean = o => ({tag: o.tag, id: o.id, cls: o.cls, text: o.text, x: o.x, y: o.y, w: o.w, h: o.h});
  // elements that spill outside the viewport horizontally (clipping clue)
  const spill = items.filter(o => o.x < -1 || o.x + o.w > innerWidth + 1).map(clean);
  const scroll = {doc: document.documentElement.scrollHeight, win: innerHeight,
    body: document.body.scrollHeight, mainScroll: (() => { const m = document.querySelector('main.layout');
      return m ? {scrollH: m.scrollHeight, clientH: m.clientHeight, overflowY: getComputedStyle(m).overflowY} : null; })()};
  const viewer = document.getElementById('viewer');
  const vr = viewer ? viewer.getBoundingClientRect() : null;
  const v = viewer ? viewer.querySelector('video') : null;
  const panel = document.getElementById('livePanel');
  const pr = panel && !panel.hidden ? panel.getBoundingClientRect() : null;
  const vision = document.getElementById('vision');
  const visr = vision && !vision.hidden ? vision.getBoundingClientRect() : null;
  return {count: items.length, overlaps: pairs.map(p => ({area: p.area, ix: p.ix, iy: p.iy, a: clean(p.a), b: clean(p.b)})),
    spill, scroll, viewer: vr ? {x: +vr.x.toFixed(1), y: +vr.y.toFixed(1), w: +vr.width.toFixed(1), h: +vr.height.toFixed(1),
      ratio: +(vr.width / vr.height).toFixed(3), videoW: v ? v.clientWidth : 0, videoH: v ? v.clientHeight : 0,
      intrinsic: v ? {w: v.videoWidth, h: v.videoHeight} : null,
      intrinsicRatio: v && v.videoHeight ? +(v.videoWidth / v.videoHeight).toFixed(3) : null,
      overlay: (() => { const o = document.querySelector('#viewer .scan-overlay'); if (!o) return null;
        const r = o.getBoundingClientRect(); return {x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1)}; })()} : null,
    livePanel: pr ? {x: +pr.x.toFixed(1), y: +pr.y.toFixed(1), w: +pr.width.toFixed(1), h: +pr.height.toFixed(1)} : null,
    visionBox: visr ? {x: +visr.x.toFixed(1), y: +visr.y.toFixed(1), w: +visr.width.toFixed(1), h: +visr.height.toFixed(1)} : null};
}
"""

PORTRAIT_STREAM = r"""
() => {
  // Emulate a phone rear camera that delivers a portrait frame, the case the
  // user reported: a green band at the very top and a red band at the very
  // bottom must both stay visible in the viewfinder.
  const c = document.createElement('canvas'); c.width = 480; c.height = 640;
  const x = c.getContext('2d');
  const draw = () => {
    x.fillStyle = '#1c2a14'; x.fillRect(0, 0, 480, 640);
    x.fillStyle = '#00c853'; x.fillRect(0, 0, 480, 48);
    x.fillStyle = '#f2f2f2'; x.fillRect(0, 560, 480, 48);
    x.fillStyle = '#ff2d2d'; x.fillRect(0, 612, 480, 28);
  };
  draw(); setInterval(draw, 120);
  const v = document.querySelector('video');
  v.srcObject = c.captureStream(30); v.play();
  return true;
}
"""

STRESS = r"""
() => {
  const text = document.getElementById('liveText');
  if (text) {
    text.innerHTML = '';
    const chars = document.createElement('span');
    chars.className = 'live-chars';
    chars.textContent = '!o4D·?·(·dA·▌';
    text.appendChild(chars);
    const rest = document.createElement('span');
    rest.className = 'live-rest';
    rest.textContent = '··· 19 B';
    text.appendChild(rest);
    const meta = document.createElement('span');
    meta.className = 'live-meta';
    meta.textContent = '· 17/36 B';
    text.appendChild(meta);
  }
  const bits = document.getElementById('liveBits');
  if (bits) bits.textContent = '0110011101001000110100100011011001001110';
}
"""


async def run(base, outdir):
    results = {"viewports": {}, "errors": []}
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=[
            "--no-sandbox", "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required",
        ])
        for name, w, h, mobile in VIEWPORTS:
            errs = []
            ctx = await browser.new_context(
                viewport={"width": w, "height": h}, device_scale_factor=2, locale="ko-KR",
                is_mobile=mobile, has_touch=mobile,
                user_agent=("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
                            "(KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36") if mobile else None,
                permissions=["camera"],
            )
            pg = await ctx.new_page()
            pg.on("console", lambda m: errs.append(m.type + ": " + m.text[:200])
                  if m.type in ("error", "warning") else None)
            pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)[:200]))
            await pg.goto(base, wait_until="load", timeout=30000)
            await pg.click("#rx")
            await pg.wait_for_timeout(200)
            await pg.click("#go")
            await pg.wait_for_function("document.body.dataset.phase === 'listen'", timeout=15000)
            await pg.wait_for_timeout(1500)
            if mobile:
                await pg.evaluate(PORTRAIT_STREAM)
                await pg.wait_for_timeout(1200)
            await pg.wait_for_timeout(900)
            await pg.evaluate(STRESS)
            await pg.wait_for_timeout(400)
            out = await pg.evaluate(AUDIT)
            shot = f"{outdir}/{name}.png"
            await pg.screenshot(path=shot)
            if mobile:
                await pg.locator("#viewer").screenshot(path=f"{outdir}/{name}-viewer.png")
                await pg.evaluate("document.querySelector('main.layout').scrollTop = 9999")
                await pg.wait_for_timeout(300)
                await pg.screenshot(path=f"{outdir}/{name}-scrolled.png")
            # sender side: idle, then an active pass (light patch instead of camera)
            try:
                await pg.click("#tx", timeout=5000)
            except Exception as exc:
                results["errors"].append(f"{name}: tap #tx failed: {str(exc)[:200]}")
                await pg.dispatch_event("#tx", "click")
            await pg.wait_for_timeout(200)
            await pg.fill("#msg", "ABC")
            send_idle = await pg.evaluate(AUDIT)
            await pg.screenshot(path=f"{outdir}/{name}-send-idle.png")
            try:
                await pg.click("#go", timeout=5000)
            except Exception:
                await pg.dispatch_event("#go", "click")
            await pg.wait_for_timeout(1200)
            send_live = await pg.evaluate(AUDIT)
            await pg.screenshot(path=f"{outdir}/{name}-sending.png")
            results["viewports"][name] = {"screenshot": shot, "audit": out,
                "sendIdle": send_idle, "sendLive": send_live,
                "phase": await pg.evaluate("document.body.dataset.phase")}
            results["errors"] += [f"{name}: {e}" for e in errs]
            await ctx.close()
        await browser.close()
    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0 if all(not v[k]["overlaps"] for v in results["viewports"].values()
                    for k in ("audit", "sendIdle", "sendLive")) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(run(sys.argv[1], sys.argv[2])))
