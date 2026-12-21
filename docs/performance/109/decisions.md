# Playback decisions for [wubl #109](https://github.com/sandwichfarm/wubl/issues/109)

## What a musician can do

Open **LOAD** in the status bar during playback. The estimate combines measured device work and delivery deadlines. A value above 100% means the current workload is over the estimated budget. A negative p5 margin means some blocks reached the mixer after their deadline. The display refresh target is independent of audio scheduling.

- Hover over or focus a module before adding it. The browser uses its measured cost when available and labels an estimate based on Poly otherwise. An empty track has no instrument DSP. The estimate covers an added module. Replacing an insert or instrument can remove work, so the browser identifies a replacement separately.
- **FREEZE** offers the most expensive eligible timeline track. It names the track and keeps that choice stable while the control is active. Unfreeze to edit it again. The studio never freezes tracks automatically.
- Leave **Adaptive quality** off for full requested detail. Enabling it allows a temporary one-step reduction on an instrument that advertises SKETCH, PLAY and RENDER. The governor changes one module at a time. Recovery and opt-out restore the latest requested setting, including automation. The saved project and offline renderer keep the original settings.
- A manual horizon lock wins over automatic changes. A short lock trades less buffering for tighter deadlines. **RECALIBRATE** reruns the background measurement after a machine or power-mode change.
- If **Input gaps** rises with zero XRUNs, check the LIVE source. The mixer can receive a valid block with silence on its sidechain. The counter adds buffer underflows and overflows since arming. One event can affect multiple blocks while capture refills. The governor holds off on voluntary lead increases during live sidechain use. A manual setting and emergency recovery after starvation can still change the lead.

Agents can call `playback_performance` with `check` for a report or use `project` with a module kind to estimate an addition. To preview a whole chain, supply a one-based `track` instead. The **Duplicate track** menu shows the same estimate, counting unbypassed inserts and omitting frozen devices. The Poly label indicates a reference cost for at least one unmeasured module. The report lists device cost by track, pressure, delivery time, margin, callback budget, routing, XRUNs and freeze blockers. The `quality`, `recalibrate` and `freeze` actions are explicit. The [tool contract](../../../apps/studio/src/agent/tools-health.ts) describes units and opt-in behavior.

## How close are the load estimates?

The [projection test](../../../tests/bench/sweep/projection.mjs) adds Saturate to the first track, then duplicates that entire chain. It repeats these edits as the song grows. It starts at the same bar at each stage, holds 40 ms, keeps adaptive quality off, allows two seconds to settle and samples the live load for five seconds. The [nine sessions](runs/projection.jsonl.gz) cover three runs per host on [this build](https://github.com/sandwichfarm/wubl/commit/bf06092e906d5cbfbf60b39a5a00d4518f13df9c). The calibration worker measured a median 50.4 µs for the four-voice Poly reference and 3.7 µs for transport.

Across 54 edits, projected load was within **0.76 percentage points** of the subsequent load at the median. Using the prior load without accounting for the addition would have missed by 3.12 points. All processors stayed active, every track produced signal and each stage recorded zero mixer XRUNs.

| Edit | Modules | Prior load | Estimate | Observed | Median error | Largest error |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add Saturate | 16 → 17 | 12.5% | 13.1% | 15.4% | 1.5 | 2.5 |
| Duplicate track | 17 → 20 | 15.4% | 18.3% | 18.7% | 0.7 | 1.6 |
| Add Saturate | 34 → 35 | 28.7% | 31.1% | 30.9% | 0.4 | 0.8 |
| Duplicate track | 35 → 39 | 30.9% | 36.5% | 37.9% | 0.7 | 1.6 |
| Add Saturate | 69 → 70 | 61.1% | 63.5% | 63.5% | 0.6 | 3.4 |
| Duplicate track | 70 → 75 | 63.5% | 71.5% | 75.3% | 3.4 | 4.7 |

Errors are absolute percentage points for paired edits. Each load column shows its own median. The first addition uses the Poly fallback. The other 45 edits use measured costs for all involved kinds. Projections tended to run low, especially when duplicating the heaviest chain. They help plan an edit but cannot guarantee a glitch-free result as the song or competing work changes.

## Checking a freeze recommendation

In all [nine sessions](runs/freeze.jsonl.gz), LOAD ranked PAD first among eligible tracks. The [test](../../../tests/bench/sweep/freeze.mjs) adds three Saturate inserts to that track and places eight bars of GROOVE. It plays 1.5 seconds of startup and six measured seconds before freezing, after freezing and after restoring the track. Each stage keeps the horizon locked to 40 ms with adaptive quality off. The table shows median process CPU across three sessions per host, with one full core equal to 100%.

| Host | Live | Frozen | Unfrozen |
| --- | ---: | ---: | ---: |
| Headless shell | 31.05% | 20.54% | 30.10% |
| Chromium | 37.81% | 24.95% | 35.71% |
| Packaged desktop | 46.24% | 32.86% | 44.90% |

Each stage produced signal on all four tracks and recorded zero mixer XRUNs. The user-approved freeze replaced five of ten processors with audio. Unfreezing restored all ten and the original song fingerprint. Capacity sweeps keep every processor live.

The sample check compares the cached track against an independent whole-song offline render tapped after the track’s effects. All 1,786,488 sample values matched exactly after compensating for 63 frames of effect latency. Omitting that alignment produced a peak error above 0.79. The trimmed tail stayed below 0.000001. The CPU measurements use real-time playback.

## Quality under pressure

The [reversible quality test](../../../tests/bench/sweep/quality.mjs) applied artificial renderer pressure while a real Piano played with a 40 ms lock. The [three host records](runs/quality.jsonl) cover the headless shell, full Chromium and packaged desktop. Each reported the same sequence.

1. With quality adaptation off, the display target fell to 15 fps. Piano kept the requested RENDER tier.
2. Opting in sent PLAY. Removing pressure returned the display target to 60 fps and sent RENDER.
3. While reduced again, changing the requested tier to PLAY sent SKETCH. Opting out restored PLAY.
4. An export during another live reduction matched the original WAV byte for byte. All six renders were 1,920,044 bytes with the same SHA-256 digest.

Opting out clears the temporary override. A live device receives the requested tier on its next render block. Offline rendering always uses the project and its automation. The reported refresh rate is the governor's target. The test verifies opt-in behavior and restoration. It does not measure paint throughput under a real overload.

A [disconnect test](../../../tests/bench/sweep/README.md#verify-reversible-quality) terminated the optional sink worker while the first PLAY change was in flight. It restored the requested RENDER patch immediately before or after recovery began, then queried the same Piano processor with `state.get`. In the first build the headless processor returned PLAY both times even though the project said RENDER. After [fixing the order of pending events](https://github.com/sandwichfarm/wubl/commit/931c6533c14c8ea1384d82e081ce78d1aae08fe9), all six combinations of host and restore timing returned RENDER. The [eight records](runs/quality-recovery.jsonl) include the two failures. The six successful state restorations still lost 22 blocks and recorded 84 XRUNs in total. A channel failure can interrupt audio.

A second race occurred when the governor selected PLAY between two blocks, then the musician opted out before the next render. On the first recovery build, the reconnect sent the canceled decision and the same Piano processor reported PLAY. Recovery now replays the last tier actually sent. The [withdrawal and restore records](runs/quality-withdrawn.jsonl) include the failing headless case and nine trials of the [corrected build](method.md). All three timings on all three hosts returned RENDER with adaptation off. The nine forced disconnections still lost 33 blocks and recorded 88 XRUNs in total.

A third disconnect test changed Piano's TOUCH parameter to −17, then interrupted the channel during a full patch restore. The processor kept −17 on all three hosts even though the quality tier was correct. The host now retains unconfirmed parameter changes until a later render on that channel returns. If the state includes opaque data or a sample change, it remounts the processor. The [paired fault records](runs/quality-state.jsonl.gz) show TOUCH returning to zero on all three hosts. This restored the control value but could not prevent a gap. Each build lost 11 blocks and recorded 44 XRUNs across those three forced failures. All four interruption timings restored the requested tier in the 12 candidate runs. The three ordinary quality tests still produced the original WAV.

## What shipped before this comparison

| Existing work | Effect on the experiment |
|---|---|
| [#134](https://github.com/sandwichfarm/wubl/pull/134) and [#137](https://github.com/sandwichfarm/wubl/pull/137) | Main already has cheaper playback UI, renderer health checks, XRUN reporting and timeline virtualization. Both arms include them. |
| [#153](https://github.com/sandwichfarm/wubl/pull/153) | Both arms already have the released runtime placement support and the INC rate fix. The [historical study](../../kehto-placement.md) used the earlier track limit. |
| [#162](https://github.com/sandwichfarm/wubl/pull/162) | Main has live listening and 64 track slots. The eight return slots and the per-window INC limit are separate. Compare the same layout on both builds. |
| [#169](https://github.com/sandwichfarm/wubl/pull/169) | The social worker remains in place. The playback comparisons do not attribute its savings to the new governor. |

## Implemented in the playback build

| Area | Decision and verification |
|---|---|
| Calibration and budgets | Time a four-voice Poly patch and the structured clones for two stereo messages in a worker. Cache the result for at most 30 days, invalidated by revision, browser identity, hardware concurrency, sample rate or block size. Use observed module costs, clock-handler load, outstanding work, p99 reply, p5 margin, XRUNs and native callback pressure. [Governor tests](../../../apps/studio/test/load.test.ts) cover stale data and recovery. The [matched run at 16 modules](live.md#adaptive-playback-at-16-and-32-modules) reached a 20 ms horizon on all three hosts. |
| Headroom and latency | Warn before an underrun, limit the size and frequency of increases, return buffering gradually and try a shorter lead after sustained headroom. Respect locks in both mixers. Defer voluntary growth while a live sidechain depends on the capture queue. The [input stress test](input.md) found underflows even with zero mixer XRUNs. During startup bound the number of pending blocks without moving the first note. See the [pacing trials](#trials-that-changed-the-implementation), [stopped-song recovery](live.md#changing-songs-while-stopped) and [startup tests](../../../apps/studio/test/startup-pacing.test.ts). |
| Quality and freeze | Add reversible live quality, track costs, an explicit freeze action and load projections. The [browser checks](../../../tests/e2e/performance.mjs) exercise the UI, agent actions, locking, freezing and unfreezing. In [three live reductions](#quality-under-pressure), all six exports matched. Comparative timing runs keep adaptive quality off. |
| UI and arrangement | Lower visual refresh from 60 to 30 or 15 updates per second under pressure. Keep editor state during playback, stop updates to hidden views and release them when playback stops. Cache preview geometry, index visible notes, reuse ordered musical events and avoid repeated lane scans. Recording follows the audio clock. In full Chromium, [layouts during metering](isolated.md#track-and-master-meters) fell from 60 to 7.9 per second and [timeline batches](isolated.md#timeline-playhead) from 12.9 to 0.2 ms. |
| PCM | Reuse scratch when the frame synchronously snapshots a reply. Give retaining callers independent blocks. Validate f32 data in place when owned, snapshot partial or shared buffers and transfer only after the last reader. Keep dry/wet, sidechain, bus, capture and encoded fallback readers intact. The [12,000-block f32 comparison](isolated.md#pcm-transfer-and-validation) took 118.38 → 53.90 ms in full Chromium. [Device tests](../../../packages/device/test/core.test.ts) include retained and detached blocks. |
| DSP, input and native mixing | Use block and span operations, batch the Rust mixer without reordering sample sums and remove redundant DSP work. The [64-ring mix at 48 kHz](isolated.md#native-mixing) took 65% less time. [Device](isolated.md#instrument-and-effect-cpu) and mixer outputs matched at three sample rates. |
| Fault detection | Count skipped, missing and out-of-order work. Reject gapped live captures by default. Fault probes can opt into a capture with the missing-frame count. Record native over-budget callbacks cumulatively across coalesced meter updates. The [forced 100 ms stall](live.md#desktop-stall-timing) still counted 168 starved track quanta at the median. |

## Trials that changed the implementation

These are development comparisons of intermediate builds, separate from the final capacity results. They explain choices between implementations. The numbers below compare only the alternatives in each trial.

| Trial | Observation | Decision |
|---|---|---|
| Prime voices before playback | At a 40 ms lock, the median startup XRUN count across three headless runs rose from 348 to 430 at 64 modules and from 1,014 to 1,536 at 80. | Drop prewarming. |
| Submit the first plan immediately | In twelve runs per arm at 64 modules, clean starts improved from 6 to 11. At 80 modules neither arm had a clean start in twelve attempts. | Pace early chains using actual replies and a clock-driven minimum instead. |
| Pace the first 12 blocks under the existing clock | Across [30 matched trials](runs/startup.jsonl.gz) with a 40 ms lock, clean runs from Play rose from 2 to 13. Under 2× page slowdown, 40 modules still missed at startup in all nine pairs and one paced run also missed in steady playback. | Keep bounded pacing and report startup and steady results separately. |
| Align every web clock report to absolute 512-frame boundaries | At 96 modules and a locked 40 ms, the headless shell went from three clean steady trials to two. Full Chromium stayed at two of three, with clean starts falling from two to one. | Keep the current clock phase. |
| Raise the horizon to at least 40 ms on every stop | All 24 restarts had zero mixer XRUNs. In the desktop trials the horizon on restart went from 30–40 to 50 ms. | Let measured pressure drive buffering after a stop. |
| Keep more Poly oscillator state in local variables | At 64 modules, three headless profiles showed median sampled allocation of 308 → 417 MiB/s. The corresponding unprofiled process CPU went from 81.4% to 83.6% of one core. | Keep the prior oscillator state representation. |
| Change Reverb damping arithmetic or use a separate object per tap | Damping changes varied around parity. The object-per-tap implementation was 4.3–5.8% slower in three 48 kHz comparisons. | Keep the original arithmetic and pack the delay lines together. |
| Add more hidden-frame animation throttling | Over five seconds of playback, none of 17 child frames ran animation callbacks in either Chromium binary with instrument surfaces hidden. | Leave those frames alone. Reduce work in the visible timeline, meters and editors. |

The pacing comparison used [the earlier code](https://github.com/sandwichfarm/wubl/commit/7abd63a) and [the first pacing change](https://github.com/sandwichfarm/wubl/commit/44bc751), with five measured seconds after two seconds of startup. It sampled 80 and 96 modules in the headless shell and desktop, 96 and 112 in full Chromium, and 32 and 40 at 2× in the headless shell. All points have three trials except 40, which has nine. At 80 on desktop, the number clean from Play rose from one to three. At 96 in the headless shell the median startup XRUN count went from 1,091 to 156. The final build also gives the first return and master block priority.

The [two scheduling probes](runs/scheduling.jsonl.gz) used [4079d8d](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6). For `clock`, the alternative reported after the quantum ending on a block boundary instead of every fourth quantum from worklet startup. The 18 trials covered eight seconds each at 80 and 96 modules in the headless shell and 96 in full Chromium. The worst interruption in Chromium was on the original clock, with 121,366 XRUNs. The aligned clock had a headless interruption of 76,933 XRUNs. This did not establish a reliable improvement.

[Timing 432 live notes](runs/onset-clock.jsonl.gz) showed the tradeoff. Aligning the clock moved median engine onset from 51.13 to 48.46 ms in both web hosts. Those 2.67 ms equal one 128-frame quantum at 48 kHz. All 28,824 requested replies arrived, with no gaps, and all 48 offline WAVs matched. The improvement on a light two-module patch came with worse startup at high load, so the clock change stays out. To repeat on each build, use the [onset command](method.md#matched-editor-and-onset-trials) with `HORIZON=lock WARMUP_MS=2000 PROBES=18` and six trials per browser.

For `restart`, the 16-module song first reached 20 ms. Stop playback, optionally raise the horizon, then resume at 64 modules on desktop and in the shell, 32 at 2× and 16 at 4× in the shell. These six-second trials test the effect of resetting the lead. One ordinary desktop trial exceeded the callback budget and one desktop pair lacked a final timing boundary. They contribute no capacity claim.

## Experiments and upstream dependencies

- **Independent sink worker** is opt-in. The released bridge permits the host side of authorized loopback sessions to advance eligible effects and deliver to the mixer. Direct delivery waits for a mixer lease. Studio retains the graph for dependencies such as sidechains and returns. A worker fault can lose audio while routes reopen. An uncertain note attack can retrigger during recovery.
- **Runtime placement and attached media port** are measured separately with [the pinned #572 build](../../../tests/bench/sweep/repro-572.md). Production still needs an authorized asynchronous device endpoint lookup in a released bridge. The worker experiment uses the existing runtime permission checks and leaves the production lockfile unchanged.
- **Host peers, guest buffer transfers, direct guest ports and sandboxed guest workers** depend on different upstream releases. The [placement ledger](../../kehto-placement.md#what-still-needs-an-upstream-release) links each dependency and specifies its acceptance conditions. Runtime sharding needs evidence that one worker is the limiting resource.
- **WASM** stays outside this change. The [wubl-specific DSP experiment](https://github.com/sandwichfarm/wubl/pull/179) covers the worker pool and the synchronous worklet and native ABI. [The portable napplet/web projection](https://github.com/sandwichfarm/wubl/pull/177) has a separate protocol, runtime and tooling path.
