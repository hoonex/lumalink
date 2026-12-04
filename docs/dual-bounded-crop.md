# Limited native-crop continuation after a verified first dual chunk

Offline synthetic receiver-only experiment testing a narrow hold, not a
release. Encoder modulation, area, brightness, packet bytes and integrity
guards are unchanged. Baseline is the production wide dual reader plus native
`FocusedOpticalReader` using production light/weak/dual hints. The candidate
keeps that whole baseline, plus at most one fixed previous native crop and a
fresh dedicated production `DualTracker`. Synthetic bitmap size is 640×480,
resized with Chromium Canvas `drawImage` to 160×120 for the full image and
separately for each used native crop. Pure fixture render outputs are memoized
by the symbol, geometry and crop rectangle.

All scenes use the actual production `dualPackets` representation of the
15-byte UTF-8 string “안녕하세요” in two packets, except the negative condition
where the second encoded part instead belongs to a different tag; no sender and
one-side-only conditions remove the optical information without changing
the decoded reference. The warm conditions obtain the verified first 8 bytes
from the normal wide path at 64 native px nominal width, then pair
retreats/negatives with the same initial live trajectory. Source verification
requires an actual decoded first partial with valid CRC, recent locked dual
hint and tracking native crop. These are correlated by recency, not proof of
packet-to-local-lane provenance. Candidate does not receive the test's retreat
moment, geometry or expected second payload. Its admission does compare
CRC-valid decoder output with the verified first packet's four-byte tag,
total length and expected missing offset. This consistency check is not
authentication. Multipart collector, payload integrity, and the independently
running baseline are unchanged.

Candidate case gate, fixed before results: one existing crop only, width
<=55% of frame, source hint and narrow rectangle age <300 ms, max candidate
pair midpoint 27 native px from prior hint, no sampling faster than 28 ms,
nontrivial moving polarity/cadence evidence within 1.82 s of arming, locked
local frame within 6.3 s, abandon after 930 ms without local evidence after
lock. Hard sunset 50.3 s after arming (second multi-part packet is 47.04 s).
A locked pair outside the allowed local midpoint prevents promotion;
narrow-crop output is never taken for a different tag/total/offset.
No candidate can arm on a cold start without an earlier valid first chunk.

Run `CHROMIUM=/path/to/chromium LUMA_SOURCE_DIR=/path/to/dist python driver.py > verified.jsonl`
with Python Playwright. `LUMA_CASE` filters one named fixture family. The
production decoder files were copied at version `ack-focus-1` before the
experiment. Use `sha256sum -c frozen.sha256` to verify the test implementation.

## Frozen results (11/11 scenes completed)

| Scenario | Stock exact message | With shadow | Extra observation |
|---|---:|---:|---|
| Near then sharp retreat 64→40 px native, small shift | 0/2 | 1/2 | Roll 15° exact at 46.968 s from part 2 start. Roll 0° saw cadence but never locked, then timed out. |
| Width stays 64 px native, clear | 2/2 | 2/2 | Identical finish times, 46.938 and 46.968 s. Shadow nevertheless proposed the same exact second part both times. |
| Cold, sharp 40 px native | 0/1 | 0/1 | No arming. |
| No sender after part 1 / only one side | 0/2 | 0/2 | 44 shadow samples each; stopped ~1.833 s after arming without cadence evidence. |
| Unrelated valid tag in the tracked crop, 40 px native | 0/2 | 0/2 | Roll 15° produced a CRC-valid local second packet and the tag guard rejected it. Roll 0° expired before lock. |
| Same tag, optical source shifts 78×33 native px off-axis | 0/1 | 0/1 | Stopped ~1.833 s after arming, no admitted cadence. |
| 2.6 s inter-part delay (normally 0.5 s) | 0/1 | 0/1 | Shadow expired before the second send started. |

No wrong complete message and no promoted second part with incorrect bytes
across 11 synthetic scenes. The focused addition makes a real difference to
one case, but costs 1,142 samples of the extra native crop and dedicated
tracker between arming and recovery (47.54 s), around one extra lane for a
full multipart packet. It also does this extra work in both already-working
clean cases and proposes a redundant part before normal de-duplication.
Sampling-count evidence is not a CPU, battery or frame-drop measurement.

The result justifies **holding** the prototype: it gives one rescue and one
continued failure for the two selected sharp roll/offset cases, does not
solve cold start, adds a potentially expensive lane for over 47 s, and
the first wide packet does not explicitly identify its emitting lane.
There is also no guarantee against a different source producing a locally
plausible same-tag packet, as the optical wire format has no authentication.
The foreign-tag positive control was observed only until shortly after the
second packet ended; the hard 50.3-second age bound exists in code but the
successful foreign-tag rejection row did not reach it within its simulation.

Validate explicit packet-to-source provenance and ambiguity before even
considering a continuation; if feasible, measure a bounded one-lane budget
using actual browser frame/load metrics and establish whether stock wins
can skip that work. Stress nearby simultaneous sources and true recordings
separately; do not extrapolate to range. No deployment or sender change.
