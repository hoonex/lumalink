# Camera startup and static-cast checks

## Startup disconnect handling

A receive or receipt camera can end while frame-rate setup, video startup, wake-lock acquisition or continuous autofocus is pending. The receiver now installs a serial-guarded disconnect listener as soon as the track is exposed and checks for an already-ended track. It leaves the attempt immediately and does not arm the decoder on a dead camera. Existing retry and receipt behavior is preserved. No change to transmission, optical thresholds, or the two-region format.

`node tests/startup-ended.cjs` models six disconnect points in both listen modes. The old code handled just the two late-disconnect controls (2/12); the fixed code passes all 12. The receipt checks include keeping the same packet tag, restoring focus and releasing a late wake lock. This is a deterministic app harness, not an observation of a device-specific occurrence rate.

## Stationary color cast: experimental, held

An offline feasibility run compared the existing weak-light reader with the same reader receiving positive RGB residuals over a ten-frame per-pixel lower envelope. No detection thresholds changed. Across eight paired seeds per scenario:

| Synthetic condition | Baseline exact | Residual exact |
| --- | ---: | ---: |
| Clean | 8/8 | 8/8 |
| Stationary flat cast | 0/8 | 8/8 |
| Stationary textured cast | 0/8 | 8/8 |
| Moving texture | 0/8 | 0/8 |
| Source already on at startup | 0/8 | 0/8 |

All 24 negative sequences had no hints or false final messages in either arm. The candidate did not recover moving scenes or the already-lit frame case, so it is not deployed. These are synthetic results, not measured range or phone compatibility.
