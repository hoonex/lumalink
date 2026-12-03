# Local private optical replay comparison

The local comparison helper reads one 160×120 RGBA stream over stdin and evaluates up to three immutable receiver builds. It outputs only build ordinals, stages, first acceptance times, and optional match booleans. It does not write images, video, plaintext, or hashes. The decoder build is executable JavaScript: use only a trusted local build.

Prepare FFprobe JSON with `-select_streams v:0 -show_entries frame=best_effort_timestamp_time -of json` from the same input stream **before** starting the replay. Produce the cropped RGBA frames with passthrough timing, without duplicating or interpolating frames. Keep the expected SHA-256, when available, in a readable local file with restricted permissions; avoid passing it directly on a command line or committing it to a repository.

```bash
set -o pipefail
rgba_source | node scripts/private-optical-replay.cjs --timestamps local-pts.json \
  --dist OLD/dist --dist NEW/dist --expect-file expected.sha256
```

Use `--expect-none` to assert that no data message was accepted, or omit the expectation to observe stages without a payload match assertion. A valid receipt ACK is reported only as `receipt-only`, with no tag or timestamp disclosure, and does not count as a data message. The helper requires exactly one complete frame per timestamp. Use `--prefix-frames N` to intentionally replay exactly the first N frames from the timestamp list. Unexpected EOF, an extra full frame, an incomplete frame, a missing timestamp, and timestamp regression all fail. Equal PTS are allowed. Exit 1 indicates an expectation mismatch; exit 2 means malformed input or an incompatible decoder. An upstream producer can still fail after sending a correct-length stream, so use the shell's `pipefail` option to catch producer failures too.

Input limits: 36,000 frames, at most 8 MiB of timestamp JSON, 1 MiB per decoder source module, a 256-byte expectation file, and no more than three builds. The stream is evaluated with bounded buffering; the helper cannot detect a pipe producer that stalls without closing. Apply a shell/runner timeout if the producer is not trustworthy.

Run the synthetic local tests with `node tests/private-optical-replay.cjs`. The fixtures are generated entirely from code and include malformed UTF-8 payload bytes with valid optical framing. This is a replay of the receiver core, not a full browser camera or hardware test.
