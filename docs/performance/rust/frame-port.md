# Validating a reply from a module frame

The host checks that a message still belongs to the registered document and port. It has to check again after a callback because the callback can replace or withdraw the frame. In [Kehto Web 653292c9](https://github.com/kehto/web/commit/653292c9bab2073ea863dced443a77f5357cbb91), both checks scan for a logical window ID. The revised build indexes the same map by the source window and compares the ID, registration generation and port. It also snapshots identity fields before replacing an owner and checks again for a claimed window after reading those fields, addressing [a separate reentrancy bug](https://github.com/kehto/web/issues/579).

In the [integrated host](#integrated-host), lookup took 33 ns longer with one frame and 28 ns longer with 16. At 64 and 128 frames it saved 94 ns and 186 ns respectively, with gains in all eight pairs at each count. At 64 frames and 6,000 replies per second the saving amounts to 0.56 ms per second, about 0.06 percentage points of one core. Paced delivery included scheduling and showed no consistent saving in renderer time. The registration checks protect a replacement frame at every size.

[All 192 observations](runs/frame-port.jsonl.gz) · [Trial configuration, source and build hashes](runs/frame-port-builds.json)

## Method

The comparison used Chromium 147.0.7727.15 via Playwright 1.59.1 on an Apple M4 Max running Darwin 24.6.0. Each arm ran on a separate page with 1, 16, 64 or 128 sandboxed iframes. Each opaque guest supplied a port during its hello. The actual Kehto transport, registry, nested-context protection, observation and filter hooks ran in both builds. A test receiver checked endpoint, session, counts, order and sample markers. The downstream mixer and DSP were outside this measurement.

The pages warmed up separately. Each count ran eight measured pairs with alternating arms and rotating case order. Each time column shows a median across trials. Differences show the median of the eight within-pair changes, computed before rounding. A negative change indicates a shorter time.

- **Replay** calls the live handlers on 65,536 prepared events per arm per trial. This includes both binding checks and receiver work. The projected time saving assumes 512-sample blocks and 48 kHz.
- **Burst** sends 6,144 real pulls per arm per trial, replenishing one outstanding pull per frame immediately on reply. Wall time per reply is amortized across concurrent frames.
- **Paced** sends 96 rounds of one pull per frame, one round every 10.67 ms. Each guest in both channel trials transfers a fresh 4,096-byte stereo buffer and verifies detachment. Of the 714,240 replies in the initial two trials across all counts and pairs, none exceeded one block interval. The longest took 7.7 ms.

Thread and task time come from the browser debugger and can include other work on the renderer. These rows measure dispatch, delivery and scheduling. Audio dropouts and process totals require the complete application.

## Initial measurements

| Frames | Replayed per arm | Base ns | Changed ns | Δ ns min / median / max | Δ % | Faster pairs | Implied Δ ms/s at 48 kHz |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 524288 | 360.11 | 372.31 | -27.47 / -7.63 / 30.52 | -2.12 | 5/8 | -0.001 |
| 16 | 524288 | 427.25 | 402.83 | -45.78 / -23.65 / 27.47 | -5.41 | 7/8 | -0.035 |
| 64 | 524288 | 585.94 | 473.79 | -178.53 / -113.68 / -88.50 | -18.92 | 8/8 | -0.682 |
| 128 | 524288 | 715.64 | 506.59 | -224.30 / -207.52 / -155.64 | -29.35 | 8/8 | -2.490 |

| Frames | Burst replies per arm | Base ns/reply | Changed ns/reply | Δ ns min / median / max | Faster pairs | Δ thread ns/reply | Δ task ns/reply | Reply p99 ms base / changed |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 49152 | 6461.59 | 6624.35 | -846.35 / 89.52 / 227.86 | 2/8 | 96.84 | 126.46 | 0.100 / 0.100 |
| 16 | 49152 | 7454.43 | 7299.80 | -618.49 / -170.90 / -65.10 | 8/8 | -196.70 | -178.22 | 0.200 / 0.200 |
| 64 | 49152 | 7877.60 | 7666.02 | -1790.36 / -138.35 / 1220.70 | 5/8 | -138.43 | -131.67 | 0.900 / 0.950 |
| 128 | 49152 | 8959.96 | 8374.02 | -3531.90 / -528.97 / 488.28 | 6/8 | -583.17 | -581.14 | 1.950 / 2.000 |

| Frames | Paced replies per arm | Reply p99 ms base / changed | Δ p99 ms | Over 10.67 ms base / changed | Max offer slip ms base / changed | Thread ms base / changed | Δ thread ms | Lower thread time | Δ task ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 768 | 0.200 / 0.200 | 0.000 | 0 / 0 | 2.100 / 2.100 | 9.88 / 9.99 | 0.13 | 4/8 | 0.18 |
| 16 | 12288 | 0.300 / 0.300 | 0.000 | 0 / 0 | 2.300 / 2.200 | 27.25 / 28.05 | 0.94 | 3/8 | 0.96 |
| 64 | 49152 | 0.800 / 0.900 | 0.100 | 0 / 0 | 2.800 / 2.733 | 85.60 / 89.87 | 0.16 | 4/8 | 0.01 |
| 128 | 98304 | 1.600 / 1.700 | -0.050 | 0 / 0 | 2.400 / 2.767 | 188.46 / 179.28 | -4.14 | 6/8 | -4.24 |

## Integrated host

The integrated build uses [Kehto Web 2c51137c](https://github.com/kehto/web/commit/2c51137c137fd9fff0124160fe7c755e4ce8dcdd). This second set of 192 observations includes the registration checks added after the initial trial. Both sets use the same reference. The benchmark loads the registration and dispatch sources by commit. It keeps processing and audio output outside the timed interval.

With Chromium 147.0.7727.15 and Playwright 1.59.1, 0 of 714,240 transferred replies took longer than a 512-frame interval. The longest took 9.60 ms.

[Raw observations](runs/frame-port-integrated.jsonl.gz) · [Configuration and build digests](runs/frame-port-integrated-builds.json)

| Frames | Replayed per arm | Base ns | Changed ns | Δ ns min / median / max | Δ % | Faster pairs | Implied Δ ms/s at 48 kHz |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 524288 | 360.11 | 398.25 | 0.00 / 32.81 / 85.45 | 9.49 | 0/8 | 0.003 |
| 16 | 524288 | 430.30 | 447.08 | -39.67 / 28.23 / 59.51 | 6.85 | 2/8 | 0.042 |
| 64 | 524288 | 593.57 | 503.54 | -146.48 / -93.84 / -59.51 | -16.27 | 8/8 | -0.563 |
| 128 | 524288 | 745.39 | 547.79 | -225.83 / -186.16 / -164.79 | -25.68 | 8/8 | -2.234 |

| Frames | Burst replies per arm | Base ns/reply | Changed ns/reply | Δ ns min / median / max | Faster pairs | Δ thread ns/reply | Δ task ns/reply | Reply p99 ms base / changed |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 49152 | 6445.31 | 6486.00 | -1448.57 / -32.55 / 162.76 | 5/8 | -72.92 | -18.72 | 0.100 / 0.100 |
| 16 | 49152 | 7584.64 | 7438.15 | -634.77 / -187.17 / 472.01 | 6/8 | -150.15 | -155.11 | 0.200 / 0.200 |
| 64 | 49152 | 7958.98 | 7698.57 | -1448.57 / -105.79 / 1285.81 | 5/8 | 114.01 | 161.30 | 0.950 / 0.850 |
| 128 | 49152 | 9130.86 | 8439.13 | -3059.90 / -219.73 / 472.01 | 4/8 | -125.73 | -81.79 | 1.950 / 1.600 |

| Frames | Paced replies per arm | Reply p99 ms base / changed | Δ p99 ms | Over 10.67 ms base / changed | Max offer slip ms base / changed | Thread ms base / changed | Δ thread ms | Lower thread time | Δ task ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 768 | 0.200 / 0.200 | 0.000 | 0 / 0 | 2.050 / 2.100 | 10.92 / 10.70 | -0.25 | 5/8 | -0.27 |
| 16 | 12288 | 0.300 / 0.400 | 0.100 | 0 / 0 | 2.267 / 2.267 | 28.01 / 27.97 | -0.62 | 5/8 | -0.47 |
| 64 | 49152 | 0.900 / 0.900 | 0.000 | 0 / 0 | 2.817 / 2.833 | 94.07 / 96.70 | 2.74 | 3/8 | 2.60 |
| 128 | 98304 | 1.700 / 1.800 | 0.000 | 0 / 0 | 2.517 / 2.500 | 208.52 / 202.44 | -4.38 | 5/8 | -0.47 |
