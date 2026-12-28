# Editing and live input

[Study overview](../README.md) · [Archived runs](../runs/)

**85 of 96 slots verified.** 96 selected attempts started. The journal lists 24 failed, 0 unavailable and 0 unstarted. It retains 0 earlier interrupted attempts. The operator marks this series incomplete and the entire study incomplete. Completion records evidence coverage. Audio quality, UI and resource eligibility have separate checks.

A is the original JavaScript engine with the INC loopback. C is Rust with NAP-FLOW. D is the retained standalone iframe build. I is the candidate iframe build. Web runs muted Chromium. Desktop uses the packaged macOS application with a paced native test clock.

The main tables read **A → I**. Timing and cost medians compare the same available rounds. Brackets give the number of contributing pairs out of three. A dash means unavailable. Positive percentages indicate a favorable median of paired changes. Missing observations stay in the scheduled counts.

**†** marks a descriptive result that includes an unverified start, a dirty pair or missing PCM agreement. It cannot establish a gain. The UI budget and throughput gate have independent verdicts.

## Complete scene exports

| Host | Clean edits | PCM | First frames/s | Warm frames/s | Warm gain | Favorable | Rate gate | Within UI budget |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | unverified | 0/3 | — | — | — | — | unverified | unverified |
| Desktop | no | 3/3 | 186548 → 186300 [3]† | 190447 → 191495 [3]† | +0.68% [3]† | 3/3 | not-met | no |

Only the second export in each settled session enters the warm rate gate. It needs all three clean matched edits, byte-identical WAV and PCM, gains in all three pairs and at least 5% median gain. The operator checks UI separately. This gate alone cannot establish overall application or routing success.

Each editing export requests 839,225 stereo frames of 48 kHz, 16-bit PCM. The timer stops when Studio returns the drained WAV. Verification and copying have separate timestamps. Frames per second use the requested frame count divided by measured product time. Rate gain is 100 × (A time / I time − 1) at equal work.

## Coverage and exclusions

| Host | Fixture | Started | Recorded | Failed | Unavailable | Partial | Missing | Unverified | App / graph start | CPU / main / memory |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | settled | 12 | 6 | 6 | 0 | 0 | 0 | 6 | 6 / 4 | 4 / 4 / 6 |
| Desktop | settled | 12 | 0 | 12 | 0 | 0 | 0 | 0 | 0 / 1 | 0 / 0 / 0 |
| Web | immediate | 12 | 11 | 1 | 0 | 0 | 0 | 1 | 0 / 11 | 11 / 11 / 11 |
| Desktop | immediate | 12 | 11 | 1 | 0 | 0 | 0 | 0 | 0 / 11 | 11 / 0 / 0 |
| Web | locked | 12 | 11 | 1 | 0 | 0 | 0 | 1 | 11 / 11 | 11 / 11 / 11 |
| Desktop | locked | 12 | 11 | 1 | 0 | 0 | 0 | 1 | 11 / 11 | 11 / 11 / 11 |
| Web | adaptive | 12 | 11 | 1 | 0 | 0 | 0 | 1 | 11 / 11 | 11 / 11 / 11 |
| Desktop | adaptive | 12 | 11 | 1 | 0 | 0 | 0 | 1 | 11 / 11 | 11 / 11 / 11 |

Each row contains 12 planned slots across four arms. Partial combines interrupted, incomplete and running attempts. Missing means unstarted. Unverified overlaps the status columns. Clean start counts use the driver and independent observer respectively. Input uses observer coverage for both. The last column counts steady CPU rates, main rates and memory observations. A masked immediate start remains unverifiable even with clean independent coverage.

## CPU and concurrent memory

| Host | Fixture | Total | Saving | Main | Saving | Footprint mean | Peak | RSS mean | Peak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | settled | — | — | — | — | — | — | — | — |
| Desktop | settled | — | — | — | — | — | — | — | — |
| Web | immediate | 990.2 → 924.2 [3]† | +6.37% [3]† | 334.5 → 268.3 [3]† | +19.58% [3]† | 1283 → 1399.7 [3]† | 1458.1 → 1459.2 [3]† | 1619 → 1568.7 [3]† | 1646.6 → 1607 [3]† |
| Desktop | immediate | 1245.9 → 1184.5 [3]† | +4.92% [3]† | — | — | — | — | — | — |
| Web | locked | 281.2 → 316.5 [2] | -12.47% [2] | 92.1 → 100.8 [2] | -9.38% [2] | 783 → 759 [2] | 845.3 → 825.2 [2] | 1080.9 → 1013.5 [2] | 1086.1 → 1017.1 [2] |
| Desktop | locked | 372.5 → 354.8 [2] | +4.52% [2] | 109.2 → 98.5 [2] | +9.22% [2] | 742.4 → 720.1 [2] | 800.6 → 798.2 [2] | 763.6 → 717.9 [2] | 768.3 → 720.5 [2] |
| Web | adaptive | 288.9 → 301.5 [2] | -4.3% [2] | 92.4 → 96.7 [2] | -4.65% [2] | 792.3 → 785.9 [2] | 847 → 828.4 [2] | 1079.8 → 1018.8 [2] | 1084.8 → 1022.3 [2] |
| Desktop | adaptive | 337.1 → 381.4 [2] | -13.02% [2] | 94.6 → 106.6 [2] | -12.44% [2] | 740.1 → 760.8 [2] | 810.2 → 799.1 [2] | 765.3 → 717.9 [2] | 769.8 → 720.3 [2] |

Tree and editor main CPU use milliseconds per delivered audio second. Physical footprint and resident memory use MiB. Means are time weighted. Peaks are maxima of simultaneous sums within a trial. The table shows medians of those trial peaks. Per-role CPU and GPU memory are in the resource tables.

These descriptive rates require shared graph and process boundaries, a verified steady interval, complete processor and lane spans, clean independent coverage and actual consumption at 48 kHz. Intentional rests count. Rates are withheld on failure, dirty starts, masked steady quanta, clipping or incomplete delivery. Editing must cover at least 96% of the requested frames. A masked legacy start stays visible separately. Dynamic sessions differ in delivered length. These rates cannot replace the registered locked-playback CPU gate.

Tree totals require lifecycle reconciliation and terminal coverage. Strict totals, roles and memory additionally require stable membership. Editor main uses the page thread clock. A missing Darwin check is flagged and requires unambiguous renderer identity. Divergent clocks withhold the estimate. Thread and process categories overlap. Driver and observer costs stay outside application CPU.

| Host | Cut | Tree ms | Main ms | Tree ms/wall s | Main ms/wall s | Footprint MiB | RSS MiB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Web | 0–300 s | — | — | — | — | — | — |
| Web | 15–300 s | — | — | — | — | — | — |
| Desktop | 0–300 s | 371386 → 350217.6 [2]† | — | 1237.9 → 1167.4 [2]† | — | — | — |
| Desktop | 15–300 s | 353427 → 332138.8 [3]† | 99833.7 → 80362.3 [3]† | 1240.1 → 1165.4 [3]† | 350.3 → 282 [3]† | 1323.2 → 1352.6 [3]† | 1349.2 → 1362.4 [3]† |

The two settled cuts above use the process clocks. The 15-second marker has no independent mixer cursor. Its rates use measured wall seconds. Immediate full includes startup, so the 24-second comparison uses steady boundaries only. Process windows around export include verification work. The product timer stops before that work begins.

## Timing and reliability

Four-number groups show the median trial p50, p95 and p99 and the largest observed maximum on the same matched rounds. The maximum is a sample statistic. Dispatch starts at scheduling and ends at the final validated commit. Signed headroom is measured at sink admission. Negative values are late.

| Host | Fixture | Dispatch to commit, ms | Headroom p01, frames | Minimum, frames | First result, ms | Tail diagnostic |
| --- | --- | --- | --- | --- | --- | --- |
| Web | settled | — | — | — | — | unverified |
| Desktop | settled | 4.2 / 7.6 / 13.8 / 32 → 4.2 / 6.2 / 10.9 / 42.7 [3]† | 1280 → 1408 [3]† | -256 → -256 [3]† | 6.9 → 12.7 [3]† | not-met |
| Web | immediate | 4 / 6.5 / 10.3 / 27.5 → 4 / 6.3 / 9.3 / 21 [3]† | 1792 → 2048 [3]† | 768 → 1024 [3]† | 4.8 → 8.8 [3]† | unverified |
| Desktop | immediate | 4 / 7.4 / 13.2 / 35.4 → 4.1 / 6.1 / 11.4 / 20.1 [3]† | 1280 → 1408 [3]† | 384 → 640 [3]† | 5.5 → 6.6 [3]† | unverified |
| Web | locked | 1.05 / 2.05 / 3.1 / 4.1 → 1.1 / 2.15 / 3.05 / 4.8 [2] | 2176 → 2048 [2] | 2048 → 1792 [2] | 11.15 → 7.5 [2] | unverified |
| Desktop | locked | 0.9 / 2.15 / 3.15 / 5.2 → 0.85 / 1.95 / 3.35 / 5 [2] | 1920 → 1856 [2] | 1792 → 1408 [2] | 7.9 → 10.6 [2] | unverified |
| Web | adaptive | 1.15 / 2.1 / 3.2 / 4.5 → 1.1 / 2.2 / 3.45 / 4.7 [2] | 1408 → 1152 [2] | 1280 → 768 [2] | 7.85 → 7.2 [2] | unverified |
| Desktop | adaptive | 0.85 / 1.95 / 3 / 4 → 0.95 / 2.2 / 3.2 / 6.6 [2] | 896 → 832 [2] | 768 → 384 [2] | 8.5 → 7.15 [2] | unverified |

The diagnostic applies the registered tail rule to these dynamic cells. Each trial uses the coarser clock or cursor tick. A difference within one tick remains unresolved. Each tail needs all three observations, a median gain of at least −1 tick and fewer than half adverse. Any negative minimum fails. Missing clocks, incomplete or masked coverage can leave the result unverified. The primary capacity verdict stays in the overview.

## Switching editors during playback

| Host | Fixture | Command, ms | Over 8 ms | First MIX | Two frames p99 | Dispatch lateness p99 | Capture FIFO p99 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Web | settled | — | — → 3/3600 (0 skipped) | — | — | — | — |
| Desktop | settled | 3.9 / 5.1 / 5.5 / 9.7 → 3.8 / 5.2 / 5.5 / 9.9 [3]† | 3/3600 (0 skipped) → 3/3600 (0 skipped) | 9.5 → 9.8 [3]† | 17.4 → 17.5 [3]† | 3.39 → 3.43 [3]† | 85.3 → 81.3 [3]† |
| Web | immediate | 5 / 6.3 / 10.1 / 10.8 → 4.9 / 5.9 / 9.7 / 10.1 [3]† | 3/288 (0 skipped) → 3/288 (0 skipped) | 10.1 → 9.7 [3]† | 34.3 → 28 [3]† | 3.41 → 3.42 [3]† | 41.5 → 46 [3]† |
| Desktop | immediate | 4.1 / 4.9 / 9.7 / 9.9 → 4 / 5 / 9.9 / 10.3 [3]† | 3/288 (0 skipped) → 3/288 (0 skipped) | 9.7 → 9.9 [3]† | 20.9 → 21.7 [3]† | 3.39 → 3.53 [3]† | 45.4 → 42.7 [3]† |

A 64-processor looping scene alternates MIX and ARRANGE every 250 ms, with a track sidechain and live vocoder. The settled observation lasts 300 seconds and the immediate observation lasts 24 seconds. The command timer includes one microtask. The 8 ms budget includes the first MIX switch. The over-budget column counts observed commands in verified trials on each arm independently. Two animation frames allow a display update. Physical presentation remains unknown.

## Live notes

| Host | Policy | Horizon ms | Checked / output / censored | Engine ms | Software output ms | Plan gap p99 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Web | locked | 40 → 40 | 36 / 36 / 0 → 24 / 24 / 0 | 51.13 / 56.48 / 56.48 / 59.15 → 48.46 / 53.81 / 53.81 / 53.81 [2] | 83.3 / 88.44 / 88.44 / 91.75 → 78.03 / 84.41 / 84.41 / 84.41 [2] | 11.85 → 12.55 [2] |
| Desktop | locked | 40 → 40 | 36 / 36 / 0 → 24 / 24 / 0 | 52.16 / 56.41 / 56.41 / 56.46 → 51.46 / 56.31 / 56.31 / 56.36 [2] | 50.57 / 55.64 / 55.64 / 55.94 → 50.23 / 55.59 / 55.59 / 55.67 [2] | 12.55 → 12.5 [2] |
| Web | adaptive | 20–30 → 20 | 36 / 36 / 0 → 24 / 24 / 0 | 35.13 / 40.48 / 40.48 / 43.15 → 29.79 / 35.14 / 35.14 / 37.81 [2] | 67.25 / 72.58 / 72.58 / 74.84 → 61.51 / 66.5 / 66.5 / 70.31 [2] | 11.85 → 12.5 [2] |
| Desktop | adaptive | 20–30 → 20–30 | 36 / 36 / 0 → 24 / 24 / 0 | 28.79 / 35.08 / 35.08 / 35.13 → 30.48 / 39.77 / 39.77 / 45.21 [2] | 27.38 / 33.74 / 33.74 / 34.08 → 28.99 / 38.83 / 38.83 / 43.66 [2] | 12.5 → 12.7 [2] |

The input fixture warms Poly and Saturate for 14 seconds, then schedules 12 presses per run. Counts give verified track and master windows, finite software output estimates and censored estimates on each arm, out of 36 planned presses. Missing trials supply no notes. The output distribution requires 12 finite estimates per trial. Individual observations remain in the note tables.

The engine clock measures onset at the track tap. Both track and master check every 14,400-frame window. Attack must arrive within 512 frames. Pre-roll and final release peaks must stay below 0.001, the last lead block at or below 0.0001, and both hold peaks above 0.01. A bypass handoff checks continued processing and release. The 40 ms lock permits at most 2,432 target frames on Web and 2,560 on desktop. Adaptive targets must stay within 20–150 ms.

Web estimates use advancing AudioContext output timestamps. Desktop uses callback start, sample offset and reported delay. Neither measures physical keyboard, DAC or speaker latency. Scheduler gaps measure time between plan calls. Press intervals describe the scripted sequence. These control sessions do not inject worker loss. The separate 250 ms held-note recovery limit cannot be evaluated here.

## Candidate against the other iframe baselines

| Host | Fixture | CPU C | CPU D | Commit p99 C | Commit p99 D | Warm or output p99 C | Warm or output p99 D |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Web | settled | +9.47% [1] | — | +16.36% [1] | +34.93% [2] | -21.45% [1] | -10.97% [2] |
| Desktop | settled | — | — | +12.1% [3]† | +21.01% [3]† | -19.01% [3]† | -15% [3]† |
| Web | immediate | +7.37% [3]† | +20.23% [2]† | +18.8% [3]† | +36.16% [2]† | -19.91% [3]† | -10.83% [2]† |
| Desktop | immediate | +7.76% [3]† | +18.33% [2]† | +7.32% [3]† | +27.5% [3]† | -21.27% [3]† | -16.46% [3]† |
| Web | locked | +2.13% [2] | -8.51% [2] | +19.33% [2] | +15.87% [2] | +0.2% [2] | +3.76% [2] |
| Desktop | locked | +1.69% [2] | +4.98% [2] | -20.06% [2] | -3.65% [2] | +0.07% [2] | -2.8% [2] |
| Web | adaptive | -7.7% [2] | -0.91% [2] | -15.62% [2] | -6.53% [2] | +9.36% [2] | +9.62% [2] |
| Desktop | adaptive | -11% [2] | -14.07% [2] | -10.34% [2] | -2.4% [2] | +13.87% [2] | +13.26% [2] |

Columns C and D show I relative to each control. Positive means less steady tree CPU per delivered second, lower dispatch p99, higher second-export throughput for editing, or lower software output p99 for input. Immediate export results remain descriptive. The CSVs also include A–C, A–D and C–D.

## Evidence tables

| Table | Rows | Contents |
| --- | --- | --- |
| [slots.csv](slots.csv) | 96 | Schedule, attempt and prior interruption, failures, build and raw digests, graph flags, clocks and processing tails |
| [phases.csv](phases.csv) | 288 | Startup, steady and drain spans, exact frame counts, dispatch, headroom, mixer and failure counters |
| [resources.csv](resources.csv) | 888 | Process clock and memory eligibility, roles, lifetime coverage, wall, delivered and exported denominators |
| [edits.csv](edits.csv) | 48 | Sidechains, editor cadence, visibility, JavaScript, frame opportunities, capture and two render timings |
| [products.csv](products.csv) | 192 | Each WAV, timing boundary, measured headers, output length and identity |
| [input.csv](input.csv) | 48 | Live onset distributions, available clocks, note validity, bypass handoff and parity |
| [notes.csv](notes.csv) | 576 | All 12 press positions per input trial with attack, release, requested lead, clock and sample evidence |
| [contrasts.csv](contrasts.csv) | 48 | Operator gates by host, fixture and contrast, plus margin diagnostics |
| [matches.csv](matches.csv) | 144 | Every scheduled pair, exclusion, coverage and paired tail decision |
| [timing-pairs.csv](timing-pairs.csv) | 2496 | Processing, editing, offline throughput and input metrics by trial and pair |
| [cost-pairs.csv](cost-pairs.csv) | 1632 | Steady CPU per delivered second by role, wall rates, total costs, physical footprint and RSS |
| [window-pairs.csv](window-pairs.csv) | 1548 | Other measured process cuts, including the 15–300 s window and both exports |
| [note-pairs.csv](note-pairs.csv) | 864 | Individual press positions matched by host, policy, round and ordinal |

In paired files, r1 through r3 follow the published order. Change is after minus before. Gain uses the declared favorable direction and a positive baseline. Missing values and zero-base percentages remain blank. The n and percentN fields distinguish available differences from available percentages. Descriptive changes can include dirty matched trials. Check matches, exclusions and independent gates before interpreting a gain.

The editor and input WAV products use different timing boundaries. Input measures through creation of the byte buffer and retains the byte count and WAV digest. Absent header fields remain blank. Only the independent master estimate enters output distributions. The legacy track estimate is diagnostic. The public tables classify exclusions and preserve source digests.

Schedule SHA-256 `eab9b2dcdca50bdf404fbdf54f0d243f074a8ac9ccbd88cc88bb98fa80a708e5`  
Harness SHA-256 `0f600621e5512c82760a80ff03ceb26a13b3eaaeab172ecf935168644748b24c`
