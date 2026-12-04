# Copy a reception snapshot without stopping the camera

While receiving a message, open **Reception settings → Copy current diagnostics** (Korean: **수신 설정 · 진단 → 현재 진단 복사**). The button stays inside the collapsed diagnostics section by default. It copies the receiver's current counters and furthest validated stage without finishing the attempt or pausing camera capture. If clipboard access is denied, the same text is selected in a read-only field above the sticky action bar. Screens receiving a confirmation signal, sending, or waiting for permission do not show this action. The existing finished-attempt report is unchanged.

The copied snapshot reports only session-local elapsed time and stage measurements, sampled/decoded frame counts, browser timing and queue summaries, focus scope, and the best incomplete verified byte count if available. It does not include the message, acknowledgement tag, footage, camera pixels, or device identifiers. These measurements do not establish physical camera FPS or signal range. Only a user click attempts to write to the local clipboard; nothing is uploaded.

## Mock-browser verification

At 320 px in Korean and 1280 px in English, Chromium received frames from a canvas stream. Opening the collapsed settings revealed the button. The report showed the simulated verified partial count and packet stage, did not contain the deliberately injected private fixture fields, left the capture live and the analyzed counter increasing, and did not set a final outcome. Denied clipboard access kept the selected fallback above the action bar. A late failed clipboard operation from an older attempt could not reset the newer one. A deliberately stopped attempt still copied its own finished outcome. This is a UI/browser integration test, not a two-phone optical test.

Run `node tests/attempt-log.cjs` or, with Python Playwright and Chromium installed, `python scripts/test-live-report-browser.py` (one-time Chromium discovery can be overridden with `CHROMIUM_FOR_TEST`). The browser run injects a mock camera, clipboard and partial report; no packet or optical behavior was changed.
