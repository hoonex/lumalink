#!/usr/bin/env python3
"""Spatial Grid v2 camera E2E.

Renders the 18x18 grid symbol (finders, calibration block, 4x4 data cells)
independently of the JavaScript engine, puts it on a phone-sized area inside a
room where a person keeps moving, encodes the result as a Y4M camera feed,
and then checks that the real page reads the message through that feed.
"""
import asyncio, json, math, os, subprocess, sys, tempfile, time

from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DIST = os.environ.get("LUMA_DIST", os.path.join(ROOT, "dist"))
SHOTS = os.environ.get("LUMA_SHOTS", os.path.join(ROOT, "qa", "grid"))
W, H, FPS = 640, 480, 24
MODULES, QUIET, M = 18, 1.4, 330 / 18
LEVELS = [(255, 48, 64), (64, 255, 96), (64, 80, 255), (255, 255, 255)]
MESSAGE = "LUMA GRID OK"
TAG = [7, 91, 166, 233]


def crc8(data):
    crc = 0x5A
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = ((crc << 1) ^ 0x07) & 255 if crc & 0x80 else (crc << 1) & 255
    return crc


def crc16(data):
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def stream_for(message, tag):
    body = tag + [len(message)] + list(message)
    check = crc16(body)
    return body + [check >> 8, check & 255]


def frames_for(stream):
    frames = []
    for index in range(0, len(stream), 2):
        seq = index // 2
        a = stream[index]
        b = stream[index + 1] if index + 1 < len(stream) else 0
        frames.append([seq, a, b, crc8([seq, a, b])])
    return frames


def cells_of(frame):
    cells = []
    for byte in frame:
        for shift in (6, 4, 2, 0):
            cells.append((byte >> shift) & 3)
    return cells


def module_color(i, j, cells):
    if (i < 7 and j < 7) or (i >= 11 and j < 7) or (i < 7 and j >= 11):
        di = i if i < 7 else i - 11
        dj = j if j < 7 else j - 11
        ring = max(abs(di - 3), abs(dj - 3))
        return (0, 0, 0) if ring == 3 or ring <= 1 else (255, 255, 255)
    if i >= 11 and j >= 11:
        if i <= 12:
            return (255, 255, 255)
        if i <= 14:
            return (0, 0, 0)
        return {15: (255, 0, 0), 16: (0, 255, 0)}.get(i, (0, 0, 255))
    if 7 <= i <= 10 and 7 <= j <= 10:
        return LEVELS[cells[(j - 7) * 4 + (i - 7)]]
    return (255, 255, 255)


def draw_symbol(draw, x0, y0, module, cells):
    quiet = int(round(module * QUIET))
    draw.rectangle([x0 - quiet, y0 - quiet, x0 + MODULES * module + quiet, y0 + MODULES * module + quiet],
                   fill=(255, 255, 255))
    for j in range(MODULES):
        for i in range(MODULES):
            color = module_color(i, j, cells)
            if color == (255, 255, 255):
                continue
            draw.rectangle([x0 + i * module, y0 + j * module,
                            x0 + (i + 1) * module - 1, y0 + (j + 1) * module - 1], fill=color)


def room(t):
    image = Image.new("RGB", (W, H), (38, 42, 50))
    draw = ImageDraw.Draw(image)
    for y in range(0, int(H * .72), 4):
        shade = 44 + int(18 * y / H)
        draw.rectangle([0, y, W, y + 4], fill=(shade, shade - 8, shade - 16))
    for y in range(int(H * .72), H, 4):
        draw.rectangle([0, y, W, y + 4], fill=(64, 54, 46))
    draw.rectangle([20, 26, 116, 154], fill=(148, 66, 52))
    draw.rectangle([520, 44, 590, 140], fill=(36, 108, 120))
    # the person: bright shirt, changing every few frames, swaying across frame
    px = W * .35 + math.sin(t / 900) * 76
    py = H * .46 + math.cos(t / 1300) * 26
    shirt = (int(130 + 90 * math.sin(t / 500)), int(120 + 90 * math.cos(t / 700)), 120)
    draw.ellipse([px - 66, py - 104, px + 66, py + 104], fill=shirt)
    draw.ellipse([px - 28, py - 146, px + 28, py - 88], fill=(198, 160, 136))
    return image


def yuv(rgb):
    r, g, b = rgb
    return (0.299 * r + 0.587 * g + 0.114 * b,
            128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
            128 + 0.5 * r - 0.418688 * g - 0.081312 * b)


def y4m_frame(image):
    rgb = image.convert("RGB")
    y_plane = bytearray(W * H)
    u_plane = bytearray((W // 2) * (H // 2))
    v_plane = bytearray((W // 2) * (H // 2))
    pixels = rgb.load()
    for y in range(H):
        for x in range(W):
            yy, _, _ = yuv(pixels[x, y])
            y_plane[y * W + x] = max(0, min(255, int(yy)))
    for y in range(0, H, 2):
        for x in range(0, W, 2):
            _, uu, vv = yuv(pixels[x, y])
            u_plane[(y // 2) * (W // 2) + x // 2] = max(0, min(255, int(uu)))
            v_plane[(y // 2) * (W // 2) + x // 2] = max(0, min(255, int(vv)))
    return b"FRAME\n" + bytes(y_plane) + bytes(u_plane) + bytes(v_plane)


def build_video(path, seconds=12):
    stream = stream_for(MESSAGE.encode(), TAG)
    frames = frames_for(stream)
    dwell = 175 / 1000
    lead = .2
    pass_time = lead + len(frames) * dwell + .26
    total = int(seconds * FPS)
    with open(path, "wb") as out:
        out.write(b"YUV4MPEG2 W%d H%d F%d:1 Ip A1:1 C420mpeg2\n" % (W, H, FPS))
        for index in range(total):
            t = index / FPS * 1000
            image = room(t)
            draw = ImageDraw.Draw(image)
            local = (t / 1000) % pass_time
            slot = math.floor((local - lead) / dwell) if local >= lead else -1
            if 0 <= slot < len(frames):
                shake_x = math.sin(t / 190) * 5
                shake_y = math.cos(t / 230) * 4
                scale = 1 + .014 * math.sin(t / 2500)
                module = M * scale
                size = MODULES * module
                x0 = W * .64 - size / 2 + shake_x
                y0 = H * .5 - size / 2 + shake_y
                draw_symbol(draw, x0 + int(10 * math.sin(t / 1700)), y0, module, cells_of(frames[slot]))
            out.write(y4m_frame(image))
    return len(frames)


async def run_page(y4m_path, out_dir, name="desktop", width=1024, height=768):
    from playwright.async_api import async_playwright
    port = 8261
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--directory", DIST],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as play:
            environment = dict(os.environ, LD_LIBRARY_PATH="/workspace/libs/root/usr/lib/x86_64-linux-gnu")
            browser = await play.chromium.launch(args=[
                "--use-fake-ui-for-media-stream",
                "--use-fake-device-for-media-stream",
                f"--use-file-for-fake-video-capture={y4m_path}",
                "--autoplay-policy=no-user-gesture-required",
                "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox",
            ], env=environment)
            context = await browser.new_context(viewport={"width": width, "height": height},
                                                permissions=["camera"], locale="ko-KR")
            page = await context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.goto(f"http://127.0.0.1:{port}/index.html")
            await page.click("#rx")
            await page.click("#go")
            received = None
            stages = []
            locked_shot = False
            for _ in range(80):
                await page.wait_for_timeout(220)
                state = await page.evaluate("""() => ({
                    phase: document.body.dataset.phase,
                    message: document.getElementById('received').textContent,
                    status: document.getElementById('status').textContent,
                    grid: document.getElementById('gridLive').hidden ? '' : document.getElementById('gridLive').textContent,
                    meta: document.getElementById('transferMeta').textContent })""")
                stages.append(state)
                if not locked_shot and '잠금' in state.get("grid", ""):
                    locked_shot = True
                    await page.screenshot(path=os.path.join(out_dir, f"grid-camera-{name}-locked.png"))
                if state["phase"] == "received":
                    received = state["message"]
                    break
            await page.screenshot(path=os.path.join(out_dir, f"grid-camera-{name}-received.png"))
            layout = await page.evaluate("""() => ({scrollW: document.documentElement.scrollWidth,
                clientW: document.documentElement.clientWidth, scrollH: document.documentElement.scrollHeight,
                clientH: document.documentElement.clientHeight})""")
            await browser.close()
            return received, errors, stages[-3:], layout
    finally:
        server.terminate()


def main():
    out = SHOTS
    os.makedirs(out, exist_ok=True)
    y4m = os.path.join(tempfile.mkdtemp(prefix="luma-grid-"), "grid-camera.y4m")
    frames = build_video(y4m)
    report = {}
    for name, width, height in (("desktop", 1024, 768), ("portrait", 390, 844), ("landscape", 844, 390)):
        received, errors, trail, layout = asyncio.run(run_page(y4m, out, name, width, height))
        report[name] = {"received": received, "errors": errors[:3], "layout": layout,
                        "overflow": layout["scrollW"] > layout["clientW"] or layout["scrollH"] > layout["clientH"]}
        print(name, json.dumps(report[name], ensure_ascii=False))
        if received != MESSAGE:
            raise SystemExit("grid camera E2E failed for " + name)
    print(json.dumps({"frames": frames, "report": report}, ensure_ascii=False))
    print("GRID CAMERA E2E PASS")


main()
