# Replay a recording locally, without uploading it

If you already recorded the receiver preview, keep the file on your computer. With Node.js and an FFmpeg version that supports `-fps_mode` installed, run from this repo:

```sh
node scripts/replay-video.cjs "/path/to/recording.mp4"
```

The tool also accepts MOV, WebM and MKV. If the file records the entire phone screen rather than the camera image, target the actual camera preview with `--crop x,y,width,height` measured in video pixels. Drawn overlays already in the video remain part of the input. The tool does not read camera hardware, open the site's interface, or transmit anything. It reports frame count, clip-relative duration, largest observed timestamp gap, furthest detected stage, and whether a complete message was verified. It does not print the message, identifying source tags, or the message hash. For regression tests, `--expect` also accepts `none` or a lowercase SHA-256 value known locally, and exits unsuccessfully if the result differs.

Images and integer presentation timestamps come from the **same FFmpeg export**. Frame order and one-to-one byte counts are checked; gaps are not filled with new frames or replaced by an assumed 30 FPS. PTS is rebased to the first frame of the clip. The FFmpeg input is limited to local files and supported container readers. Nonincreasing timestamps, reinitializing stream layouts and exports reaching 6,000 frames are rejected rather than guessed. Each subprocess has a local time limit, and normal exit or handled error removes the private temporary files. Interrupts such as force-killing the process can leave temporary files; the 160×120 RGBA intermediate also expands heavily on disk (up to about 460 MB at the limit). The compact source file's size is not a reliable estimate of the working file.

This reuses the existing four-color, two-zone and mono/torch receiver components; it does not imitate the actual phone/browser worker timing, crop tracking UI, on-the-fly camera exposure or dropped frames before recording. No web app behavior was changed. This is for diagnosing a recording; postprocessing does not recover optical evidence absent from the file.

## Verified with generated video only

An H.264 variable-frame-rate synthetic screen-pulse recording was cropped locally. The exporter preserved 487 frames over 16.400 s with a 233 ms gap; the exact known fixture text verified at 12.100 s clip time (358 analyzed frames). A plain-black VFR control retained 24 frames and emitted no message. The low-level clock test covers exact time-base conversion, reordering/missing/duplicate timestamps, inconsistent time base, oversized input and option validation: `node scripts/test-replay-video-clock.cjs`. No user recording or decoded private content was used or published.

To regenerate the positive fixture on any compatible FFmpeg build from this repo:

```sh
qa=$(mktemp -d)
node research/recorded-replay/make-fixture.cjs "$qa/pulses.rgba"
ffmpeg -v error -f rawvideo -pixel_format rgba -video_size 160x120 -framerate 30 \
  -i "$qa/pulses.rgba" -vf "select='not(between(n,9,14))'" \
  -fps_mode passthrough -c:v libx264 -crf 18 -pix_fmt yuv420p "$qa/fixture.mp4"
expected=$(node -e "process.stdout.write(require('node:crypto').createHash('sha256').update('QA!').digest('hex'))")
node scripts/replay-video.cjs "$qa/fixture.mp4" --crop 8,8,144,104 --expect "$expected"
```

This generates fictional test data only. The checked clip was encoded through a lossless intermediate; luma, timing, frame count and verified-clip time agree with the direct fixture command.
