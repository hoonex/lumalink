# Two validated parts in a longer Korean message

The current transmitter splits the 15 UTF-8 bytes of `안녕하세요` into verified 8-byte and 7-byte parts. This experiment generated the actual v51 four-color packets and used its existing first/second/third-pass timing and decoder. A deterministic 56×42 camera-like stream models roughly 29 frames per second (or 15 in one additional case), jitter, low-amplitude noise and modest target motion. It does not model device exposure, callback backpressure or physical distance. Elapsed times below start at simulated clock zero and include a one-second initial idle interval; the late-listener camera starts at 6.3 s on that same clock.

| Condition | Exact | Complete at model time |
| --- | ---: | ---: |
| Both first-pass parts visible | 3/3 | 44.59–44.62 s |
| Listener starts late, missing the first part | 3/3 | 78.34 s, pass two |
| Second part hidden during the first pass | 3/3 | 112.16–112.17 s, pass two |
| Same second-part loss at roughly 15 fps | 3/3 | 112.16–112.19 s, pass two |
| First part hidden in both first and second passes | 3/3 | 134.31–134.32 s, pass three |
| Other message's valid second part present in place of the intended one in passes one and two | 3/3 | 156.36–156.38 s, pass three |
| No sender | 0/3 | No output |

The receiver can hold one verified part without displaying an incomplete string. In the foreign-part case, it separately retained the other sender's seven bytes but never combined them with the intended part; the complete text appeared only after its own missing part arrived. No wrong output in these trials. This is integrity for these fixtures, not authentication.

In a receiver-only replay of a hypothetical second-pass order B/A (all symbol timings unchanged), the lost-second-part case moved from about **112.2 s to 78.4 s**. The late-listener case shifted from **78.3 s to 112.2 s** instead. The order moves wait time between failure modes; it is not universally faster. Keep deployed order unchanged.

Reproduce from repository root with `node scripts/test-long-screen-passes.cjs` (default four deterministic seeds; figures above used `LUMA_RUNS=3`). Set `LUMA_SCENARIO=lateFirst` or `loseSecondFirst` to focus a case, and `LUMA_REVERSE=1` for the hypothetical order or `LUMA_LOW_FPS=1` for reduced sample cadence. Actual phone tests remain separate.
