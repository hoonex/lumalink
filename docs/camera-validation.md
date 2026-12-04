# Camera field validation

Version 25 keeps the existing screen-pulse wire format and standard send cadence. Default transmission requires no mode or speed choice. Alternatives are opt-in, since the receiver cannot infer that a sender's colors are washed out and change the remote sender on its own.

## Reproduced hazards

- At 30 FPS with 40 ms of simulated decoder work per frame, rejecting every frame while busy analyzed about half of observed frames. Keeping the latest pending frame processed more frames without accumulating delay. The improvement is not equivalent to a higher decode success rate; one simulated seed required parity and finished later.
- The native video callback's media time is used for edges. A repeat callback is rejected; fallback polling still deduplicates the images. A frame observed by the page is not necessarily one analyzed by the detailed worker.
- A stalled or ended video capture is distinguished from an optical signal the software simply cannot read. A report after the attempt distinguishes gaps reported by the video callbacks from frame replacements by the worker buffer. It does not contain video, message contents, or device identifiers.

## Reproduce the matrix

Run `node tests/field-matrix.cjs`. To compare against version 24, export the `dist` contents of commit `7c624423b99e14bd7dbd23c04e42bc0879506e48` to a separate directory and set `LUMA_BASELINE` to it. `LUMA_RUNS` controls deterministic seeds. Each trial simulates one transmission, with stationary or moving light, varying exposure and timing, reflections/clipping, distracting pulses, and different processing budgets as specified by the selected scenario. The worker service time in the matrix is simulated, not measured on a handset. Pixel footprints are not distance measurements.

In a separate browser check, a synthetic camera MediaStream carrying the existing protocol read the exact test message. Explicitly ending the test track showed the camera-disconnected state and allowed copying the report. This checks browser integration, not the camera optics.

## Remaining limits

- The archived screen recording reproduced signal cadence without message recovery in the independent full-camera-view replay in this pass. The recording is compressed UI output, not raw camera input, and includes drawn overlays; it is not a replacement for repeatable hardware tests.
- An all-white clipped signal has no recoverable hue in the captured frames. In the test it reached no header and did not decode. Try monochrome or reposition/reduce brightness. Long occlusion also failed with no wrong result. More buffer capacity cannot recover data that never reaches the camera.
- For physical verification use the receiver first, then send the same short message once; hold the devices in the same positions and wait one sender pass before comparing. Record exact output, furthest stage, elapsed time and diagnostics from the receiver. Repeat with only one dimension changed, starting with lighting or framing. No supported physical distance, success rate, or minimum camera FPS is asserted.

## Version 26 follow-up: recover residual color

The same archived 48-second capture now passes a full automatic replay with no manual region selection. The additional local-patch search uses a common pulse validation path and small averaged regions instead of relying on a saturated center or an entire coarse cell. Matching the original UTF-8 payload is tested by its digest, not by feeding any expected symbols into the decoder. On the original presentation timestamps recovery was at 36.495 seconds; a 30 FPS copy recovered at 36.5 seconds. This does not establish performance on two live devices or when the entire pulse has no visible color.

To test the archived footage privately, crop the receiver camera-preview viewport (456×612 at x=312, y=332 on the 1080×2340 recording) without masking its overlays. Export RGBA at 160×120 and use source timestamps or constant-rate timestamps consistent with the export. Run `node tests/replay-optical.cjs <RGBA> <ffprobe frame-timestamp JSON or FPS> [expected SHA-256]`. Do not commit the recording or decoded content.

## range-1: multipart and small signals
- Kept the original short-message timing and the wire format. `안녕하세요` is 15 UTF-8 bytes, so it has two independently checked chunks; the first complete transmit pass is nominally 44.12 seconds. Alternating longer passes use 165 ms on and 175 ms off on even retries for messages above 8 bytes. Timing is not evidence of the probability of completing a field transfer.
- The clipped-light receiver now also applies the existing timed erasure check, in parallel with its older decoder. It must see an aligned strong preamble, mark at most four missing byte positions, and pass the packet check. If it cannot, the normal decoder and retries still run.
- Tapping a distant light reads a crop directly from the native video separately from the unchanged full-frame capture pipeline. A dense, small-patch reader handles the crop; boxes remain registered to the full preview. Digitally enlarging the original downscaled stream would not recover the original detail. Neither the transmitter's blink area nor flash speeds on clean first passes changed.
- `node tests/range.cjs`: clean and interrupted two-part text, retained first chunk, recovery on repeat, original three-byte behavior, edge crop bounds and a small native target with and without detail sampling. Deterministic image samples are not distance measurements. Phone-to-phone results for this version are unverified.

## focus-1: wide acquisition + shadow detail lane
- The full-frame color, monochrome and dual readers keep running. A parallel crop of the original video acquires only after distinct, nearby, temporally plausible pulses. It steps down in stages, holds the crop's scale during a local lock, and widens or returns to whole-frame search after loss. For two-zone hints the crop keeps both halves and movement padding. Tap still overrides the initial focus point; Automatic returns to the automatic detector.
- The supplementary crop is bounded to roughly one read per 28 ms instead of following every high-rate video frame. It uses nearby cadence as continuity evidence only after a wide lane acquisition. A native crop smaller than the 160×120 analysis buffer is not used. The capture overlay and report show the stages; no video is stored.
- A dual receiver now retains time slots across missing pulses, reconstructs up to four known byte erasures with the existing Reed–Solomon parity, and checks packet CRC before accepting. Wire protocol and transmit region/timing are unchanged. The reply screen labels its estimate as the separate receipt estimate.
- `tests/focus.cjs` covers unique evidence, staged scale, hold/widen/reacquire, dual-pair margin, edge bounds, and a synthetic already-acquired source receding before a following packet. The detail lane recovered exact bytes in the latter; the wide lane did not. A 5-pixel source with simultaneous motion and size change from a cold start remains a known difficult case, not a distance guarantee.
- `tests/dual-erasure.cjs` reconstructs 3 byte erasures over two chunks at a jittered 24 FPS in simulation (baseline did not receive), and verifies neither excess damage nor invalid temporal input produces false text. Tested across mirrored capture; phone-to-phone results for this version are unverified.
- Managed Chrome preview, 30 FPS canvas as a camera stand-in: automatic tracking appeared, short two-zone payload `1` was delivered after two deliberately omitted pulses (the UI reported `누락 복구 2 B`), and the reply estimate explicitly said it was for the receipt. This is an application integration run, not physical camera/distance evidence.

## lens-1: camera choice and realistic field simulation
- The receiver offers rear/front before starting and during capture. Switching stops the old camera, opens the selected one, and restores verified message chunks on the fresh decoder. The chosen preference is retained locally. Try exact facing first; if the chosen direction is unavailable, use ideal and report unknown/different facing rather than mislabel the feed. Torch sending keeps its previous rear-camera request.
- On Chrome's mocked 640×480 camera stream, rear received 8/15 bytes of `안녕하세요`; switching to front stopped the old track and the new stream still displayed verified 8/15. Hardware availability and browser-reported facing on the user's phone are not asserted.
- Field-like Chrome input on focus-1 varied screen footprint, perspective/motion, ambient/exposure and frame delivery. At 68 camera pixels, one run verified only the first 8 bytes (32 deliberately skipped capture frames, plus two absent whole signal slots); another run recovered the complete text with 5 repaired bytes and 32 deliberate frame skips. The second run used a longer test timeline with a retry scheduled, but this observation alone does not establish which pass succeeded or a success-rate estimate. A harder 20-pixel 24 FPS run with 26 deliberate frame skips and two omitted slots achieved no verified chunks. A wider 112-pixel 24 FPS dual-zone short test recovered `1` (4 reported repaired bytes, 16 deliberate frame skips plus two omitted slots). These footprints are not physical distances.
- Decoder-level reproduction: a single bright frame followed by dark at 30 FPS measures about 33ms and falls below Glow (38ms) and Dual (36ms) noise thresholds. One missing onset in an otherwise regular 220ms preamble prevents the legacy timed recovery lane from acquiring. Do not generalize these examples to a specific device without optical/timestamp traces.

## timing-1
- Did not change the waveform, screen brightness, torch pacing, or the established fast receiver. Brief high-contrast observations are only offered to the timed reader after a trusted preamble and within ±22% of the predicted slot. Reed–Solomon and CRC still gate delivery.
- Repeat `node tests/soft-pulse.cjs` to reproduce one-bright-frame-per-symbol cases for screen color and dual-zone. Combined short pulses and deliberate erasures pass; invalid, off-slot, preamble-free and clipped achromatic controls fail cleanly.

## sync-2
- The receive paths can reconstruct one missing **interior** strong-preamble observation provided observed symbols, polarity, both boundary observations, and an unambiguous two-period gap match. The existing exact acquisition paths and waveform stay intact; packets admitted through the incomplete-preamble path require Reed–Solomon and CRC verification.
- Compare `node tests/preamble-hole.cjs` against the previous tree with `LUMA_SOURCE_DIR` and `LUMA_OBSERVE=1`. Four formerly failing synthetic cases with one missing start pulse plus two body losses recovered; six preamble-only negative controls did not acquire the timed lane.

## trace-1: distinguish sparse browser frames from analysis backpressure
- Receive diagnostics now report timestamp sources (native callback, polling), repeated or invalid raw timestamps, gaps over two seconds, and recent frame interval p50/p95/max. They also report preparation, decoder work and decoder queue wait separately. No frame pixels, per-frame timeline, or message data is logged or uploaded.
- The gap statistics use the browser's raw video media time before any decoder-side normalization. A long browser-observed gap is not proof that the physical camera failed to capture a frame. Browser scheduling, callback delivery and preview timing can all contribute. High preparation or queue p95 identifies work in the app's path, not camera hardware FPS.
- The window uses the last 256 valid observations for each percentile; attempt counters continue to accumulate. Long gaps over 2 s have their own counter instead of dominating the ordinary interval estimate. Timing collection does not change the decoder input, flash settings, or the optical protocol.
- Chromium simulated input: every fifth interval was deliberately prolonged from approximately 32 ms to 132 ms. The real app report showed 72 observed/72 analyzed frames, gap p50 32 ms and p95/max 132 ms, preparation p95 6 ms, decode p95 5 ms, queue p95 0 ms. This verifies diagnosis separation, not phone performance.
- Public field procedure: [two-phone test card](field-test-card.md).

## range-2: weak lights, moving two-zone support and receiver load
- A second four-color path examines the strongest chroma per 8×8 analysis tile for a temporal pilot. Before trying a payload it requires co-location of the start evidence; thereafter it samples within a bounded moving neighborhood that can cross a tile edge. Candidate acceptance requires strong Reed–Solomon parity and CRC. The ordinary path's threshold is unchanged.
- Two-zone decoding has an additional bounded tracking path. During the neutral intervals it follows a bright region with two distinct interiors; pulses are still checked for opposing changes and decoded by the same verification logic. A single bright region does not become a second information source.
- Partials are retained in up to three tag/length assemblies. Receiving a different tag no longer destroys earlier verified parts. Repeats with no new bytes do not refresh the verified-progress timeout, and conflicting overlaps cannot overwrite verified values. Resuming restores one partial as before. This does not add a new whole-message checksum to the current wire format.
- The tracker defers ambient sampling and reader allocation until a candidate can actually be matched or retained. Before introducing new optical lanes, this optimization alone preserved 4,770 exact frame results/debug/checkpoints in independent synthetic trials. In three Node texture workloads, full receiver p95 ranged 9.70–16.30 ms before and 7.53–9.09 ms after; no claim about phone speed, heat, or battery.
- `node tests/weak-pilot.cjs`: weak moving 2×2 analysis-pixel source, raw channel lift up to 14/255, baseline vs complete weak-reader pipeline. Weak stationary 0/3→3/3, weak with position weave, brightness change and two missing slots 0/3→3/3. Dark/white-only and split-location controls do not output text.
- Chromium, canvas as camera stand-in: an 8×8-pixel spot in a 640×480 input with 4px movement and two missed slots returned the exact test text `빛`; a separate moving dual-zone treatment returned `abc`. The test input is not physical lighting or device capture.
- `node scripts/stress-optical.cjs`: matching tests vary cadence gaps, clipping, motion, reflections and smaller footprints. Add `LUMA_FULL=1 LUMA_MODE=4-color` to include the additional weak color path in stress controls. Distances are not inferred from analysis pixel count. `node scripts/track-equivalence.cjs <baseline-dist> <candidate-dist>` isolates geometry/processing equivalence.
- Same 78 seeded synthetic trials as the previous build: no case had fewer exact results, no wrong accepted message. Moving dual geometry improved 0/3→2/3, moderate compound conditions 1/3→3/3, severe compound 0/3→1/3, moving reflection 1/3→3/3. The 18 additional full four-color path trials also produced no wrong messages. One previously supplied compressed camera-preview recording still decoded the expected digest at 36.495 seconds. The clip and digest expectation are not bundled.

## meter-1: browser diagnostics do not estimate the sensor FPS

- Browser presented FPS uses the count and presentation timestamp from the same video-frame callback stream. Callback-gap counts describe compositor submissions not individually seen by the callback code. They do not describe camera sensor drops. Polling is never used to fill that counter.
- Configured FPS is the track's last setting, sampled FPS is the page's accepted-frame rate, and analysis FPS is the rate at which the decoder reports processing. Long sleeps and reset/wrap boundaries are excluded from compositor gap counts. If no valid pair was observed, the report says `n/a`.
- The worker-buffer discard count covers replaced, expired, or reset pending frames, not compositor gaps. Gaps and app discards are not added together. Switching the camera or restarting starts a fresh report even if verified bytes carry over. No camera pixels or message data are included.
- `node tests/capture.cjs` exercises distinct presentation and sample rates, polling/source-counter differences, clock resets, counter wrap, duplicate callbacks and stale windows. `node tests/attempt-log.cjs` and `node tests/frame-health.cjs` exercise report labels, missing intervals, processing percentiles and privacy properties. These are scripted checks, not measurements of phone cameras. The optical path, sender timing and packet format are unchanged.

## guide-1: distinguish receipts, data messages, and stalled frames

- Receipt mode never displays incoming data-message byte counts or data progress. A receipt must contain the complete tag of the sent message. A different valid receipt produces a short visible warning; unrelated data is ignored.
- When foreground sampling stalls, a single camera-frame message replaces the live guidance while preserving already verified progress. A new sample restores the usual guidance. This state does not establish a failing camera sensor. Pause and resume guide text distinguishes preserved data from a fresh attempt.
- `node tests/reception-guide.cjs` runs the production render functions with a stub DOM in Korean and English. It covers complete and incomplete receipt tags, unrelated data, expiry of the warning, stalls, restored progress and manual area selection. Optical timing and decoding rules are unchanged; these are not two-phone tests.

## view-1: show which part of the preview is analyzed

- The status and camera overlay distinguish full frame, an available detail crop, a widening detail crop, a selected area and a widening selected area. An internal focus target without an available native crop is still labeled full frame. The return-to-auto button only appears when a manual area is active.
- No camera constraint, crop geometry, transmitter or decoder was changed. This is a feedback change, not a distance gain. `node tests/reception-guide.cjs` and `node tests/capture.cjs` cover the render and unavailable-crop cases.

## quiet-1: reduce visual clutter around screen transmission

- During active screen transmission or screen receipts the surrounding page is neutral and static. The navigation is visually hidden without collapsing its layout; the animated progress strip is hidden visually and the stop control remains available. Editing and receiving keep the normal palette and navigation. Hardware torch behavior is unchanged.
- Matched Chromium windows at 320×660 and 390×660 CSS pixels showed identical emitter coordinates and dimensions before and after, with no horizontal overflow and the same stop button size and position. A desktop check exercised standard and dual modes, the dual neutral separator/halves, and restoration on stop.
- Screen colors, pulse durations, the dual strip and emitting area were not changed. The browser checks establish a quieter surrounding UI, not increased range or success on a camera.

## quiet-2: static first-pass cue

During screen transmission the existing status changes once to “First pass sent · repeating” after the last pulse of the first complete pass is turned off. The cue means the sender finished emitting that pass, not that the other device received it. There is no progress animation, no change to emitter geometry, and no change to pulse or checksum code. The screen receipt and torch modes do not show this cue.

## receipt-2: keep the sent message when receipt camera setup is canceled

- You can cancel receipt listening while the camera opens or returns a permission error, then retry without resending. Cancellation preserves the existing send tag; stale streams and wake locks are still released. Focus moves from the receipt action to Stop and back for keyboard interaction. Foreground permission errors and ended tracks show distinct headings.
- Copied receiver diagnostics now calculate raw timestamp intervals only between adjacent accepted samples from the same source: native metadata, callback fallback to currentTime, or polling. Zero, rewind, long-gap and source-change observations are reported separately; neither these counters nor the reported FPS measure sensor drops. The frame selection and decoder timestamps do not change.
- `tests/ack-lifecycle.cjs` and `tests/frame-health.cjs` reproduce receipt cancellation, stale asynchronous cleanup and mixed timestamps without physical devices.

## resume-2: check saved parts against the first frame after reopening

- Loading a still-valid partial is deferred until the first actual analysis frame. Its internal expiry is rebased to the new stream clock. Checking the same saved bytes does not start a fresh pause window; newly verified byte coverage still counts as progress. A partial already expired by the first frame is not loaded. The transmitted message, waveform and packet validation are unchanged.
- `node tests/resume-frame-age.cjs` tests expiry and just-before-expiry through the app's worker/local dispatch; `node tests/checkpoint.cjs` and `node tests/worker.cjs` test rebase and append. The combined expiry policy for unrelated concurrent messages is unchanged.
- Synthetic delayed/rebased replay: with a large added media clock offset, exact full replay after a restart changed from 0/27 to 27/27. It is not evidence that physical phones use that clock origin or that range improved.

## worker-2: recover analysis separately from camera capture

- If an in-flight worker request goes at least 2.5 seconds without a response while foreground camera frames continue to arrive, the current receive attempt can fall back once to local analysis. This requires at least eight accepted frames over at least 400 ms of recent continuity. No-frame, hidden, or discontinued observations do not trigger the fallback by themselves. It is a response deadline, not evidence of a worker fault, a slow sensor, or a dropped optical pulse.
- A late callback from the terminated worker cannot update the replacement analyzer or the saved partial. The local analyzer rechecks the saved partial at its first frame, under the same expiry and optical validation rules. No transmitter settings or pulse format changed.
- `node tests/worker-watchdog.cjs` exercises healthy, late, hidden, capture gap, stale generation, and expired-resume cases. Managed Chromium with a synthetic 30 FPS camera and a ready-but-silent worker terminated that worker once and then recovered exact `abc` using the local analyzer. This is not physical camera or handset performance evidence.

## copy-2: short first-pass status at enlarged text

- The English quiet-screen status now says “Pass 1 sent”; this indicates transmission rather than delivery. Korean copy, pulse geometry, and layout rules stay unchanged.
- In Chromium fixtures simulating double text size, the 320/390 CSS-px portrait captions previously had 27.5/18.7 px unavailable below the fixed controls at maximum scroll. The shorter caption made the full text reachable in both. It preserved the first-pass transition's lamp box in all tested sizes, with no horizontal overflow or normal-size geometry change. This was CSS text scaling in a browser fixture, not native phone settings or measured range.

## partial-report-1: keep evidence after pausing

The copyable receive report now retains the largest observed incomplete validated assembly as a paired count and total. It counts the reassembler's verified checkpoints only, not raw bytes currently being read. Previously verified fragments restored after pausing are included, so this field does not measure bytes received anew. No payload, receipt tag, pixels, or checkpoint timestamps are added to the report.

Verified with actual split/CRC-validated test fixtures, malformed and raw-input negatives, restored fragments, same-count/competing totals, and late observations after stop. The standard 36 scripts passed. A Chromium fixture supplied a mock worker checkpoint of 8 of 15 bytes; after Pause, Copy produced the expected count without packet data or tag. This checks the UI and reporting path, not phone-to-phone reception.

At six deterministic seeds per case, the unchanged decoder scored 6/6 indoor, 1/6 under the combined constrained-budget fixture, and 0/6 with either clipping or a long outage. The six no-transmission negatives all detected light activity but decoded no message, illustrating why signal detection is not sender identification. These are simulated pixel footprints and timings, not handset range estimates.

### Live verified-byte feedback

Before this correction, the legacy brightness receiver returned raw header/data byte counts while it was still reading. Live feedback could label those counts as verified before CRC validation. A count now appears as verified only when coupled to a valid assembly total; raw bytes can still be read and never imply a part has passed validation. The receiver logic, thresholds, sender and copied diagnostic report are unchanged. The automatic receiver's synthetic monochrome fixture reproduces the old false display and now leaves it blank while restoring the same message. The damaged/retried screen fixture still shows a verified part and completes. This corrects the progress report, not physical reception.
