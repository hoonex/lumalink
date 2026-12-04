# Four-color tracking under simulated clutter

The [short jump bridge](camera-startup-validation.md) was already deployed. This follow-up did not change reception, display, flash behavior or camera settings. It adds a holdout to distinguish *exact message output* from *staying on the intended light*.

Compare public source revisions `33749257eb66a645a6f87ffaf5ee25e125514c18` (v49) and `5a0d0a4a5c59fe5624cab892a2a74bbb65c79a75` (v50) using `node scripts/test-clutter-holdout.cjs <v49 dist> <v50 dist>`. Each arm uses the same three deterministic seeds and 56×42 analysis grid, one short standard four-color packet, and the same jump/shrink and 30→60 fps camera-like transition described in the earlier experiment. No recordings, device measurements, or personal content are used. Decoys are small colored patches on an unrelated 185 ms cadence with no valid transmitted packet.

| Synthetic scenario | v49 exact | v50 exact |
| --- | ---: | ---: |
| No decoy | 1/3 | 3/3 |
| One nearby decoy | 1/3 | 2/3 |
| Two nearby decoys | 2/3 | 3/3 |
| Decoy inside the ordinary track gate | 2/3 | 2/3 |
| Two nearby decoys and 167–201 ms input gap | 0/3 | 0/3 |
| No intended sender, two decoys | 0/3 | 0/3 |

No incorrect output in any of the 36 arm trials. Four previously missed paired trials decoded, and no baseline success was lost. The earlier no-decoy control with the same sampled gap recovered 3/3 on v50; adding competing lights was enough to prevent decoding again in this fixture. The three-seed runs are not a success-rate estimate and are not monotonic in decoy count.

In a separate trace, a compatible decoy appeared a frame before the intended light and temporarily drew the locked track away. The run still ended with the exact intended text. In a one-seed sensitivity trace with simultaneous newly changed candidates, the tracker kept its old position until it could match the intended light. The guard handles simultaneous ambiguity, not source identity: even a correct final result does not prove the tracker never followed another source. Wider thresholds are not justified by this experiment.

## Held candidate: verify across time before bridging

On the same holdout, testing both a consistent blob over two analyzed frames and the existing receiver's slot timing improved exact completion from 10/15 to 14/15 intended transmissions. The previous two-decoy-plus-gap row improved from 0/3 to 3/3. Timing-only also reached 3/3 in that row but added about 3.53 seconds in a clean control. All 72 holdout arm trials (four strategies, including no-sender controls) had zero incorrect payloads.

This does not authorize rollout. One additional weaker, uncluttered synthetic trial took 17.74 s instead of 14.22 s, and the inside-gate case stayed at 2/3. Two frames do not establish sender identity; there is no coverage of continuous 15 fps during confirmation or hardware. Keep production tracking unchanged and test the weaker targets and lower analyzed sample rates next. No sampling or transmitter settings were changed.
