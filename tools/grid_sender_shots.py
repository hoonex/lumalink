#!/usr/bin/env python3
"""Sender-side visual check and canvas-fidelity check for Spatial Grid v2."""
import asyncio, json, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PORT = 8263
OUT = os.environ.get("LUMA_SHOTS", os.path.join(ROOT, "qa", "grid"))
DIST = os.environ.get("LUMA_DIST", os.path.join(ROOT, "dist"))
CACHE = os.path.join(OUT, "canvas")
VIEWPORTS = [("desktop-1280x800", 1280, 800), ("portrait-390x844", 390, 844),
             ("landscape-844x390", 844, 390)]


async def main():
    os.makedirs(OUT, exist_ok=True)
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", DIST],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    env = dict(os.environ, LD_LIBRARY_PATH="/workspace/libs/root/usr/lib/x86_64-linux-gnu")
    report = {}
    try:
        async with async_playwright() as play:
            browser = await play.chromium.launch(args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
                                                       "--autoplay-policy=no-user-gesture-required",
                                                       "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"], env=env)
            for name, width, height in VIEWPORTS:
                context = await browser.new_context(viewport={"width": width, "height": height}, locale="ko-KR")
                page = await context.new_page()
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                await page.goto(f"http://127.0.0.1:{PORT}/index.html")
                await page.fill("#msg", "공간 그리드 v2")
                await page.evaluate("document.getElementById('sendOptions').open=true")
                await page.select_option("#source", "grid")
                await page.wait_for_timeout(300)
                await page.screenshot(path=f"{OUT}/grid-{name}-send-idle.png")
                await page.click("#go")
                await page.wait_for_function("() => document.body.dataset.phase==='sending'", timeout=8000)
                await page.wait_for_timeout(1400)
                await page.screenshot(path=f"{OUT}/grid-{name}-sending.png")
                metrics = await page.evaluate("""() => ({
                    phase: document.body.dataset.phase,
                    scrollW: document.documentElement.scrollWidth,
                    clientW: document.documentElement.clientWidth,
                    scrollH: document.documentElement.scrollHeight,
                    clientH: document.documentElement.clientHeight,
                    lamp: (()=>{const r=document.getElementById('lamp').getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]})(),
                    canvas: (()=>{const c=document.getElementById('lampGrid');return [c.width,c.height,c.clientWidth,c.clientHeight,getComputedStyle(c).display]})(),
                    tx: document.getElementById('txLive').textContent,
                    overlap: (()=>{
                      const a=document.getElementById('lampBox').getBoundingClientRect();
                      const b=document.querySelector('footer .dock-inner').getBoundingClientRect();
                      return a.bottom>b.top+1;
                    })()
                })""")
                # Fidelity: draw each transmitted frame straight into the real
                # canvas and read the pixels back, so the page rasteriser is
                # what the decoder is tested against.
                canvas_frames = await page.evaluate("""() => {
                    const canvas=document.getElementById('lampGrid');
                    const stream=gridStream([4,44,94,144],new TextEncoder().encode('GRID OK'));
                    const frames=gridFrames(stream);
                    return frames.map(f=>{gridDrawSymbol(canvas,f.cells,1);return {seq:f.seq,cells:f.cells,url:canvas.toDataURL('image/png')}});
                }""")
                os.makedirs(CACHE, exist_ok=True)
                for index, item in enumerate(canvas_frames[:3]):
                    data = item["url"].split(",", 1)[1]
                    import base64
                    with open(os.path.join(CACHE, f"canvas-{index}.png"), "wb") as handle:
                        handle.write(base64.b64decode(data))
                report[name] = {"metrics": metrics, "errors": errors[:3], "frames": len(canvas_frames)}
                print(name, json.dumps(metrics, ensure_ascii=False), errors[:2], flush=True)
                await context.close()
            await browser.close()
    finally:
        server.terminate()
    json.dump(report, open(os.path.join(OUT, "sender-report.json"), "w"), ensure_ascii=False, indent=1)


asyncio.run(main())
