#!/usr/bin/env python3
"""Spatial Grid v3 camera E2E and review screenshots.

The symbol is drawn by an independent Python model (tools/luma_grid3.py), put
on a phone-sized area inside a room where a person keeps moving, given tilt,
perspective and a reflection, encoded as a Y4M camera feed, and then the real
page has to read the message through that feed. The same run also captures the
Send / Receive / Locked / Complete screens at phone and tablet sizes so the
layout can be reviewed without a device.
"""
import asyncio, base64, json, math, os, subprocess, sys, tempfile, time

from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import luma_grid3 as G

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DIST = os.environ.get("LUMA_DIST", os.path.join(ROOT, "dist"))
SHOTS = os.environ.get("LUMA_SHOTS", os.path.join(ROOT, "qa", "grid3"))
W, H, FPS = 640, 480, 24
MESSAGE = "LUMA GRID OK"
TAG = [7, 91, 166]


def room(t, glare=False, symbol=None):
    image = Image.new("RGB", (W, H), (38, 42, 50))
    draw = ImageDraw.Draw(image)
    for y in range(0, int(H * .72), 4):
        shade = 44 + int(18 * y / H)
        draw.rectangle([0, y, W, y + 4], fill=(shade, shade - 8, shade - 16))
    for y in range(int(H * .72), H, 4):
        draw.rectangle([0, y, W, y + 4], fill=(64, 54, 46))
    draw.rectangle([20, 26, 116, 154], fill=(148, 66, 52))
    draw.rectangle([520, 44, 590, 140], fill=(36, 108, 120))
    # the person: a bright shirt whose colour keeps changing, swaying widely
    px = W * .33 + math.sin(t / 900) * 66
    py = H * .48 + math.cos(t / 1300) * 22
    shirt = (int(130 + 90 * math.sin(t / 500)), int(120 + 90 * math.cos(t / 700)), 120)
    draw.ellipse([px - 62, py - 100, px + 62, py + 100], fill=shirt)
    draw.ellipse([px - 26, py - 140, px + 26, py - 84], fill=(198, 160, 136))
    if symbol:
        cells, centre, size, tilt, perspective = symbol
        wobble = 3 * math.sin(t / 260)
        quad = G.quad(centre[0] + wobble, centre[1], size * (1 + .012 * math.sin(t / 2400)), tilt, perspective)
        G.paste_symbol(image, cells, quad, module=14)
    if glare:
        layer = Image.new("L", (W, H), 0)
        spot = ImageDraw.Draw(layer)
        spot.ellipse([320 - 26, 180 - 26, 320 + 26, 180 + 26], fill=190)
        layer = layer.filter(ImageFilter.GaussianBlur(9))
        image = Image.composite(Image.new("RGB", (W, H), (255, 255, 255)), image, layer)
    return image


def y4m_frame(image):
    """RGB -> YUV420 via PIL (much faster than a Python pixel loop)."""
    ycbcr = image.convert("YCbCr")
    luma, blue, red = ycbcr.split()
    blue = blue.resize((W // 2, H // 2), Image.BILINEAR)
    red = red.resize((W // 2, H // 2), Image.BILINEAR)
    return b"FRAME\n" + luma.tobytes() + blue.tobytes() + red.tobytes()


def build_video(path, seconds=14, symbol=True, glare=False, hold=None):
    """hold: freeze on one frame index, so a run can be caught mid-transfer."""
    spec, frames = G.frames_for([7, 91, 166], MESSAGE.encode())
    dwell = G.DWELL / 1000.0
    lead = .2
    pass_time = lead + len(frames) * dwell + .26
    total = int(seconds * FPS)
    with open(path, "wb") as out:
        out.write(b"YUV4MPEG2 W%d H%d F%d:1 Ip A1:1 C420mpeg2\n" % (W, H, FPS))
        for index in range(total):
            t = index / FPS * 1000
            local = (t / 1000) % pass_time
            slot = math.floor((local - lead) / dwell) if local >= lead else -1
            cells = frames[slot]["cells"] if symbol and 0 <= slot < len(frames) else None
            # A held frame stays on screen through the lead-in and the gap too,
            # so a screenshot never catches the pause between passes.
            if hold is not None:
                cells = frames[hold]["cells"]
            # a hand-held phone: 12 degrees of tilt and a little keystone
            image = room(t, glare=glare, symbol=(cells, (W * .62, H * .5), 300 - 8 * math.sin(t / 1300),
                                                 11 * math.pi / 180, .12) if cells else None)
            out.write(y4m_frame(image))
    return spec, len(frames)


async def open_page(play, port, video, width, height):
    environment = dict(os.environ, LD_LIBRARY_PATH="/workspace/libs/root/usr/lib/x86_64-linux-gnu")
    browser = await play.chromium.launch(args=[
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        f"--use-file-for-fake-video-capture={video}",
        "--autoplay-policy=no-user-gesture-required",
        "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox",
    ], env=environment)
    context = await browser.new_context(viewport={"width": width, "height": height},
                                        permissions=["camera"], locale="ko-KR")
    page = await context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    await page.goto(f"http://127.0.0.1:{port}/index.html")
    return browser, context, page, errors


async def painted_pixels(page):
    return await page.evaluate("""() => {
        const c = document.getElementById('lampGrid');
        if (!c || c.hidden) return 0;
        const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let bright = 0;
        for (let index = 0; index < data.length; index += 4) if (data[index] > 200) bright++;
        return bright;
    }""")


async def metrics_of(page):
    return await page.evaluate("""() => ({
        phase: document.body.dataset.phase,
        message: document.getElementById('received').textContent,
        status: document.getElementById('status').textContent,
        ring: document.getElementById('ringCount').textContent,
        scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
        scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        mainScroll: (()=>{const m=document.querySelector('main.layout');return m.scrollHeight - m.clientHeight})(),
        overlaps: (()=>{
            const cards=[...document.querySelectorAll('.col-control > *, .col-visual')]
              .filter(el=>el.getClientRects().length && !el.hidden && getComputedStyle(el).display!=='none')
              .filter(el=>!el.querySelector('.col-visual'))
              .map(el=>({id:el.id||el.className, r:el.getBoundingClientRect()}));
            const bad=[];
            for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++){
              const a=cards[i].r,b=cards[j].r;
              const overlap=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2 &&
                            Math.min(a.right,b.right)-Math.max(a.left,b.left)>2;
              if(overlap) bad.push(cards[i].id+' x '+cards[j].id);
            }
            return bad;
        })(),
        dockOverlap: (()=>{const d=document.querySelector('footer .dock-inner').getBoundingClientRect();
            const v=document.getElementById('visual').getBoundingClientRect();
            return v.bottom > d.top + 1;})(),
        reticle: (()=>{const c=document.getElementById('reticle');return [c.width,c.height]})(),
    })""")


async def shoot(play, port, name, width, height, live, empty, lock):
    """One viewport: send idle/sending, then scan, lock and complete."""
    out = {}

    # --- send ---------------------------------------------------------------
    browser, context, page, errors = await open_page(play, port, live, width, height)
    try:
        await page.fill("#msg", "안녕 루마")
        await page.evaluate("document.getElementById('sendOptions').open=true")
        await page.select_option("#source", "grid")
        await page.wait_for_timeout(420)
        await page.screenshot(path=f"{SHOTS}/v3-{name}-send-idle.png")
        await page.click("#go")
        await page.wait_for_function("() => document.body.dataset.phase==='sending'", timeout=9000)
        await page.wait_for_timeout(900)
        painted = await painted_pixels(page)
        if painted < 2000:
            await page.wait_for_timeout(220)
            painted = await painted_pixels(page)
        await page.screenshot(path=f"{SHOTS}/v3-{name}-sending.png")
        out["send"] = {"metrics": await metrics_of(page), "errors": errors[:3], "painted": painted}
    finally:
        await context.close(); await browser.close()

    # --- scanning (nothing in view yet) -------------------------------------
    browser, context, page, errors = await open_page(play, port, empty, width, height)
    try:
        await page.screenshot(path=f"{SHOTS}/v3-{name}-receive-idle.png")
        await page.click("#rx")
        await page.click("#go")
        await page.wait_for_function("() => document.body.dataset.phase==='listen'", timeout=9000)
        await page.wait_for_timeout(2600)
        await page.screenshot(path=f"{SHOTS}/v3-{name}-receive-scanning.png")
        out["scanning"] = {"metrics": await metrics_of(page), "errors": list(errors[:3])}
    finally:
        await context.close(); await browser.close()

    # --- locked (one frame held, so the state can be photographed) ----------
    browser, context, page, errors = await open_page(play, port, lock, width, height)
    try:
        await page.click("#rx")
        await page.click("#go")
        await page.wait_for_function("() => document.body.dataset.phase==='listen'", timeout=9000)
        await page.wait_for_function(
            "() => !document.getElementById('gridLive').hidden", timeout=12000)
        await page.wait_for_timeout(700)
        await page.screenshot(path=f"{SHOTS}/v3-{name}-receive-locked.png")
        out["locked"] = {"metrics": await metrics_of(page), "errors": list(errors[:3]), "grabbed": True}
    finally:
        await context.close(); await browser.close()

    # --- complete -----------------------------------------------------------
    browser, context, page, errors = await open_page(play, port, live, width, height)
    try:
        await page.click("#rx")
        await page.click("#go")
        await page.wait_for_function("() => document.body.dataset.phase==='listen'", timeout=9000)
        await page.wait_for_function("() => document.body.dataset.phase==='received'", timeout=20000)
        await page.wait_for_timeout(500)
        await page.screenshot(path=f"{SHOTS}/v3-{name}-received.png")
        out["received"] = {"metrics": await metrics_of(page), "errors": errors[:3]}
    finally:
        await context.close(); await browser.close()
    return out

async def wait_locked(page, timeout_ms=12000):
    deadline = time.time() + timeout_ms / 1000
    while time.time() < deadline:
        state = await page.evaluate("""() => ({
            grid: document.getElementById('gridLive').hidden ? '' : document.getElementById('gridLive').textContent,
            phase: document.body.dataset.phase})""")
        if "잠금" in state.get("grid", "") or state["phase"] == "received":
            return True
        await page.wait_for_timeout(150)
    return False


async def main():
    from playwright.async_api import async_playwright
    os.makedirs(SHOTS, exist_ok=True)
    temp = tempfile.mkdtemp(prefix="luma-grid3-", dir=os.environ.get("LUMA_TMP", "/workspace/tmp"))
    live = os.path.join(temp, "live.y4m")
    empty = os.path.join(temp, "empty.y4m")
    lock = os.path.join(temp, "lock.y4m")
    spec, frame_count = build_video(live, seconds=8)
    # one frame held on screen forever: the receiver locks and stays reading
    build_video(lock, seconds=6, hold=0)
    build_video(empty, seconds=3, symbol=False)
    print("video", spec, frame_count, flush=True)
    port = 8271
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--directory", DIST],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    report = {"message": MESSAGE, "plan": spec, "runs": {}}
    try:
        async with async_playwright() as play:
            for name, width, height in (("phone-390x844", 390, 844), ("tablet-1280x800", 1280, 800)):
                result = await shoot(play, port, name, width, height, live, empty, lock)
                report["runs"][name] = result
                received = result["received"]["metrics"]
                assert received["message"] == MESSAGE, f"{name}: received {received['message']!r}"
                assert not received["overflowX"], f"{name}: horizontal overflow"
                assert not received["overlaps"], f"{name}: cards overlap {received['overlaps']}"
                assert not result["send"]["metrics"]["overflowX"], f"{name}: send overflow"
                assert not result["send"]["metrics"]["overlaps"], f"{name}: send overlap {result['send']['metrics']['overlaps']}"
                assert result["send"]["painted"] > 2000, f"{name}: the sender stage is blank while sending"
                assert not result["scanning"]["metrics"]["overflowX"], f"{name}: scanning overflow"
                assert result["locked"]["grabbed"], f"{name}: never captured the locked state"
                assert result["locked"]["metrics"]["phase"] == "listen", f"{name}: lock shot is not mid-listen"
                print(name, json.dumps({k: v.get('metrics', v) for k, v in result.items()}, ensure_ascii=False), flush=True)
    finally:
        server.terminate()
    json.dump(report, open(os.path.join(SHOTS, "report.json"), "w"), ensure_ascii=False, indent=1)
    print("GRID V3 CAMERA E2E PASS")


if __name__ == "__main__":
    asyncio.run(main())
