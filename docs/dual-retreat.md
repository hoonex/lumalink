# Can a native crop retain a previously located two-zone signal?

This is an offline synthetic follow-up to the fixed-width/blur sweep.
It is not a phone test or a promise of range. **Neither receiver was
changed.** The software camera's native image is 640×480, and Chromium
Canvas uses actual `drawImage` to downsample the whole frame to the
receiver's 160×120 and separately to map the chosen native crop to
160×120. The detail lane never upscales the already-smaller wide input.
The collector counts exact payload **and** tag, total and offset, and
records unrelated outputs. The wide comparison is the dedicated
`DualTracker` result; the second arm keeps that result and adds the existing
`FocusedOpticalReader` result (not its replacement). The production-style
wide glow and weak hints are allowed into the focus controller; consumer
worker queues and actual camera delays are not simulated, and general color /
mono delivery is outside this attribution test.

## Reproduce

Run these commands in [research/dual-retreat](../research/dual-retreat/), or keep `driver.py`, `retreat.js` and `summarize.py` together. Run
`LUMA_SOURCE_DIR=/absolute/path/to/dist CHROMIUM=/path/to/chromium python driver.py > results.jsonl`
(with Python Playwright, and either a Chrome executable or the installed
Playwright Chromium). Then run `python summarize.py`. Set `LUMA_LITERAL=1` for per-frame Canvas rendering as used for the report, or omit it to memoize repeated renders of the same static symbol and crop. Use `LUMA_CASE` to run one named fixture family. The armed version
was `rate-grace-1` with dual.js SHA-256
`bf630e066ccee03622acdef37b62b972de04e101c9e4687600a92107a7521f29`,
focus.js `52506387adbd25ac9f828873bc963150932f268476d2c99d6276bc80789afa46`
and capture.js `d5513b187869259ce9215b39821e2957384045241942e1f28d99264d38df904e`.

The projected screen is a rectangle of height 0.66×width. Scan runs
at 24 FPS with repeating ±2 ms arrival jitter. Three cases pair roll
0/15/33° with centers and arrival phases; the native camera background,
neutral, bright and dark are fixed at Y equivalents 22/115/210/30.
Conditioning sends a valid tagged short message `near` at projected width
64 native px; the later message `abc` has an independent tag. A cold start
holds the smaller geometry from the first frame and omits conditioning.
Changes between packets occur 366 ms before the second begins, with a
native offset of (8,4) px. The mid-slot condition changes width and place
12 slots into transmission to test a non-between-packets variant.
Same-size blur maintains width 64 native px but uses Gaussian sigma 24
native px. Sharp dimensions 48/40/32 native px correspond to nominal
analysis widths 12/10/8 when rendered wide; this conversion is not a
distance measurement. One arm also tests width 48 at sigma 12; one-side-
only and both-sides-same-symbol controls replace the second signal while
retaining the positive conditioning packet where applicable. Geometric
retreat is a controlled step, not a hand-held path.

## Diagnostic: retain the crop but not its previous packet state

The separate `held_driver.py` / `held.js` experiment remembers **only** the
last tracking crop rectangle from the near part of the matched run. It
applies that native rectangle to each later frame and gives a *fresh*,
unmodified `DualTracker` those pixels from the moment of retreat. This
deliberately privileged comparison knows when the retreat occurred, does
not let the rectangle expire or follow a new target, and is not a proposed
live receiver. It has no rectangle in a cold start. Run it with the same
environment and `LUMA_CASE=retreat-10`. Classification of the two original
arms matched the literal noncached browser comparison byte-for-byte across
those six cases.

At sharp projected width 40 native px (~10 whole-frame analysis px;
prior width 64), both the wide and added adaptive-crop decoder were 0/3
after the authentic near packet, and 0/3 under a cold start. In the warm
paired runs the wide layer had decoded the near packet on every run.
The existing adaptive crop reached scale 0.38 but saw no later
continuation hints, widened 0.188–0.210 s into the second transmission,
and had reset 1.146–1.168 s into it. It sampled only 27–28 frames after
that transmission's start. The frozen previous crop was a native
243×182 rectangle in all three cases; the fresh decoder behind that crop
was 3/3 exact in 23.896–23.918 s after the second start, with zero wrong
packets. This positive control shows the signal was recoverable in those
particular available native pixels. It does not establish that extending
the hold timeout is safe or sufficient: a stale crop can follow the wrong
source, and conditions with no previous acquisition cannot use it at all.

## Production comparison matrix

| Condition of later target | Warm wide | Warm wide + detail | Cold wide | Cold wide + detail |
|---|---:|---:|---:|---:|
| 48 native px, sharp | 0/3 | 0/3 | 0/3 | 0/3 |
| 40 native px, sharp | 0/3 | 0/3 | 0/3 | 0/3 |
| 32 native px, sharp | 0/3 | 0/3 | 0/3 | 0/3 |
| Width remains 64 native px, Gaussian sigma 24 native px | 1/3 | 1/3 | 0/3 | 0/3 |
| 48 native px, Gaussian sigma 12 native px | 0/3 | 0/3 | 2/3 | 2/3 |
| Shrink from 64 to 40 native px after 12 slots | 0/3 | 0/3 | — | — |
| 48 native px, both sides same symbol | 0/3 | 0/3 | 0/3 | 0/3 |
| 48 native px, one side only | 0/3 | 0/3 | 0/3 | 0/3 |

The wide lane validated the conditioning message in 24/24 warm scenes.
The second message was recovered in 3/33 positive scenes by whole frame
alone and again in 3/33 with the production detail lane present; detail
added no accepted packet in this fixture matrix. Across 45 scenes, no
wrong output was emitted and none of the 12 negative-control scenes
accepted the target. The three successful wide captures decoded
23.893–23.925 seconds after the target start. Warm and cold sends have
different exact packet phase, so the 2/3 cold vs 0/3 warm in a single
blurred condition is not evidence that warm-up reduces reliability.

The fixed-rectangle diagnostic above diagnoses one concrete
opportunity. Before considering a release, test whether a *bounded,
previously verified and spatially gated* small-crop continuation can
retain an independently plausible dual cadence without changing the
normal wide path or accepting another transmitter: include off-axis
movement, varied gaps and warm packet phases, the same source retreat at
different times in the preamble and payload, no sender, one-zone,
neighboring competing signals, and cold starts. Use additional real
captures separately. Do not blindly prolong all focus, expand the
brightness/area/frequency of transmission, or claim a range gain.

Raw output: [45 frozen comparison scenes](../research/dual-retreat/results.jsonl) and [six crop-retention diagnostic scenes](../research/dual-retreat/held.jsonl).
