# What failed and how to reproduce it

The starting point is [Wubl f272cd52](https://github.com/sandwichfarm/wubl/commit/f272cd52a5ecdd3dbab35a4b447241e315fdf693). Its [earlier measurements](../integration/measured.md) used the same application at [5c79ae02](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c). The new [release record](README.md) reports the current checks separately. The [diagnostic controls](processor-controls.json) include discarded experiments and adverse results. The examples below are focused fault reproductions. They do not measure capacity.

## Processor stop on Ubuntu

The [failed site job](https://github.com/sandwichfarm/wubl/actions/runs/52345175970/job/161904017732) stopped at [the admission journey](../../../../tests/e2e/flow-processor.mjs) before Play. The default headroom scene in [#223](https://github.com/sandwichfarm/wubl/issues/223) runs in a later command. This failure involved 32 Acid instruments and 32 Saturate inserts, including four reviewed processor placements.

- All 64 sessions existed. No mounts or admissions were pending. Acid on track index 21 had already produced 236 accepted blocks. The watchdog saw 1,512 ms without another accepted reply. The later snapshot counted 110 pulls still outstanding on that source.
- The engine showed 25 streaming, 38 starved and one stopped. The published counts were 24, 39 and one. Of 3,310 sampled jobs, 2,767 had already ended before the audible cursor. The mixer had counted 9,352 xruns. A status refresh could not restore this audio.
- During a renderer stall, real worklet clocks queue in order. With the transport stopped, each old clock could fill a target that had already passed. Requests competed with usable work, the mixer missed deadlines and sufficiently late replies could lose their job after the one-second retention period. Only an accepted block advances the watchdog. The CI snapshot cannot identify the original delaying event or distinguish every expired reply from an absent reply.

[04fef7ba](https://github.com/sandwichfarm/wubl/commit/04fef7bafe80490ca4cfeb2b8811f671112bfc1c) advances the stopped Web audition frontier past fully elapsed intervals when the context is over a block ahead of the notification. It preserves the partly playable block, authentic clock and meter events, held releases, pending edits and the existing watchdog. Playback, capture, native scheduling and offline rendering keep their previous policy. A discarded approach skipped a still-playable attack at frame 5,048 when the cursor was at 4,736.

Run [worklet.test.ts](../../../../apps/studio/test/worklet.test.ts) for deterministic queued clocks, preview, live keys, release, panic, transitions and a genuinely hung insert. Run `node tests/e2e/flow-processor.mjs` with Chromium, Firefox and WebKit on the built Studio. Use `node tests/e2e/headroom.mjs` separately for the summed-bus scene.

For a controlled reproduction, pause the page once inside the final readiness callback, leave the worklet running, then apply the original readiness guard. Record dispatch time against `AudioContext.currentTime`. A 400 ms pause yielded 36 → 0 plans already over at dispatch and 1,362 → 370 peak jobs. Some individual downstream stages still started late. Counts at chain completion precede strip processing and cannot prove mixer delivery.

For the delivery check, tap acceptance by instance ID and the final mixer post by track and frame. On the first Play, listen to 24,000 stereo frames of master audio. Count complete in-window intervals starting at the pre-Play frontier. Each requires all 64 processors and all 32 mixer posts before the interval begins. With a 240 ms pause, all 64 published as streaming on both versions. Before the fix 801 jobs remained at that point and 0 of 42 intervals were fully on time. The reviewed pump left 75 jobs and delivered 41 of 41 on time. Both unstalled checks delivered 41 of 41. The count depends on the frontier at capture. A nonzero master and zero missing listen frames alone had missed the partial result.

The short 24,000-frame observation can fall inside existing load quiet. It shows useful work reaching the host post, without establishing per-track consumption. A separate 6.5× stress control made the distinction clear. Readiness went from 12 to 64 streaming processors and peak retained jobs fell from 3,552 to 357. **No terminal chain finished on time on either version** (0 of 9,629 and 0 of 1,730 over different observation lengths). That is a failed audio control.

### First Play in Firefox

[The additional release check](../../../../tests/e2e/flow-processor-playback.mjs) starts a separate cold scene, with no delay injection or prior export. Run `node tests/e2e/flow-processor-playback.mjs` after building Studio. It preserves the same refusal and placement checks, then requests 96,000 stereo frames. At least one full 512-frame interval beyond the initial frontier and quiet boundary must have 64 distinct accepted sessions, 32 distinct track posts observed by their start time and a nonzero master sample. The fixed capture must be finite and complete, with original sessions intact and no new losses, skips or xruns. The worklet can reject a gap before its meter update arrives. Timely host posts cannot acknowledge physical output or individual ring consumption.

In development, Chromium and WebKit delivered 94 and 95 qualifying intervals respectively with zero recorded gaps. The [frozen attempt](playback.json) delivered 94 and 96 on those engines. [Firefox 159.0](https://github.com/sandwichfarm/wubl/issues/240) failed the listen for a missing block. The command exited 1. The original independent admission and offline check passed in all three engines. An earlier combined probe stopped in Firefox and never reached WebKit. Two builds overlapped part of that observation. The failure also occurred in isolation, including with the per-block observers removed and only the ordinary Studio master capture active.

| Matched Firefox diagnostic | Starting build | Stopped-audition fix alone |
| --- | ---: | ---: |
| Host lag at first Play | 605.3 ms | 58.7 ms |
| Lag at listen rejection | 765.3 ms | 208.0 ms |
| Last 40 host clock intervals, mean, 10.67 ms nominal | 12.025 ms | 11.65 ms |
| Accepted rows containing all 64 processors | 85 | 86 |
| Completely elapsed track posts | 2,724 / 2,724 | 2,756 / 2,756 |
| Missing frames in the first unmasked interval | 128 | 128 |

The worklet clocks stayed contiguous. The host fell behind during playback on both builds, even as all 64 processors remained streaming. The matched instrumentation adds work. It identifies missed audio, without isolating the cost of a particular module. Extending the audition jump to active playback could discard musical events. The watchdog, lead, scheduling policy during Play and original CI commands remain unchanged.

## Scheduled notes and live sidechains

[The input timeline](input-timeline.json) reconstructs the earlier sealed Web and packaged Mac logs. The [note fixture](https://github.com/sandwichfarm/wubl/issues/233) used scheduled Poly notes through Saturate. The [live sidechain](https://github.com/sandwichfarm/wubl/issues/232) has a separate capture FIFO.

On Mac, row 737 reached the mixer at frame 513,536. The next clock delivered to Studio was 517,632, a 4,096-frame jump. Dispatches were 91.9 ms apart. Native 128-frame callbacks continued throughout. The previous rendering frontier was 516,096, three blocks behind. The normal locked-horizon restart at 519,168 added another three blocks. The six skipped plans account for exactly 24 empty mixer quanta, or 3,072 frames. Fifteen counted as xruns. Nine fell in recovery quiet time. Four more quiet quanta already had coverage. The 30 missing graph observations span processing stages and are not another set of missing frames.

Seven absent clocks and three missing meter windows match coalescing before the renderer. The native telemetry loop publishes the newest clock. The observer synchronously drains its journal on this thread. Timestamps precede the write, so they cannot distinguish an observer delay, stdout backpressure or thread descheduling. The trace cannot establish a specific shipping lock fault, physical dropout or acoustic latency.

A deterministic calibration used [the real native mixer](../../../../apps/desktop/audio/src/mixer.rs) and [publisher](../../../../apps/desktop/audio/src/main.rs), a constant nonzero lane and 56 callbacks. Lock the horizon at 40 ms, queue five 512-frame blocks ahead at cursor 513,536, then run 32 callbacks before the publisher returns. Drain the pending reports, run three more callbacks, issue the recorded quiet through the first restart block and enqueue both restart blocks. With normal servicing there were 14 clocks, seven meters, zero missing frames and zero xruns. With the delay there were seven clocks, four meters, 3,072 missing frames and 15 xruns. This demonstrates the effect of delayed publication without identifying its original trigger. No lead time, counter, observer or transport rule changed.

[55802162](https://github.com/sandwichfarm/wubl/commit/55802162850be4a927913bfe732d68b91014afdd) tests a six-block skip followed by two short reads on all three live readers. They receive no stale sidechain during the gap and resume on chunk nine. All 13 raw chunks survive. There is one resync, one underflow, 4,096 discarded FIFO frames and 1,536 left. Disabling existing skip compensation reproduced stale capture.

On Web, both scheduled-note sessions delivered all 12 windows. The historical dispatch p99 went from 3.599999964 to 3.699999988 ms. The difference exceeded one measured page-clock tick by approximately 0.0000000596 ms. Headroom p01 fell from 2,304 to 2,048 frames. The 256-frame difference was present at dispatch, before processing, from clock phase 256 versus 0 modulo 512. The 399 candidate intervals entered the mixer with the same 2,048 frames they had at dispatch. These observations cannot establish a processor-cost regression. Both original margin failures stand.

### Frozen Mac observations

The [sealed application report](measurements.json) has two invalid entries. A missing row in its failure list cannot establish success. [This separate record](invalid-observations.json) retains the raw rejection reasons without changing the report or admitting a rate.

**Scheduled notes.** The original readiness and setup checks completed. The two processors still reported streaming at the end of startup. Row 793, notified at 499,712, submitted in 1.8 ms. Row 827 was the next dispatch, 376.3 ms later at clock 517,632. There were 1,279 of 1,313 expected clock notifications and 640 of 656 expected meter windows. The scheduled frontier at 502,272 lay 30 blocks behind. The normal restart added three blocks. Rows 794 through 826 never received a plan. The native timing data reported zero over-budget callbacks.

The mixer quiet command failed the original open-counter check. The observer also recorded queue exhaustion. Its usual graph report was absent. The failed graph retained planner columns and the native journal retained 7,716 packets. Their hashes appear in the [independent readback](mac-input-headers.json). No raw user audio is published.

- In the 132 quanta from frame 502,272 up to 519,168, all 124 available records show lane zero expected and absent. Of these, 113 preceded recovery quiet and 11 fell inside it. The immediately adjacent quanta before and after the interval had a contribution.
- Eight 128-frame observations covering frames 516,352 up to 517,376 are absent from the journal. This 1,024-frame hole is a telemetry loss. The 121 reported startup xruns and 16,896 unplanned frames are independent evidence. None supplies the missing mixer observations.
- The observer uses a bounded queue of 128 reusable packets. The telemetry thread drains the queue and also sends new clocks. Exhaustion establishes a drain backlog. The [oldest outstanding buffer](mac-input-diagnostic.json) had been held for at least 338.706875 ms. This lower bound uses the callback that acquired the first of the 128 outstanding buffers and the final callback recorded before the hole. The records do not time the writer, pipe or scheduler separately. Both affected Mac runs next reported frame 517,632. The data do not establish a common blocking operation.
- Twelve source-note checks passed, zero master windows qualified and no native output timestamp was available for those notes. No input render pair qualified. The control completed all delivery checks, so only the standalone side invalidated this pair.

**Studio.** A non-editor renderer left the process census during the steady window. Around 5,502.7 ms after the boundary, one of 293 process samples lost a member and the cumulative tree counter went backwards. The exit event followed within a millisecond and the parent reported the waited child at the next observation. This is the [renderer exit accounting problem](https://github.com/sandwichfarm/wubl/issues/218). The raw capture recorded all 720,000 steady frames and matching render digests, but the original interval stays invalid. The 8.5 ms first MIX measurement is retained as a budget miss. No process or export rate is credited.

## Rust and Wasm

[The original coverage job](https://github.com/sandwichfarm/wubl/actions/runs/52345175970/job/161904017723) missed FIFO lines 66 and 138. [e9191abf](https://github.com/sandwichfarm/wubl/commit/e9191abf5a525f35ed1f7c84a71ad1d7552bde06) exercises pre-roll interrupted before any successful read, and contiguous delivery below the target after a single skip. Real Wasm FIFO coverage went from 136/138 to 138/138. The combined Wasm gate went from 8,232/8,234 to 8,234/8,234 in the committed focused worktree. No source mapping, exclusion or production Rust changed.

## Editor switching

[The 8 ms budget](https://github.com/sandwichfarm/wubl/issues/237) covers first use. Before editing, a Chromium recording traced the real preset change through the first microtask. A separate observation checked the resulting visible view. The River switch destroyed a 2,688-cell roll and immediately rebuilt 768 cells on return. The original traced transitions took 10.4 ms into MIX and 8.3 ms back, including 1.81 and 2.04 ms of style and layout. Source-mapped samples showed Svelte effect teardown and cell construction. Studio first MIX included 1.94 ms of synchronous geometry work and creation of 38 strips.

[1bac6adc](https://github.com/sandwichfarm/wubl/commit/1bac6adcf01e83fd41f0398c0758346e59b37007) retains a previously visited [piano roll](../../../../apps/studio/src/ui/Roll.svelte) while playing. Hidden rolls are inert, with drawing, keys and gestures suspended. Independent review identified a velocity drag that could survive a switch. A real second press crossing the bar changed an earlier velocity to 6. [56573596](https://github.com/sandwichfarm/wubl/commit/565735967dc71b4293bc5fdffcf093ba3363e9c8) terminates the gesture on lost pointer capture. All three engines preserved the edited velocity after the correction.

The first integrated audit on [8aaf1b2d](https://github.com/sandwichfarm/wubl/commit/8aaf1b2dd15dd02de7dbfe7fa8738aebc5fdf5cf) failed at 150 of 153 changed executable application lines. The focused set omitted the surface branch and Svelte erased two read-only prop declarations. [6d30474b](https://github.com/sandwichfarm/wubl/commit/6d30474b7de823d8cd26d53ac1d9ee15c4447530) restores the original roll interface and gives the [pane](../../../../apps/studio/src/ui/roll-retention.svelte.ts) its own mount decision. Drawing can unsubscribe while gestures still edit the current store. The additional interaction test verifies selected module ownership and a connected frame, a hidden grid, maximisation, close, an empty slot and the original note on return. The revised focused browser replay covered 111 of 111 changed lines, using the original compiler maps. All nine focused assertions passed in each engine.

[37bf5331](https://github.com/sandwichfarm/wubl/commit/37bf5331b2be4d3d2eb0be5b7edc807f10667e10) constructs fixed [mixer](../../../../apps/studio/src/ui/Mix.svelte) controls once per strip, shares derived fields and installs two synchronous hover listeners at the root. During first construction, listener registrations fell from 210 to 2, clones from 644 to 352 and append calls from 341 to 78. The same 2,367 elements and 399 accessible labels were present at the first microtask. Four static mixer crops matched pixel for pixel. Moving labels and live status were checked separately. Route choices, edits, scroll position, selection and inactive gestures were exercised across all three engines.

| Short Chromium diagnostic | First MIX | Subsequent seven switches | Time to second animation frame opportunity |
| --- | ---: | ---: | ---: |
| Studio before | 9.6 ms | 3.5–5.1 ms | 31.8 ms |
| Studio with both changes | **8.8 ms** | 3.5–5.0 ms | 24.9 ms |
| River before | 9.7 ms | 5.0–7.3 ms | 20.2 ms |
| River with both changes | 6.1 ms | 2.6–4.4 ms | 31.5 ms |

These focused runs had zero reported xruns, skips or losses. The two-frame interval depends on refresh phase and cannot establish presentation time. These probes predate the final pane change. They did not reproduce the historical frequency of slow River switches. The registered full-length results appear in [the release record](README.md).

The final first-use profile still showed strip construction and synchronous scroll restoration. Omitting zero scroll writes moved a layout past the timer. Reducing ordinary routing reads from 38 to one left Studio at 8.8 ms. Both experiments were discarded. No pane is built before first use. The [interaction](../../../../tests/e2e/interactions.mjs) and [mixer](../../../../tests/e2e/mixer.mjs) journeys check the retained gestures and immediate controls.

## Torus preset history

The [Ubuntu journey](https://github.com/sandwichfarm/wubl/issues/238) saw undo depth 13 → 15 on Aurora. Six independent parameter messages followed by a scene save could straddle the 300 ms Studio surface gesture window. Even in a fast application, the first scheduled parameter observed a partially updated project. The job had no per-message timestamps.

Pausing the host for 330 ms between controls produced 3 → 5 entries locally. [db0b1bfd](https://github.com/sandwichfarm/wubl/commit/db0b1bfd08be88cb8a6c369f6cc4414a90276b0a) applies the scene and validated changes in one edit. The same pause gave 3 → 4, with one callback. The [journey](../../../../tests/e2e/torus.mjs) checks the project at every scheduled control independently of timing. Undo before echo, reload, malformed changes, repeated scenes, recovery ownership and the maximum UI-created preset bank are covered. The transient control list stays out of project state. The old gesture and undo clocks are unchanged.

Only the current verified Torus handle can use the new path. Of 50 current HTML files, 49 remain identical. The previous 5,622,408-byte Torus is preserved under its original digest with its original mediated controls. All 255 prior approvals match field for field. The [archive](../../../../packages/host/history/README.md) now holds 256 releases assembled from 263 compressed pieces. The old trial Torus still lacks mediated controls.

## Offline rendering

[River](https://github.com/sandwichfarm/wubl/issues/239) took 8.46% longer on Web and 8.42% longer on Mac for the earlier warm exports. Studio took 34.63% and 37.61% less time. These descriptive changes used four, four, four and three matched pairs respectively. No complete application comparison qualified. Both renders in every listed pair matched exact frame count, layout, PCM and WAV.

All eight River sources report per block. There are no inserts, return buses or master effects. [The guest predicate](../../../../packages/device/src/offline-spans.ts) and [Studio eligibility](../../../../apps/studio/src/audio/offline-spans.ts) preserve the individual reporting intervals. This explains why span grouping is unavailable. It does not isolate a defect behind the timing difference. The bounded refill is unchanged. The review stopped without an export optimization.
