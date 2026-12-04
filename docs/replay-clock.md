# Recorded replay: original frame times versus a fixed frame rate

The same recorded frames can tell a different story if their timestamps are replaced. Dropping frames and assigning consecutive frame indices at 30 FPS compresses pauses; spreading the frames evenly across the clip duration preserves the overall average but not individual gaps. A decoder using pulse intervals then sees a different signal. Related display-to-camera work, [LightSync](https://doi.org/10.1145/2500423.2500437), treats lost and imperfectly exposed frames separately. Its coding scheme and data-rate claims are not used here.

This controlled experiment fed each already-selected RGBA frame to three independent instances of the **same four-color screen decoder**: using its synthetic source timestamp, its index at an assumed 30 FPS, or its index evenly spread across the true clip duration. The full frame pixels and ordering match within each trial. It used v52/v53 unchanged optical receive modules with a 56 × 42 analysis grid and the actual first-pass two-chunk waveform for a 15-byte synthetic Korean test string. Exact equality required both the expected decoded text and exact tag; the detector was never given the expected data. Eight fixed seeds per case and a single transmit pass. No hardware, user recording, video codec or visual tracking outside this screen path was used.

| Frame delivery pattern | Original frame times | Assumed constant 30 FPS | Constant clip-average FPS |
| --- | --- | --- | --- |
| Clean, largest frame interval 35 ms | 8/8 complete | 8/8 complete | 8/8 complete |
| Spread-out loss, 169–170 frames absent, largest gap 70–71 ms | 8/8 complete | 8/8 complete | 8/8 complete |
| Eight short loss bursts, 27–30 frames absent, largest gap 167–199 ms | 0/8 complete; 4/8 verified one 8-byte chunk | 0/8 complete; 1/8 one verified chunk | 0/8 complete; 1/8 one verified chunk |
| No transmitted light | 0/8 complete, no verified chunk | 0/8 | 0/8 |

Across all 96 trial arms, no incorrect message was accepted. The burst case shows sensitivity to the *pattern* of missing frames in this decoder, not an estimate of success at a given frame rate. Keeping timestamps prevents one replay distortion; it does not reconstruct frames that were never recorded. This is not evidence that offline replay beats live decoding: the same timestamped inputs were tested with the same decoder. An offline system might replay a high-quality recording through multiple region choices, but that is a separate experiment.

Reproduce from the repository root with `node scripts/test-replay-clock.cjs`. When replaying a real recording privately with `tests/replay-optical.cjs`, use a frame export that does not insert or drop frames because of a fixed output frame rate. Match each exported RGBA frame to its corresponding presentation timestamp in the separate ffprobe JSON. Use a fixed FPS argument only for a genuinely evenly timed sequence. Do not commit video, message or identifying metadata. No site behavior changed for this study.
