# Distinguish the packet producer from the current dual-track hint

Offline synthetic attribution study against unchanged DualTracker, Luma
build ack-focus-1; dual.js SHA-256
bf630e066ccee03622acdef37b62b972de04e101c9e4687600a92107a7521f29.
Run `LUMA_SOURCE_DIR=dist node research/dual-provenance/provenance.cjs > verified.json` from the repository root with v54 decoder assets. [Frozen output](../research/dual-provenance/verified.json).

Instrumentation is applied only to a private in-memory copy. It records a
lane-local ID from a WeakMap keyed by the actual lane object, the kind of lane,
its current two sample centers and midpoint, and capture-time timestamp at
each return that the production code considers a packet. The instrumented
tracker preserves original order and last-success precedence, including
neutral lanes that emit before fixed lanes. The current hint keeps the
normal ranking, with an independent observed ID. The test checks
packet, reading and hint equality on **every** frame against a second,
uninstrumented instance, plus exact returned tag, bytes, total and offset.
Observation fields are a separate test return field only; nothing is added
to transmitted bytes, public diagnostic output, browser state or site.

The 160×120 synthetic input has two stationary rectangles, each with
opposing dark/bright halves, independent valid tags and payloads, the stock
sender protocol and 240 ms symbol periods. Camera sampling is mean
24 FPS with patterned ±2 ms jitter. Twelve two-source conditions pair
three geometries of relative position, width and roll with start offsets
0/83/240/480 ms and unequal message lengths. Extra three same-start,
equal-length two-source conditions intentionally align packet endings, and
three controls contain only source A, only source B, or neither. These
tests do not model physical camera optics, movement, clocks, exposure or
pitch; distance is only among analysis-pixel coordinates.

## Results

- **18 scenes**, 24 exact returned packets, zero wrong outputs; stock and
  traced trackers matched packet, reading and hint on every frame.
- The latest locked hint *observed on a frame* within 300 ms of an output
  pointed to a **different lane ID in 22/24 packet returns**. In 8/24
  it was physically inside the other fixture rectangle, 47.50–85.00
  analysis px from the packet producer's sampled midpoint. Seven of
  those eight wrong-source hints were reported on the exact packet
  output frame (their pulse stamps were 166.667–291.667 ms old).
- All 24 winning lanes had sample centers on opposite halves of the
  correct synthetic source. All winning returned packets in this matrix
  were from fixed bands, but neutral candidates also returned valid
  packets before a fixed winner, so both branches must retain origin.
- **Two** equal-length/phase scenes completed packets with distinct
  valid tags on the same frame. Stock returns only its last winning
  packet, not all candidates, and gives no ambiguity information. For
  example, wide-separated emitters at t=24,541.667 ms both returned
  internally, the stock packet was 11.88.19.29 (B), and the most
  recent locked hint was at A, 80.16 analysis pixels from B.
- The one-source controls each delivered exactly one valid packet;
  neither-source delivered none.

## Minimal evidence for a later receiver-only prototype

Record the origin *at the packet return from each producing lane*, not by
correlating a later or nearest UI hint. On fixed lanes the two sampled cells
are immutable for the life of the lane; on neutral lanes snapshot both
sample centers from the geometry used on the returning frame. A receiver-only
prototype should retain a real lane reference or bounded generation-scoped
identifier, mode (wide or native crop), capture generation/frame timestamp,
and coordinate transform for any crop, separately from the packet format.
Propagate only the provenance corresponding to the packet selected by the
existing result code. Preserve behavior when a focused patch result takes
precedence over a focused dual packet. Record an internal same-frame
distinct-tag ambiguity flag without changing which packet wins. Treat
predicted source/hints and a physical transmitter's identity as distinct:
even an actual software lane can switch onto another overlapping signal
between frames, or move with a neutral geometry. Therefore this only proves
software ownership, not that shadow arming is safe.

For initial prototype arming from a verified partial packet, require the
returning lane's own recent observations, both samples in one plausible
spatial support, known frame origin and no plausible competing independent
lane for that trigger. Fail closed for unavailable provenance, disagreement
within the CRC-valid candidate set or history broken by camera restart /
reframe. Test independent same-frame tags and duplicate copies of one
packet separately; never combine distinct assemblies. Test neutral
geometry resets and motion explicitly. Do not expose lane observations in
logs, camera diagnostics, or on the wire, and do not extend the armed
retention based solely on diagnostic evidence. No production edits.
