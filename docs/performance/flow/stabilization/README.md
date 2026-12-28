# Standalone FLOW release stabilization

**BLOCKED** · [Wubl #208](https://github.com/sandwichfarm/wubl/pull/208) · [Rust parent #196](https://github.com/sandwichfarm/wubl/pull/196) · [Standalone FLOW #1](https://github.com/sandwichfarm/flow/pull/1)

Firefox lost audio on first Play with 64 processors. The packaged Mac input attempt recorded 121 startup xruns and 33 skipped plans, and the observer lost eight packets. Its exact missing-frame total is unknown. The [two excluded attempts](invalid-observations.json) remain invalid. Editor and River timing targets are tracked separately from audio correctness.

[Reproductions and root causes](diagnosis.md) · [Verification and review](verification.md) · [Unrounded measurements](measurements.json) · [Current PR checks](https://github.com/sandwichfarm/wubl/pull/208/checks)

## What changed

| Area | Revision | Result |
| --- | --- | --- |
| [Readiness](https://github.com/sandwichfarm/wubl/issues/223) | [04fef7ba](https://github.com/sandwichfarm/wubl/commit/04fef7bafe80490ca4cfeb2b8811f671112bfc1c) | Skip wholly elapsed stopped Web audition pulls. A 400 ms stall went from 36 expired dispatches to zero. A 240 ms hold went from 0/42 to 41/41 intervals with timely posts to all tracks. The original source of the Ubuntu delay remains unknown. |
| [First Play](https://github.com/sandwichfarm/wubl/issues/240) | [8aaf1b2d](https://github.com/sandwichfarm/wubl/commit/8aaf1b2dd15dd02de7dbfe7fa8738aebc5fdf5cf) | A new release check requires audio beyond the initial quiet interval. On the [frozen build](playback.json), Chromium and WebKit delivered all 96,000 frames. Firefox failed on a missing block. |
| [Live capture](https://github.com/sandwichfarm/wubl/issues/232) | [55802162](https://github.com/sandwichfarm/wubl/commit/55802162850be4a927913bfe732d68b91014afdd) | Added a three-reader regression for six skipped plans with a late capture burst. Two short reads recover on the correct input chunk. |
| Rust and Wasm | [e9191abf](https://github.com/sandwichfarm/wubl/commit/e9191abf5a525f35ed1f7c84a71ad1d7552bde06) | Real Wasm tests exercise interrupted pre-roll and post-skip continuity. The combined Wasm target moved from 8,232/8,234 to 8,234/8,234 executable lines. |
| [Editor](https://github.com/sandwichfarm/wubl/issues/237) | [1bac6adc](https://github.com/sandwichfarm/wubl/commit/1bac6adcf01e83fd41f0398c0758346e59b37007), [56573596](https://github.com/sandwichfarm/wubl/commit/565735967dc71b4293bc5fdffcf093ba3363e9c8), [37bf5331](https://github.com/sandwichfarm/wubl/commit/37bf5331b2be4d3d2eb0be5b7edc807f10667e10), [6d30474b](https://github.com/sandwichfarm/wubl/commit/6d30474b7de823d8cd26d53ac1d9ee15c4447530) | Retain a visited piano roll during playback, end hidden drags, simplify MIX construction and bind the roll to its pane. Every switch still includes synchronous scroll restoration and first use. |
| [Torus Aurora](https://github.com/sandwichfarm/wubl/issues/238) | [db0b1bfd](https://github.com/sandwichfarm/wubl/commit/db0b1bfd08be88cb8a6c369f6cc4414a90276b0a) | The verified surface submits one edit for the scene and controls. Under the same 330 ms interruption, the action added one undo entry instead of two. |

The [processor controls](processor-controls.json) include a 6.5× delay for which readiness passed after the change while **zero** chains completed on time. The short 240 ms experiment can land inside existing quiet. The independent first-Play assertion requires a full unmasked interval and an uninterrupted two-second capture.

## Bounded regression

The code freeze was 2026-12-28 22:44:28 UTC at [6d30474b](https://github.com/sandwichfarm/wubl/commit/6d30474b7de823d8cd26d53ac1d9ee15c4447530). Of 8 scheduled launches, 8 were attempted. The replay verified audio in 6 and classified 3 as valid applications. Deadline margins are separate checks. Incomplete audio receives no rate.

Only eight original positions ran, in their original relative order, once. The [starting measurements](starting-observations.json) are the same eight IDs from [the earlier integration](../integration/README.md). The previous complete editor sample had 306 misses in 960 switches, including 290 later River switches. The tables here compare like-sized samples and show rounded values for readability. All decisions use stored precision.

### Scheduled notes and capture

| Launch | Current delivery | Missing startup frames | Dispatch p99, ms | Lead p01, frames | Min lead, frames |
| --- | ---: | ---: | ---: | ---: | ---: |
| Web · FLOW | Complete | 0 → 0 | 3.700 → 3.100 | 2,048 → 2,048 | 2,048 → 1,792 |
| Web · Rust + INC control | Complete | 0 → 0 | 3.600 → 3.100 | 2,304 → 2,304 | 2,048 → 2,304 |
| Mac · Rust + INC control | Complete | 0 → 0 | 3.000 → 3.300 | 1,792 → 1,792 | 1,792 → 1,792 |
| Mac · FLOW | Unverified | 3,072 → — | — → — | — → — | — → — |

**Web.** Both input launches met the delivery checks. Their dispatch p99 values were identical to stored precision, a gain of zero ticks. Lead p01 missed by two 128-frame ticks. The [sink readback](input-readback.json) found the same 256-frame difference before processing on all steady requests. The control received clocks at phase 256 modulo 512, while FLOW received them at phase zero. One of 400 FLOW admissions used another 256 frames, lowering the minimum to 1,792. All 410 control admissions retained 2,304. This is a real lead difference. One pair cannot establish a recurring difference in processing cost.

**Packaged Mac.** The control qualified. The current FLOW input recorded **121 startup xruns and 33 skipped plans**, up from 15 and six in the earlier attempt. A 376.3 ms inter-dispatch gap left 30 elapsed blocks before the normal three-block restart advance. These 33 unplanned blocks span 16,896 frames. The native observer exhausted its queue. [Surviving mixer records](mac-input-headers.json) show 124 expected contributions missing across 132 quanta, with eight records absent. There is no certified frame deficit, Mac margin or input export result. All 12 source checks passed. No master window qualified. See the [failure reconstruction](diagnosis.md#frozen-mac-observations).

[The earlier Mac failure](https://github.com/sandwichfarm/wubl/issues/233) was a real gap in the captured signal. A 91.9 ms interruption in delivery of new work left three elapsed blocks, then the ordinary restart skipped another three. Their 3,072 missing frames accounted for 15 xruns and nine additional quiet quanta. [The reconstructed timeline](input-timeline.json) explains how the reports were coalesced. The logs do not time the observer's journal write separately from other causes of publisher delay.

### Editor during playback

| Launch | First MIX, ms | Switches above 8 ms | Later maximum, ms | Current result |
| --- | ---: | ---: | ---: | ---: |
| Mac · Studio | 9.7 → 8.5 | 1/60 → 1/60 | 4.4 → 4.0 | Unverified |
| Web · Studio | 9.2 → 8.4 | 1/60 → 1/60 | 6.2 → 5.8 | Audio verified, application failed |
| Web · River | 11.0 → 7.8 | 50/60 → 5/60 | 13.6 → 9.1 | Audio verified, application failed |
| Mac · River | 10.9 → 7.4 | 29/60 → 7/60 | 14.0 → 8.7 | Audio verified, application failed |

The four traces include **14/240** switches above 8 ms, down from 81/240 on the same job IDs. First MIX missed twice, both times in Studio. Subsequent River switches missed 12/118, down from 77/118. All 240 switches reported the view visible and transport playing. Mac Studio lost a process observation around a renderer exit, so its switch times are diagnostic only. On just the three positions with verified playback in both passes, the count fell from 80/180 to 13/180. All three still failed the application budget.

### Offline exports

| Launch | First export, ms | Second export, ms | Current PCM and WAV |
| --- | ---: | ---: | ---: |
| Mac · Studio | 2,747.1 → — | 2,658.2 → — | matched |
| Web · Studio | 2,686.8 → 2,679.5 | 2,656.7 → 2,592.7 | matched |
| Web · River | 26,055.1 → 25,751.6 | 26,060.0 → 26,102.6 | matched |
| Mac · River | 26,326.2 → 27,248.4 | 26,290.8 → 26,168.1 | matched |

Both exports on each of the four project positions matched the fixed PCM and WAV fingerprints. The invalid Mac Studio position receives no duration credit. Three valid input launches matched their source PCM and rendered WAV references twice. The Mac FLOW input result is unverified. Overall parity across all eight positions is therefore unverified. Dashes mean no qualified rate or no verified frame count. Timings on editor-only failures are descriptive.

[River](https://github.com/sandwichfarm/wubl/issues/239) previously had about 8.4% longer warm exports than Rust + INC. Studio exports were about 35–38% shorter. The single bounded review found that all eight River instruments need per-block reports. It identified no general implementation defect that explains the timing difference. The existing bounded refill and report intervals remain intact. These observations cannot establish a relative speed or CPU result.

The frozen evidence predates the documentation push. Linux, Windows and Wubl Live results belong to the [draft checks](https://github.com/sandwichfarm/wubl/pull/208/checks). No release, registry publication or website update was performed.
