# Camera startup and static-cast checks

## Startup disconnect handling

A receive or receipt camera can end while frame-rate setup, video startup, wake-lock acquisition or continuous autofocus is pending. The receiver now installs a serial-guarded disconnect listener as soon as the track is exposed and checks for an already-ended track. It leaves the attempt immediately and does not arm the decoder on a dead camera. Existing retry and receipt behavior is preserved. No change to transmission, optical thresholds, or the two-region format.

`node tests/startup-ended.cjs` models six disconnect points in both listen modes. The old code handled just the two late-disconnect controls (2/12); the fixed code passes all 12. The receipt checks include keeping the same packet tag, restoring focus and releasing a late wake lock. This is a deterministic app harness, not an observation of a device-specific occurrence rate.

## Stationary color cast: experimental, held

An offline feasibility run compared the existing weak-light reader with the same reader receiving positive RGB residuals over a ten-frame per-pixel lower envelope. No detection thresholds changed. Across eight paired seeds per scenario:

| Synthetic condition | Baseline exact | Residual exact |
| --- | ---: | ---: |
| Clean | 8/8 | 8/8 |
| Stationary flat cast | 0/8 | 8/8 |
| Stationary textured cast | 0/8 | 8/8 |
| Moving texture | 0/8 | 0/8 |
| Source already on at startup | 0/8 | 0/8 |

All 24 negative sequences had no hints or false final messages in either arm. The candidate did not recover moving scenes or the already-lit frame case, so it is not deployed. These are synthetic results, not measured range or phone compatibility.

## Optional continuous autofocus

Continuous autofocus is best-effort. A supporting camera normally settles the request before scanning starts; if it does not settle, JavaScript stops waiting after a 750 ms grace window once the browser can run the timer. Stopping the attempt also releases the wait. This does not cancel the camera driver's active request or bound permission prompts, frame-rate constraints, the wake-lock request, or the end-to-end time to first frame.

`node tests/focus-startup.cjs` uses a deterministic clock and a mock camera in both receive modes. The former path passed 8/14 cases; the bounded path passed 14/14, including late rejection and cancellation before the grace deadline. This is a stress test, not evidence of real-handset autofocus delays.

## Optional screen wake lock: wake-nonblock-1

The camera can be ready while the browser's optional request to keep the screen on remains pending. Start the ordinary receive/receipt scan without waiting for that request; keep the existing handling for unsupported APIs, rejections and late grants. A late grant for a stopped attempt is released. Scope is receive and receipt listening only: sender behavior, camera permission, camera rate, focus grace and optical timings are unchanged. If the browser does not grant wake lock, its ordinary screen-lock behavior still applies.

Validation: the same deterministic camera-ended suite passed 10/14 on focus-grace-1 and 14/14 with this change. Both receive and receipt modes cover disconnect while wake lock is pending, late grant released once, and late rejection without another scan. The 36 standard test scripts passed. In Chromium with a 30 fps canvas camera and an intentionally unresolved wake-lock request, the page entered “Searching for pulses” and could pause. These tests show receiver startup behavior, not actual device wake-lock delays, reception distance, or physical transfer performance.

### Held: frame-rate constraint during startup

An exact-source mock shows the supplemental frame-rate constraint can remain pending after camera permission and before video playback. This differs from wake lock: successful [Media Capture and Streams `applyConstraints`](https://www.w3.org/TR/mediacapture-streams/#dfn-applyconstraints) replaces the constraint set, and a late frame-rate update can change the camera stream while a packet is being read. No change is shipped for this path. Before changing Auto or the explicit presets, verify that the effective frame rate and geometry are preserved and that a cadence or frame-boundary change cannot produce a wrong decode, discard useful verified parts, or affect receipt validation. No physical device stall was observed.

#### Synthetic cadence and framing transition

Run `node scripts/test-camera-transition.cjs` from the repository root (eight paired seeds per case; use `LUMA_SCENARIO=payload` for one case). The same receiver reads one standard four-color packet containing a short UTF-8 message. Model a 30→60 fps camera transition alone, or combine it with a 150 ms frame gap, 6 px horizontal and −3 px vertical source motion, and a 7→5 px light footprint on a 56×42 analysis grid. Positions are intentionally synthetic, not measured device behavior. No transmitter settings change.

| Transition from onset | Camera-rate change alone | Combined gap and reframing |
| --- | ---: | ---: |
| None | 8/8 baseline | n/a |
| 280 ms before onset | not tested | 8/8 |
| 410 ms into preamble | 8/8 | 8/8 |
| 3,060 ms into data | 8/8 | 5/8 |

In the combined data case, the three misses acquired packet lock but did not produce a valid output within the single pass. The five successful decodes took 17.60–17.68 s from fixture start (including about 0.45–0.57 s before transmission), versus 14.06–14.19 s for all eight baseline samples. There were no incorrect outputs; the no-transmission control produced none across eight seeds. The gap and framing changes were combined, so this test cannot isolate their individual contribution. Neither receipts nor the long multi-part case are covered here.

One composed startup constraint request can preserve existing track settings in an API mock, but a JavaScript timeout cannot cancel a still-pending request. An actual late change could still occur during a packet. The decoder test shows a reason not to enable that behavior without further checks; it does not show how often physical cameras reconfigure, or that a frame-rate change by itself causes misses. Camera startup logic and FPS options remain unchanged.

#### Separate the incoming frame gap from the shift in the light

The follow-up `node scripts/test-camera-transition-factors.cjs` uses eight paired deterministic seeds with the same rate-switch time, background, jitter, and per-frame noise stream. In the gap cases the same source frames are generated but not submitted. The gap starts 3,060 ms into transmission; the actual interval between the last and next usable camera samples is measured, not assumed. The geometry factor combines a centroid shift and smaller footprint and does not separate those two changes.

| Synthetic data case | Exact messages | Incorrect messages |
| --- | ---: | ---: |
| Unchanged reference | 8/8 | 0 |
| 30→60 fps only | 8/8 | 0 |
| 30→60 fps and gap only | 8/8 | 0 |
| 30→60 fps and geometry only | 6/8 | 0 |
| 30→60 fps with both | 5/8 | 0 |

The gap alone delayed recovery locally but did not prevent exact output in these eight paired runs. With the shift and smaller footprint, two runs reached packet lock and failed to decode, even though no camera frames were intentionally skipped. This justifies prioritizing decoder reacquisition under changing framing before changing live camera rate. It does not prove that crop changes caused a user's failure or quantify a real phone's range. No transmitted cadence or production setting was changed.

At the transition, camera sample gaps actually measured 159–201 ms when frames were omitted and 30–36 ms without omitted frames. The gap-only arm added 3.51–3.53 s of decode time versus its corresponding rate-only run. Three no-transmission controls (24 trials total) had no output. All numbers here are synthetic, not device measurements.

#### Bridge one short jump after four-color packet lock

After separating the geometry factors, the same eight v49 seeds produced the same misses and recovery times from the position shift alone as from shift plus a smaller footprint. Shrinking 7→5 pixels without shifting kept 8/8 correct, with or without the gap. No incorrect output occurred in these 32 follow-up signal trials.

The candidate applies only after synchronization when there is no ordinary match. It follows at most one new, nearby, changing and sufficiently strong blob compatible with the tracked source size; competing candidates outside the ordinary gate cancel the bridge. The normal search region and packet integrity checks are unchanged. It does not invent an early lock, change sender settings, infer phone distance, or alter monochrome or flashlight modulation.

| Synthetic case | Before | With the short bridge |
| --- | ---: | ---: |
| Unchanged reference | 8/8 | 8/8 |
| Original geometry jump without sample gap | 6/8 | 8/8 |
| Original geometry jump with sample gap | 5/8 | 8/8 |
| Alternate westward jump | 1/4 | 2/4 |
| Alternate downward jump | 2/4 | 4/4 |
| Smaller, dimmer signal with ambient changes | 4/4 | 4/4 |

No incorrect message in these comparisons; both no-transmission controls produced zero output. Run `LUMA_HOLDOUT=1 LUMA_RUNS=4 node scripts/test-camera-transition-factors.cjs` for the alternate directions, small signal and nearby ambient control. `node tests/payload-jump.cjs` locks in the three previously missed paired seeds for the original combined condition. Pixel footprint and timing are fixture inputs, not handset measurements.

### Apply the receiver's FPS preference on its next camera start

Previously, the FPS selector was reachable only in live diagnostics. Rapid changes could issue successive constraints on the same camera while the receiver was reading a packet; the app kept the same decoder attempt. That behavior was reproducible with a deferred mock, not established as a field failure or a concurrent driver operation.

The existing selector is now available next to the camera choice before listening and while stopped, with a short explanation when disabled. It sets a preference for the next start or resume. Starting snapshots the preference once. The active track is never changed by the selector. Auto and explicit rates, front/rear fallback, permission handling, diagnostics, previously verified parts, and receipt tagging are unchanged. The earlier unbounded startup adjustment remains a distinct issue; this change only prevents settings changes from a live selector. It does not promise a given frame rate or change the transmitter.

Validation: all 38 standard scripts, including localized `tests/fps-preference.cjs`, passed. An eight-case Chromium matrix tested Korean and English, 320 and 390 px, and normal reception and receipt listening, with a mocked camera. Native keyboard navigation could choose FPS before starting and after pausing/stopping, skipped the disabled control while listening, and the next requested FPS matched the new choice. No horizontal overflow, active track mutation, or receipt-focus/tag regression in those cases. Hardware effects and transfer speed are unverified.

### Restore keyboard focus after a camera disconnect

A disconnected camera correctly stopped the receive attempt, but a focused preview or diagnostics control disappeared and left the keyboard at the page body. When an unexpected camera-end event hides one of those controls in a visible document, focus now moves to the available retry action: Resume/Receive again or Listen for receipt. Focus elsewhere, manual pause/stopping, background behavior, stored verified parts, and receipt tags are left alone. Camera rates, permissions and the optical path do not change.

Headless Chromium with a canvas-backed mock camera reproduced the misplaced focus in four of ten targeted placements. The exact patched app restored all four and retained the other six, the same receipt tag, and one track stop. The deterministic `tests/startup-ended.cjs` suite also covers opening stages, inactive targets, ordinary stop, and resuming with a fresh track. These are simulated disruptions, not measured hardware disconnects.
