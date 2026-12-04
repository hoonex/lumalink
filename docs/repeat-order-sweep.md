# Changing multipart repeat order: matched camera-clock sweep

Earlier [long-message replays](https://github.com/hoonex/lumalink/blob/main/docs/long-screen-passes.md) showed that reversing the second pass can favor a receiver missing the back fragment while penalizing a late receiver missing its front fragment. Here a broad synthetic sweep was fixed before observing outputs. It does not estimate how often any physical condition occurs.

## Method

- Existing AB / AB / AB compared with AB / BA / AB. Both use the same two checked chunks per pass, existing v53 production encoder and ScreenTracker, waveform colors, pulse durations, 500 ms chunk spacers, four-byte tag, FEC, CRC and assembly. Nominal pass boundaries from transmitter start: 44.120, 111.760 and 155.880 seconds. ScreenTracker consumes RGBA at 56×42, rather than assuming whole packets are either perfect or lost. No change to ACK, receiver code, or transmitter code.
- 108 paired runs: six clean and six no-transmission controls; four 24-fixture challenge groups. Within a pair camera start, phase, 24/30 FPS with 4/8 ms peak-to-peak jitter, emitter motion, background drift and occlusions match. Occlusions extinguish the sender, not the camera frames. Three 15-byte test messages are used. The first displayed result must match both message and tag.
- Late: capture starts stratified between 0 and 44.120 s. Single burst: one 6/12/18 s occlusion with start stratified between 0 and 95 s. Phase recurrent: a blackout beginning at the same normalized position of each pass and taking 16/23/30% of its length, possibly ending after the pass boundary. This intentionally synchronizes obstruction to the transmit clock; it is not a field model. Late + burst: same absolute-time burst family with additional stratified/shuffled late starts from 0 to 33 s.
- No hardware camera, video encoder, rolling shutter, focus/exposure changes, competing emitters, user recordings or time synchronization used by the decoder. These are seeded synthetic trials, not a probability or distance estimate.

## Results under the frozen 155.880 s cap

| Synthetic group | Exact AB / AB / AB | Exact AB / BA / AB | Alt earlier / slower / tied (common completions) | Baseline-only / alt-only / neither |
|---|---:|---:|---:|---:|
| Clean | 6/6 | 6/6 | 0 / 0 / 6 | 0 / 0 / 0 |
| Late | 24/24 | 24/24 | 0 / 11 / 13 | 0 / 0 / 0 |
| Single burst | 24/24 | 23/24 | 3 / 4 / 16 | 1 / 0 / 0 |
| Phase-recurrent burst | 0/24 | 17/24 | 0 / 0 / 0 | 0 / 17 / 7 |
| Late + burst | 23/24 | 23/24 | 5 / 7 / 11 | 0 / 0 / 1 |
| No light | 0/6 | 0/6 | 0 / 0 / 0 | 0 / 0 / 6 |

No incorrect message or tag in 216 primary decoder-arm trials. “Only” means finished by the simulated deadline, not permanent failure. For late starts, 13 vs 2 were done by 78 s; in all 11 slower pairs the delay was 33.77–33.84 s. Late-group median (nearest rank of 24) from scheduled receiver opening moved 70.001→84.747 s. With late start plus burst, p90 from transmitter start (nearest rank of all 24, misses above deadline) moved 133.832→155.863 s. Pooling the deliberately arbitrary four challenge families gives 71/96→87/96; all net gains come from the deliberately phase-recurrent challenge. This pool is not a field estimate.

**Deadline sensitivity:** in single-burst row 10, the baseline verifies B at 111.650 s. In the alternate, the second-pass B is affected by the same 12-second obstruction; third-pass B verification occurs at **155.902 s**, 22 ms after the primary cutoff. Extending observations for 500 ms of darkness confirms the result was delayed, not permanently lost, without adding any pulses. The full 500 ms tail sensitivity changed only three arm outcomes: this alternate-only delayed completion, and late-plus-burst row 19 at 155.882 s in both arms (2 ms late). With the tail, single burst is 24/24 in both arms and late plus burst is 24/24 in both; the recurrent and late-only groups are unchanged. Tail results have zero incorrect payloads or tags.

**Decision:** keep AB / AB / AB. An order change helps when obstruction repeats at the same relative point in each pass, but substantially delays some late starters and yields mixed results under a one-time interruption. A sender without feedback cannot infer which chunk the receiver missed. A release decision needs real-device paired late joins and test conditions backed by evidence; this simulation does not support changing the default.

## Reproduction

Use Node.js with the v53 receive modules. Copy sweep.cjs, fixtures.json and summarize.cjs together, and run from the LumaLink root, using the path to the copies for qa:

~~~sh
qa=/path/to/experiment
LUMA_SOURCE_DIR=dist node "$qa/sweep.cjs" > /tmp/luma-repeat.jsonl
node "$qa/summarize.cjs" /tmp/luma-repeat.jsonl
LUMA_SOURCE_DIR=dist LUMA_TAIL_MS=500 node "$qa/sweep.cjs" > /tmp/luma-repeat-tail.jsonl
node "$qa/summarize.cjs" /tmp/luma-repeat-tail.jsonl
~~~

The optional sensitivity waits after the third pass with no new signal. To regenerate fixture JSON, run node "$qa/sweep.cjs" --fixtures from the LumaLink root. For later builds, use the [v53 public receive files](https://github.com/hoonex/lumalink/tree/7fca59b1b38059e6f961b9f1c4a335a438b2d9d0/dist).
