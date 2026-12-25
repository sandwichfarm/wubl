# Switching editors during playback

The [Linux browser job](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315357) missed 168 intervals while Tracker was open. None of the observed tasks exceeded 50 ms. Short consecutive tasks can still hold up audio. We measured the work triggered by each track change to find out which parts were expensive.

## Layout during track changes

One pilot resets the bottom piano roll before Svelte draws an incoming clip. Another measures newly mounted and relabeled tabs when the browser reports their size. The original implementation queues an immediate measurement and also observes the size. Both changes leave the audio schedule alone.

The control was the [ee24d24d](https://github.com/sandwichfarm/wubl/commit/ee24d24deb3e9021d7f5cb81b87d3311b9f5314f) Studio from the Linux job. A local rebuild of that version matched all 158 Studio files and the Torus device. Each variant used that same build process with the indicated change. The offline Linux arm64 guest had four cores and a silent 48 kHz stereo PulseAudio device. Chromium 159.0.8154.6 ran headless. No other comparison ran alongside these trials.

The [eight traces](runs/linux-layout24-trace.json.gz) use a shortened version of the [24-device workload](../../../tests/e2e/acceptance.mjs). Each trace records four switches and 20 parameter edits with 2.1× CPU throttling. The second pass reverses the order. The first edit keeps the existing track. The edit median and layout total cover the remaining 19 track changes. The Tracker median covers its five edits. Layout includes Chromium’s `Layout` and `UpdateLayoutTree` events inside the marked tasks. The next three columns time JavaScript calls that can force a layout, including calls outside those tasks. The probe records every Roll reset. It records width reads and calls to reveal a cell only when they take over 0.1 ms. The columns overlap. Layout work in a later frame falls outside the edit timer. Times are milliseconds. Missing counts 128-frame intervals across the eight audio rings.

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

## Revealing the cursor and placing notes

The [next ten traces](runs/linux-layout24extra-trace.json.gz) use the same four switches, CPU rate and counters. The browser loaded each build once per pass in the order shown. The first two builds repeat the controls for this series.

* **Reveal** waits for the selected cell’s first resize notification before scrolling it into view. A superseded selection stops the observer.
* **Lanes** keeps the note columns while only the selected track changes. The selected track can still add a spare lane for a chord. Editing a clip still recomputes its lanes.
* **All four** combines both of these with the two layout changes from the first series.

| Pass | Build | Median edit | Median in Tracker | Layout total | Roll resets | Tab widths | Reveal cell | Max clock gap | Missing |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Port | 15.22 | 25.22 | 150.42 | 83.7 | 46.9 | 2.5 | 65.9 | 384 |
| 1 | Both | 11.55 | 20.82 | 76.90 | 21.6 | 5.1 | 35.2 | 36.2 | 312 |
| 1 | Both + reveal | 9.94 | 15.50 | 43.08 | 19.4 | 3.8 | 0.3 | 45.6 | 352 |
| 1 | Both + lanes | 12.84 | 21.85 | 79.83 | 22.6 | 6.7 | 35.1 | 63.5 | 352 |
| 1 | All four | 10.26 | 14.69 | 43.17 | 18.8 | 3.9 | 0.4 | 49.7 | 320 |
| 2 | All four | 10.15 | 14.92 | 41.28 | 17.8 | 4.3 | 0.0 | 35 | 256 |
| 2 | Both + lanes | 12.21 | 19.90 | 71.65 | 17.6 | 5.2 | 31.4 | 55.3 | 288 |
| 2 | Both + reveal | 10.47 | 15.01 | 43.86 | 19.6 | 4.8 | 0.6 | 59.9 | 288 |
| 2 | Both | 11.77 | 20.77 | 74.36 | 19.8 | 4.6 | 34.6 | 55.3 | 288 |
| 2 | Port | 15.23 | 24.34 | 144.63 | 81.6 | 42.5 | 2.0 | 67 | 324 |

### Where the layout work went

A shorter edit can move work into a later frame. To include that work, we measured the Studio renderer’s main thread starting at the Tracker key press. Busy time is the union of observed Chromium `RunTask` intervals, including audio work. Layout is the union of `Layout` and `UpdateLayoutTree` intervals. Both columns give milliseconds clipped to the specified window. The trace retains events lasting at least 150 microseconds. The estimates therefore omit short events. Missing after entry counts the change from that key press through the end of playback.

| Pass | Build | Busy in 40 ms | Busy in 125 ms | Layout in 125 ms | Busy in 1 s | Layout in 1 s | Entry horizon | Missing after entry |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Port | 39.95 | 112.72 | 28.44 | 633.09 | 95.01 | 60 | 384 |
| 1 | Both | 38.91 | 114.17 | 29.97 | 569.79 | 88.25 | 60 | 312 |
| 1 | Both + reveal | 39.37 | 113.91 | 29.19 | 567.01 | 85.78 | 70 | 288 |
| 1 | Both + lanes | 39.93 | 115.84 | 30.58 | 594.29 | 88.87 | 70 | 320 |
| 1 | All four | 39.15 | 110.54 | 25.18 | 575.59 | 82.91 | 60 | 320 |
| 2 | All four | 39.67 | 111.37 | 24.80 | 551.81 | 82.57 | 60 | 256 |
| 2 | Both + lanes | 39.93 | 113.35 | 26.64 | 551.86 | 80.10 | 60 | 288 |
| 2 | Both + reveal | 39.65 | 111.94 | 27.66 | 569.44 | 85.87 | 70 | 256 |
| 2 | Both | 39.38 | 109.47 | 27.78 | 561.49 | 84.00 | 60 | 288 |
| 2 | Port | 39.94 | 109.32 | 25.53 | 581.86 | 92.35 | 60 | 324 |

With all four changes, Tracker’s per-run median edit took 14.69 and 14.92 ms, down from 25.22 and 24.34 ms. Over the first full second in Tracker, layout took 82.91 and 82.57 ms, down from 95.01 and 92.35 ms. The main thread still spent over 39 of the first 40 ms in tasks in both passes. Both runs missed deadlines. The smaller number of missing quanta in both orders justified comparing this build with the unmodified port and original release under the full workload.

The [cursor and keyboard observations](runs/linux-extra24-tracker.json.gz) cover these five builds in all three browsers. The Tracker check jumps across an eight-track project at widths of 1440, 1080, 1710 and 1278 pixels. Every check matches the control. The separate keyboard exercise selects two notes, navigates to a hidden Poly page, edits the same clip and then changes tracks. The page and selections survive the edit and reset on the different track.

| Check per build | Chromium | Firefox | WebKit |
| --- | ---: | ---: | ---: |
| Cursor horizontally visible | 36/36 | 36/36 | 36/36 |
| Correct track and field | 36/36 | 36/36 | 36/36 |
| Stable keyboard focus | 20/20 | 20/20 | 20/20 |
| Hidden tabs and clip selection | 4/4 | 4/4 | 4/4 |
| Roll states | 14/14 | 14/14 | 14/14 |
| Tab states | 24/24 | 24/24 | 24/24 |

## Original release, port and four changes

The [36 full runs](runs/linux-threshold24.json.gz) compare the [original](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21), the [port](https://github.com/sandwichfarm/wubl/commit/ee24d24deb3e9021d7f5cb81b87d3311b9f5314f) and the port with all four changes. The original build matched the reference distribution and Torus device byte for byte before the run. The same browser and guest ran all three builds at the native CPU rate and at a milder 1.5× slowdown. Each CPU setting used all six possible orders. The 30-second load, device count, checks and limits stayed unchanged.

For each build, the table gives the number of passing runs, the median and maximum missing quanta, and comparisons with the original in the same round. The last two columns give the paired median difference from the original. Each 128-frame interval can be counted separately on eight audio rings.

| CPU | Build | Passed | Median missing | Max missing | Fewer / tied / more | Missing change | Horizon change |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | Original | 3/6 | 14 | 64 | — | — | — |
| 1× | Port | 5/6 | 0 | 28 | 3 / 3 / 0 | -14 | -5 |
| 1× | All four | 4/6 | 0 | 32 | 2 / 2 / 2 | 0 | -10 |
| 1.5× | Original | 2/6 | 28 | 64 | — | — | — |
| 1.5× | Port | 6/6 | 0 | 0 | 4 / 2 / 0 | -28 | 0 |
| 1.5× | All four | 6/6 | 0 | 0 | 4 / 2 / 0 | -28 | 0 |

All result cells below show original / port / all four, regardless of which ran first. Times are milliseconds. The original has no FLOW counter.

| CPU | Round | Run order | Missing | Final horizon | Estimated live | Long tasks | FLOW/s |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1× | 1 | Original → Port → All four | 0 / 0 / 0 | 70 / 50 / 50 | 113 / 93 / 93 | 0 / 0 / 0 | — / 4440 / 4493 |
| 1× | 2 | Port → All four → Original | 0 / 0 / 24 | 50 / 60 / 60 | 93 / 95 / 95 | 0 / 0 / 0 | — / 4445 / 4432 |
| 1× | 3 | All four → Original → Port | 64 / 28 / 0 | 60 / 40 / 50 | 103 / 75 / 93 | 0 / 0 / 0 | — / 4447 / 4497 |
| 1× | 4 | All four → Port → Original | 32 / 0 / 0 | 50 / 50 / 60 | 93 / 93 / 103 | 0 / 0 / 0 | — / 4460 / 4470 |
| 1× | 5 | Original → All four → Port | 28 / 0 / 32 | 60 / 70 / 50 | 103 / 105 / 93 | 0 / 0 / 0 | — / 4494 / 4485 |
| 1× | 6 | Port → Original → All four | 0 / 0 / 0 | 70 / 60 / 40 | 113 / 103 / 83 | 0 / 0 / 0 | — / 4489 / 4444 |
| 1.5× | 1 | Port → All four → Original | 32 / 0 / 0 | 60 / 50 / 40 | 103 / 93 / 83 | 0 / 0 / 0 | — / 4493 / 4500 |
| 1.5× | 2 | All four → Original → Port | 0 / 0 / 0 | 40 / 40 / 40 | 83 / 83 / 83 | 0 / 0 / 0 | — / 4453 / 4514 |
| 1.5× | 3 | Original → Port → All four | 0 / 0 / 0 | 50 / 50 / 50 | 93 / 93 / 93 | 0 / 0 / 0 | — / 4500 / 4480 |
| 1.5× | 4 | Original → All four → Port | 64 / 0 / 0 | 60 / 40 / 40 | 103 / 83 / 83 | 0 / 0 / 0 | — / 4497 / 4460 |
| 1.5× | 5 | Port → Original → All four | 28 / 0 / 0 | 40 / 40 / 40 | 83 / 83 / 83 | 0 / 0 / 0 | — / 4497 / 4526 |
| 1.5× | 6 | All four → Port → Original | 28 / 0 / 0 | 40 / 40 / 40 | 83 / 83 / 83 | 0 / 0 / 0 | — / 4498 / 4500 |

The port passed 11 of 12 runs and missed fewer quanta than the original in seven matched rounds. The other five tied. The original passed five runs. At native speed the port’s one miss occurred in Mix between 2,175 and 2,388 ms. The original also lost audio during that interval and later in Tracker in the same round. The 1.5× result does not imply that slowing the CPU helps. The workload and browser scheduling vary between runs. No task above 50 ms appeared in any of these 36 tests.

The four-change pilot passed ten runs. Its two failures occurred in Tracker at native speed. The faster isolated edits did not improve full-run reliability over the unmodified port, so the four changes remain outside the product. The browser test still enforces the same audio, editor, save and export checks. Intermittent missed deadlines remain a limitation on this Linux guest and the hosted Linux runner.
