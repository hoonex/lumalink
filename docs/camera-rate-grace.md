# Optional camera FPS setup: bounded wait

The selected camera and its initial request are unchanged. After the camera stream opens, the page used to wait indefinitely for the optional FPS adjustment. Now it proceeds after a 750 ms JavaScript grace if that adjustment still has not answered. It skips the additional autofocus request on that attempt so that it does not queue more camera constraints behind a pending operation. If the FPS adjustment replies in time, the autofocus path is unchanged.

A late native result can still apply the selected adjustment to the same live camera. The diagnostics continue to show the track's actual reported setting, frame sampling, and analysis rates separately. Stopping or disconnecting still releases the old track, and a late result cannot reopen it or change a new attempt. Permission prompts, the initial browser camera request, video playback, faulty drivers, and real-phone FPS are not fixed or measured by this change. Transmitter timing and behavior, optical decoding, and the torch path are unchanged.

## Verification

Exact previous browser build stayed on Opening Camera in each of four 320/1280-pixel Receive/ACK combinations for the 1,050 ms observation window, without ever starting video playback while the mock's optional FPS operation was unresolved. The new build started playback at 750–751 ms after the optional request in all four, then reached the listener. Tested stop, disconnect, restart and stale completion, late actual setting updates, next-attempt FPS choice, early rejection, synchronous throw, unchanged torch controls, and receipt-tag retention. Chromium used a canvas stream and simulated driver responses, not physical phones.

Optional local browser check: install Playwright for Python and Chromium, set `CHROMIUM_FOR_TEST` to its executable if not discoverable on PATH, then run `python scripts/test-rate-grace-browser.py`. To reproduce the stall, point `LUMA_DIST` at the previous build's static files and pass `--baseline`. The script intercepts its mock origin, never requests a real camera and writes test evidence to a temporary directory.
