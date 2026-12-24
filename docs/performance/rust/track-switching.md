# Switching editors during playback

The [Linux browser job](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315357) missed 168 intervals while Tracker was open. None of the observed tasks exceeded 50 ms. Short consecutive tasks can still hold up audio. We measured the work triggered by each track change to find out which parts were expensive.

## Layout during track changes

One pilot resets the bottom piano roll before Svelte draws an incoming clip. Another measures newly mounted and relabeled tabs when the browser reports their size. The original implementation queues an immediate measurement and also observes the size. Both changes leave the audio schedule alone.

The control was the [ee24d24d](https://github.com/sandwichfarm/wubl/commit/ee24d24deb3e9021d7f5cb81b87d3311b9f5314f) Studio from the Linux job. A local rebuild of that version matched all 158 Studio files and the Torus device. Each variant used that same build process with the indicated change. The offline Linux arm64 guest had four cores and a silent 48 kHz stereo PulseAudio device. Chromium 159.0.8154.6 ran headless. No other comparison ran alongside these trials.

The [eight traces](runs/linux-layout24-trace.json.gz) use a shortened version of the [24-device workload](../../../tests/e2e/acceptance.mjs). Each trace records four switches and 20 parameter edits with 2.1× CPU throttling. The second pass reverses the order. The first edit keeps the existing track. The edit median and layout total cover the remaining 19 track changes. The Tracker median covers its five edits. Layout includes Chromium’s `Layout` and `UpdateLayoutTree` events inside the marked tasks. The next three columns time JavaScript calls that can force a layout, including calls outside those tasks. The columns overlap. Times are milliseconds. Missing counts 128-frame intervals across the eight audio rings.

| Pass | Build | Median edit | Median in Tracker | Layout total | Roll resets | Tab widths | Reveal cell | Max clock gap | Missing |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Port | 14.22 | 21.66 | 131.65 | 74.9 | 39.3 | 1.8 | 54.5 | 256 |
| 1 | Roll | 14.19 | 19.89 | 124.33 | 17.4 | 91.2 | 0.9 | 55.7 | 192 |
| 1 | Tabs | 12.24 | 21.23 | 107.11 | 73.3 | 2.5 | 14.2 | 45.2 | 160 |
| 1 | Both | 11.65 | 21.65 | 71.26 | 18.6 | 5.4 | 32.2 | 61 | 224 |
| 2 | Both | 11.74 | 19.90 | 69.22 | 19.1 | 4.4 | 30.7 | 58.4 | 232 |
| 2 | Tabs | 13.51 | 21.27 | 117.69 | 81.5 | 4.3 | 15.7 | 54.4 | 344 |
| 2 | Roll | 13.74 | 21.96 | 129.92 | 20.6 | 90.4 | 0.9 | 58.5 | 212 |
| 2 | Port | 14.43 | 22.55 | 138.45 | 78.0 | 42.4 | 1.1 | 55.1 | 288 |

Together the changes removed 48.0% of the measured layout time across the two passes. Tracker still spent much of that time revealing its selected cell. Both combined trials still had clock gaps over 50 ms. Every trace missed audio deadlines.

## Visual and editing checks

For each build, the same browser compared 14 piano roll states and 24 tab states with the control after four animation frames. The piano roll checks exercise paging, scrolling, selection, editing a clip in place, rapid switches and clips with high, low or absent notes. The tab checks switch between four views at widths of 1440, 1080, 1710, 1278, 1040 and 1440 pixels in that order. The final visit checks the round trip. All used a scale factor of 1.25. These checks cover settled state. They cannot rule out a transient paint before the measurements.

| Browser on macOS | Builds matched | Roll digest prefix | Tab digest prefix | Page errors |
| --- | ---: | --- | --- | ---: |
| Chromium 159.0.8154.6 | 4/4 | a50e710a | 68c8b53f | 0 |
| Firefox 159.0 | 4/4 | a50e710a | 68c8b53f | 0 |
| WebKit 27.2 | 4/4 | a50e710a | 53a56a61 | 0 |

## The release workload

The [24 full runs](runs/linux-layout24full.json.gz) compare the same port with both changes together. Each pair uses a fresh browser for each build. The order alternates within each CPU setting. Each browser runs the full 30-second load with the release test unchanged. The launch wrapper uses the headless shell and sets the specified CPU rate. There is no timeline trace or layout instrumentation. The Chromium rate is a multiplier on CPU time. The 1× runs use the native rate.

Each cell shows port / both. Missing counts mixer quanta across rings. Horizon and estimated live latency are the final readings in milliseconds. Long tasks exceeded 50 ms. The acceptance limits remain three missing quanta and two long tasks. The final column reports FLOW messages per second.

| CPU | Pair | First | Missing | Final horizon | Estimated live | Long tasks | FLOW/s |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1× | 1 | Port | 12 / 0 | 40 / 40 | 83 / 83 | 0 / 0 | 4450 / 4504 |
| 1× | 2 | Both | 0 / 0 | 60 / 40 | 103 / 83 | 0 / 0 | 4504 / 4495 |
| 1× | 3 | Port | 0 / 0 | 50 / 50 | 93 / 93 | 0 / 0 | 4495 / 4490 |
| 1× | 4 | Both | 32 / 0 | 40 / 50 | 83 / 93 | 0 / 0 | 4509 / 4505 |
| 2.1× | 1 | Both | 92 / 244 | 70 / 70 | 113 / 113 | 0 / 0 | 4450 / 4497 |
| 2.1× | 2 | Port | 392 / 272 | 80 / 80 | 123 / 123 | 0 / 0 | 4501 / 4502 |
| 2.1× | 3 | Both | 544 / 288 | 100 / 80 | 143 / 123 | 0 / 0 | 4498 / 4498 |
| 2.1× | 4 | Port | 204 / 320 | 60 / 90 | 103 / 133 | 0 / 0 | 4501 / 4499 |
| 2.4× | 1 | Port | 296 / 1284 | 130 / 110 | 173 / 153 | 0 / 0 | 4501 / 4452 |
| 2.4× | 2 | Both | 724 / 492 | 100 / 70 | 143 / 113 | 0 / 0 | 4502 / 4437 |
| 2.4× | 3 | Port | 256 / 440 | 100 / 80 | 143 / 123 | 0 / 0 | 4519 / 4501 |
| 2.4× | 4 | Both | 484 / 856 | 100 / 90 | 143 / 133 | 0 / 0 | 4418 / 4549 |

| CPU | Port passed | Both passed | Fewer / tied / more missing | Median change in missing | Median horizon change | Median live change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | 2/4 | 4/4 | 2 / 2 / 0 | -6 | 0 ms | 0 ms |
| 2.1× | 0/4 | 0/4 | 2 / 0 / 2 | -2 | 0 ms | 0 ms |
| 2.4× | 0/4 | 0/4 | 1 / 0 / 3 | 278 | -20 ms | -20 ms |

At normal speed the unmodified port missed 12 quanta between 11,854 and 12,069 ms in one run and 32 between 3,248 and 3,462 ms in another. Both intervals ended in Tracker. With both layout changes, all four normal runs passed. The paired median change in final latency was zero.

All 16 throttled runs missed deadlines. The direction was split at 2.1×. At 2.4× the pilot missed more quanta in three of four pairs even though its final estimated latency fell by 20 ms at the paired median. The faster layout alone does not establish a reliable improvement to playback.
