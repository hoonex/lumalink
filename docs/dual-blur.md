# Two-zone: blur versus spatial acquisition

This simulated experiment extends the hard-edge, grid-alignment trials in
`tests/dual-separation.cjs`. It used the live version's unmodified `dist` files,
build label `ended-focus-1` (v52; SHA-256 of dual.js:
`bf630e066ccee03622acdef37b62b972de04e101c9e4687600a92107a7521f29`).
No behavior, wire format, pulse timing, baseline luminance or transmission area
was changed.

Reproduce with `node scripts/test-dual-blur.cjs > results.json`.
The toy screen is a rotated rectangle (width 12, 16, 20, 24, 32 px; height
0.66×width) sampled at 160×120. The camera input applies an isotropic Gaussian
point spread (sigma from 0, 1, 2, 3, 4, 6, 8 projected pixel units, clipped only by
negligible far support and quantized at 8 bits). Background/neutral/bit luminance
is 22/115/(210 vs 30). The waveform is the production encoding of ASCII
`abc` with a fixed four-byte tag. Each row uses three deterministic paired
roll / x,y positions / initial phases (0° / 77,56 / 607 ms; 15° / 79,58 /
617 ms; 33° / 77.3,57.8 / 629 ms) with mean 24 FPS, patterned ±2 ms arrival
jitter and one send. Contrast, optical symmetry and blur on static clean
frames are modeled, not real moving cameras, gain changes, rolling shutter,
focus/exposure hardware, glare, video compression, obstructions or adaptive
crop behavior.

Compare the existing tracker with a deliberately privileged reference: give
the same unchanged `DualLane` the two quarter-width pixels at the known
rotated rectangle midline. The latter knows the target geometry from the
simulator; it is an observability diagnostic, not an implementable receiver
or absolute performance bound. The public tracker can use standard and
neutral-follow lanes. Acceptance requires complete payload equality, exact
tag, matching total and zero offset; separately count each wrong packet.

| Width | Blur sigma | Stock exact | Known two-pixel probe exact | Finding |
|---:|---:|---:|---:|---|
| 12 | 0 | 2 / 3 | 3 / 3 | One case had two directions on 264 edges but no permitted spacing; stock samples every ~5 px with minimum pair gap 2 cells. |
| 12 | 3 | 3 / 3 | 3 / 3 | In this fixture modest blur spreads edges just enough to make a permitted pair. |
| 12 | 4 | 1 / 3 | 3 / 3 | Two cases miss the acquisition delta gate with opposite edge maxima 18.4 and 18.6 against 20. |
| 12 | 6 | 0 / 3 | 0 / 3 | Both paths miss; measured known-probe bit-level difference only 11–14/255. |
| 16 | 4 | 3 / 3 | 3 / 3 | Full recovery for all three conditions at this blur. |
| 16 | 6 | 0 / 3 | 3 / 3 | Known-point difference 28–32/255, stock strongest paired signed temporal change 15.0–16.2 after its common-light correction, below its mandatory 20. No lane opens. |
| 16 | 8 | 0 / 3 | 0 / 3 | Known-point difference only 11–14/255; this does not prove all spatial information gone. |
| 20 | 8 | 0 / 3 | 3 / 3 | No stock lane; known-point difference 24–26/255. |
| 24 | 8 | 3 / 3 | 3 / 3 | Stock passed this heavier blur at the larger footprint; not a distance claim. |

Overall 85/105 stock positive fixtures pass vs 96/105 with the privileged
probe, with identical timing for shared successes (23.893–23.925 seconds
after the send starts, arithmetic precision greater than practical timing
accuracy). All 48 separate controls (one geometric side only or both sides
modulated identically so that no spatial sign inversion exists) produced no
accepted packet in either arm. No incorrect packet was emitted across all
153 scene fixtures. Negative one-zone and co-modulated controls are not
adversarial testing against deliberately encoded impostors.

Two failure mechanisms are visible: the coarse spatial grid can miss a pair
that exists, or the contrast at both known probes can already be too small
for the unchanged lane. Do not reduce global pair/edge verification
thresholds based on this test. A targeted next experiment is to compare the
existing detail crop against the whole-frame tracker for a *previously
localized* two-zone target retreating from a fixed optical operating point,
measure recoveries and acquisition cost, and test the same change against
nearby reflections and unrelated opposite-moving lights. If the input is
already severely defocused, cropping cannot restore lost spatial contrast.
