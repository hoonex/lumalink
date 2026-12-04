# Faster processing for the local recording tool

Use the same [local video replay command](replay-local-video.md). It now loads this checkout's own optical modules as one ordinary JavaScript closure for replay. Explicit alternate decoder-source directories retain the existing VM diagnostic path, as does `LUMA_REPLAY_REFERENCE=1` for control measurements. Input video never becomes code; both paths take the same RGBA frames and presentation times as data. A Node VM is not an input isolation mechanism ([Node.js API reference](https://nodejs.org/api/vm.html)); run tools and decoder source only from a checkout you trust.

## Measured comparison

Same Linux x86-64 cloud machine, Node 24.22.3, FFmpeg 7.1.5, v54 decoder modules. Runs alternate which implementation goes first. Wall time includes FFmpeg export, temporary-file handling and decoding for the MP4, and decoding alone for the raw fixtures. Known test payload `QA!`; no user file or device. The new runtime does **not** change camera reception speed or timing on the website.

| Fixture | Previous runtime | Bundled runtime | Repeats per path |
| --- | ---: | ---: | ---: |
| Four-color VFR MP4, end-to-end | 10.967 s | 0.971 s | 3 |
| Dual-zone, raw frames | 14.468 s | 0.565 s | 1 |
| Monochrome, raw frames | 31.608 s | 0.628 s | 1 |
| Dark negative, raw frames | 3.285 s | 0.196 s | 1 |

For the same compressed 16.4-second VFR screen-pulse clip both variants reported 487 source frames, a 233 ms gap, 358 analyzed frames and verified at the same clip timestamp (12.100 s). The mono and dual test cases and dark control report identical JSON values between runtimes. The dormant reference flag is for reproducing the timing comparison, not an optical mode. Unrelated real computers, devices and recorded scenes can have different time and decoder outcomes.

## Reproduce

Generate the VFR sample with the recipe in [local video replay](replay-local-video.md). Then generate the three raw 160×120/24 fps variants from the production encoder and run this comparison from the repository root:

```sh
qa=$(mktemp -d)
for kind in dual mono dark; do
  node research/replay-runtime/make-optical.cjs "$kind" "$qa/$kind.rgba"
done
LUMA_TEST_VIDEO="/absolute/path/to/fixture.mp4" LUMA_TEST_FRAMES="$qa" \
  python research/replay-runtime/benchmark-bundled.py
```

No waveform, app file, camera setting, or protocol was changed.

In a separate VFR trial, merely moving the API into a closure inside the VM gave 11.440 s vs the corresponding reference 11.825 s (three each); no comparably large gain. This intermediate variant was not used.
