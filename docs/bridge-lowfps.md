# Sustained low-rate screen bridge validation, 15:00 KST

v52 baseline here is [the public app source at 5ef3f0f](https://github.com/hoonex/lumalink/tree/5ef3f0fe3709a8732a48c7b83aac72ef36402505/dist): the six receive modules are
byte-identical to the v51 baseline modules used to construct the 14:30 hybrid.
The hybrid is exactly that earlier scratch candidate, not a new variation.
Views, flashes, optical colors/pacing, ordinary gates, receive thresholds,
and checks are unchanged. No phones, camera permissions or user recordings.
No release changes. These synthetic tests don't represent distances.

The case definitions, source snapshots and runner were hashed before any case
output. Same analysis frames and queue semantics in each pair; fixtures never
switch to 60 FPS. Synthetic RGBA uses 56×42 instead of 160×120 and standard
120 ms on / 100 ms off. Active sender jumps from a 7 px to 5 px width
(or 5 px to 3 px in weaker cases) at +3.060 s. Clutter does not encode
valid messages. Each row is eight deterministic synthetic seeds. In every
case rates are computed separately from input and analyzed frame timestamps
over the 2.5 s window bracketing the jump; gap cases naturally have a lower
window average. Rate pairs were asserted identical, not estimated from camera
preferences. A 92 ms service cost creates the queue-only bottleneck. Frame
media timestamp and analysis completion timestamp are both saved; wall times
below are completion timestamps, including startup, rounded to ms.

| Frozen case | Sampled Hz | Analyzed Hz | Baseline exact | Hybrid exact |
| --- | --- | --- | ---: | ---: |
| 15 FPS stationary control | 14.96–15.06 | 14.96–15.06 | 8/8 | 8/8 |
| 15 FPS clear jump | 14.96–15.06 | 14.96–15.06 | 8/8 | 7/8 |
| 15 FPS jitter + clear jump | 14.83–15.23 | 14.83–15.23 | 8/8 | 6/8 |
| 12 FPS clear jump | 11.99–12.04 | 11.99–12.04 | 8/8 | 8/8 |
| 15 FPS weak 5→3 px | 14.96–15.06 | 14.96–15.06 | 7/8 | 6/8 |
| 15 FPS weak 5→3 px + one decoy | 14.96–15.06 | 14.96–15.06 | 5/8 | 5/8 |
| 15 FPS two decoys + gap | 13.74–14.24 | 13.74–14.24 | 2/8 | 5/8 |
| 12 FPS two decoys + gap | 11.16–11.63 | 11.16–11.63 | 6/8 | 8/8 |
| 15 FPS decoys + gap only (no sender) | 13.74–14.24 | 13.74–14.24 | 0/8 | 0/8 |
| queued stationary control | 29.96–30.09 | 10.83–10.98 | 5/8 | 5/8 |
| queued clear jump | 29.96–30.09 | 10.83–10.98 | 5/8 | 2/8 |
| queued two decoys + gap | 27.94–28.46 | 10.44–10.98 | 0/8 | 0/8 |

62→60 exact out of 88 sender cases per arm; five gains, seven losses.
Zero wrong output in 192 total arm trials including 16 negative controls.
Both 15 and 12 FPS gap cases improved with unchanged common-success times.
No-speedup claim: all 55 common-success pairs were either unchanged or slower;
12 were slower by 3.466–3.539 s (computed directly from the row wall times).
For example, a clear 15 FPS seed changed from 14.219 to 17.758 s (+3.539 s);
another regular 15 FPS seed had no output in the hybrid, versus 14.127 s
in baseline despite no analyzed gap exceeding 69 ms. On weak15 seed 3 the
hybrid still loses after candidate +65 ms and relocation +132 ms versus
legacy relocation +65 ms (baseline result 14.152 s). At 30 input/≈11
processed, hybrid loses a baseline 14.260 s success. Raising a 70 ms
persistence deadline alone cannot address losses already present below it.

Trace notes, measured from the configured move: regular 15 FPS seed 1
legacy geometry jumps to (27,17) +92 ms, versus hybrid pending +92 ms and
only relocating +357 ms; this does not prove the later relocation used
pending confirmation. For gapTwo15 seed 4 legacy relocated to a decoy
(16,14) +171 ms and failed, while hybrid relocated to the intended (28,15)
+303 ms and completed 17.676 s. For gapTwo12 seed 4 legacy relocated to
the decoy +182 ms, whereas hybrid relocated to the intended +267 ms and
completed 17.682 s without a preceding recorded pending step, consistent
with blocking an early bridge and later acquiring via the ordinary path.
Ordinary matches, probes and other recovery paths remain possible even
when two-frame confirmation is impossible at this cadence.

Recommendation: do not roll this hybrid into production, and don't use the
camera's reported FPS as a stand-in for actual analyzer cadence. Keep v52
behavior. Measure analyzed frame timing and validate any future selective
bridge safeguard against clean and weak moving sender tests, including
on real phones. Better clutter recovery does not justify several seconds of
clean latency or loss at low analyzed rates.

The script produces per-seed JSON lines. Two-decoy
gap results apply to these unrelated decoy pulses, not a second valid packet.

### Mechanism isolation on already exposed cases

The timing-only and persistence-only code came unaltered from the separate
14:30 hashed variants; neither was tuned. This rerun is explanatory, not
a fresh validation set. Persistence alone reproduced all five paired gains
and seven losses (60/88), covering all packet-outcome changes of hybrid.
Timing alone was 63/88, one gain in gapTwo12, no losses, but three previous
successes were delayed by +3.466 to +3.518 s. Timing-only did not recover
gapTwo15 (2/8) and had no effect on queued gap (0/8). Zero wrong emissions
over this 288-arm rerun (96 baseline arms are duplicate peers, not independent).
The hybrid's clean misses are associated with requiring persistence, while
the timing gate independently accounts for some slowdown. Neither bare
measure is an automatic production improvement.


### Reproduce without modifying the repository's app

From this repository's root with Node.js and `patch` installed:

```sh
qa=$(mktemp -d)
cp research/bridge-lowfps/paired.cjs "$qa/"
for arm in baseline hybrid persist timing; do
  cp -R dist "$qa/$arm"
  if [ "$arm" != baseline ]; then
    patch "$qa/$arm/screen.js" < "research/bridge-lowfps/$arm.patch"
  fi
done
node "$qa/paired.cjs"
LUMA_ARMS=hybrid,persist,timing node "$qa/paired.cjs"
```

Run against the v52 receive modules if later releases modify them. The patch files here are research artifacts, not enabled in the published site.
