# A monochrome ROI can cancel common light, not every brightness change

Compare the dedicated monochrome receive path from v54 (`ack-focus-1`; public app commit [c7c4858](https://github.com/hoonex/lumalink/tree/c7c48589183768268f077669b5498e2193a1a3b5/dist)). No change to signal emission, decoder gates, channel allocation, application, or production code. This is a synthetic mechanism test, not a device or range result.

Three collectors see the same jittered 160×120 luminance frames. The production `OpticalTracker.frame` uses its normal 6-pixel lattice with the caller-selected region centered on (73,49), and receives luma only to isolate monochrome. The second arm is the unchanged `LightChannel` at that same exact lattice point, using its normal 3×3 mean. The third uses the same channel at the same point but subtracts the median of 32 fixed ring pixels, sampled every two pixels along an 8-pixel-radius square perimeter. No location is detected, tracked, substituted, or searched by the third collector. Its single ROI assumes someone has already correctly localized it. There is no color or glow analysis, native camera input, worker queue, auto stabilization, frame clipping model beyond sampled luminance saturation, shadow texture or callbacks. Adds no new hypothesis per pixel; positive evidence here does not warrant a production branch.

Frames are nominally 24 FPS with deterministic interval variation ±4.2 ms. Each case uses six preset phases; use the real production `monoCells` for a single whole source pass with exact payload and exact tag checked on each decoded event. Each collector uses an unchanged envelope, sync, pulse-width, checksum, and tag generation path; only differential brightness input is new. Spatial layout: 7×7 source with +55 luma, or +19 in the weak case; frame-wide steps 20–157 or a smooth 72-unit ramp. Foreground and ring-only shadows/decoy pulses are deliberately different models. A production ACK still needs the exact tag, not just valid bytes. The different-tag control is a valid optical packet and not a false exact confirmation.

| Fixture | Stock exact | Exact probe, raw | Exact probe, differential |
| --- | ---: | ---: | ---: |
| Clear stationary | 6/6 | 6/6 | 6/6 |
| Smooth common ramp | 0/6 | 0/6 | 6/6 |
| Common steps | 0/6 | 0/6 | 6/6 |
| Common steps + distant valid-tag clutter | 0/6 | 0/6 | 6/6 |
| Common steps + one ring wedge dominated | 0/6 | 0/6 | 6/6 |
| Common steps + six-byte synthetic Korean payload | 0/6 | 0/6 | 6/6 |
| Periodic clipping, locally varying light only | 0/6 each | 0/6 each | 0/6 each |
| Blank or distant unrelated source only | 0/6 each | 0/6 each | 0/6 each |
| Same-location different valid tag | 0/6 target | 0/6 target | 0/6 target; 6 different tags |

The second frozen suite adds the same common steps with time-varying spatial gradient and target-only sinusoid. Small ±6 residual variation plus spatial gradient, with or without a brief 2×−2 pixel offset, returned 6/6 differential versus 0/6 raw and stock. A ±18 or ±34 residual on the source, majority-ring shadow, or weak +19 source with residual variation yielded 0/6 for all three collectors. Neither the ring-shadow-only negative nor wide neighboring decoy without target delivered an exact or different message. The tiny offset stays inside the fixed 3×3 core of the 7×7 source, so this is not evidence of tracking.

All seven successful receipt families had completion at about 32 seconds from source start, with identical per-seed timings in the clean case (32.007–32.033 s) and no changed signaling. The six-byte data branch verified at 54.886–54.925 s in the differential path only. Across 342 collector trials (19×6×3) there were no unexpected payloads or tags. A deliberately emitted, valid different receipt was decoded six times only at its chosen ROI and was not counted as a match. The study cannot estimate false positives in the field. Among the deliberately selected 19 families, target-exact totals are 6 stock, 6 raw, and 48 differential; these are not typical-case success rates.

**Hold.** The subtraction is promising only for a correctly localized source under genuinely common brightness movement. It is ineffective with clipping, dominant ring occlusion, a strong local gradient on the target, and weak pulses; it intentionally does not suppress a valid competitor occupying the same region. Keep exact ACK tag comparison and do not deploy a generalized rejection/subtraction path from these fixtures. Next meaningful evidence would be paired third-device captured frame arrays with preserved timestamps and no user content, or a pre-registered synthetic follow-up isolating gradual ROI displacement and phase with bounded extra work only.

Reproduce with Node, from a checkout containing matching production `dist/` files:

```sh
# qa is the directory holding the three scripts here.
LUMA_SOURCE_DIR=dist node "$qa/paired.cjs" > /tmp/mono-common.jsonl
LUMA_SOURCE_DIR=dist node "$qa/holdout.cjs" > /tmp/mono-gradient.jsonl
node "$qa/summarize.cjs" /tmp/mono-common.jsonl /tmp/mono-gradient.jsonl
```

No external or private footage was used. `frozen.sha256` and `holdout.sha256` are pre-run source hashes. The second suite was deliberately created after the first, without tuning the differential sampling rule; its additional families are a mechanism probe, not a random field holdout.
