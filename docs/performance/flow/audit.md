# What a 512-frame block cost in five Wubl architectures

**The first standalone iframe path removed two local deliveries and added seven full-plane moves.** It also discarded the graph’s permission to move the last reader’s input. The tests separated buffer handling, scheduling and placement. In the 64-device JavaScript experiment, the frame-only candidate still took 3.53% longer than original INC. Moving four reviewed effects to separate workers brought elapsed time 6.09% below INC and increased readiness time 17.60%.

These are unpaced device experiments from 25–26 December 2026. They leave out Studio’s planner, mixer, live input, painted editor and exporter. The [application comparison][matrix] requires separate results for original INC, retained FLOW and the corrected implementation, including a relay control at identical placement.

## Frozen paths

| Path | Wubl revision | Engine and route |
| --- | --- | --- |
| A | [7023da45][a] | JavaScript + NAP-INC with Kehto and an inert shell endpoint. Primary baseline |
| B | [a156c42b][b] | Rust + NAP-INC. Same guest route, different engine and host integration |
| C | [fcdf6ae9][c] | Rust + Kehto NAP-FLOW. Earlier direct transferable path |
| D | [622bcff3][d] | Rust + standalone iframe using [FLOW 7187499][v]. Regression baseline |
| E | [622bcff3][d] | Same pin, standalone Wasm in a dedicated worker |

The [historical application archive][history] used [73fd8bb5][d0] with [FLOW 0d125fb][v0] for its standalone iframe, compiled and mixed arms. Those binaries precede D and E. The [Rust migration][rust-pr] underlies [Wubl’s draft][wubl-pr]. The [earlier compiled experiment][compiled-pr], [standalone protocol][flow-pr] and [selector proposal][selector-pr] address distinct questions. A selector describes the requested binding. It grants no execution privileges.

## Follow one insert

One PCM plane is 512 stereo Float32 frames, 1,024 samples or 4,096 bytes. The fully wet insert has a separate output, one outstanding request, default host placement and no sidechain, events or reports. Counts cover dispatch through Studio’s finite check, excluding DSP, downstream mixing and setup.

At 48 kHz and 120 BPM the untimed probe sent Saturate frame 48,000 with a last-reader grant, then 48,512 as a loan. The probes ran the release handles through the equivalent host check. Chromium 159.0.8154.6, Firefox 159.0 and WebKit 27.2 agreed on both nonzero output digests over 108 returned blocks. Ten incomplete Chromium observations were excluded from crossing counts. One initial WebKit worker launch failed before processing. A later run allowed local blob workers and installed instrumentation earlier. The [capture extract][data] includes a complete pair per engine and path.

| Per successful insert | A | B | C | D | E |
| --- | ---: | ---: | ---: | ---: | ---: |
| Processing MessagePort deliveries | 4 | 4 | 2 | 2 | 2 |
| Of those, local relays | 2 | 2 | 0 | 0 | 0 |
| Extra deferred tasks / worker notices | 0 / 0 | 0 / 0 | 1 / 0 | 0 / 0 | 0 / 2 |
| Receiving tasks after the initiating call | 4 | 4 | 3 | 2 | 4 |
| Chromium cross-thread / cross-process deliveries including notices | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | 4 / 0 |
| Granted caller input detached | Yes | Yes | Yes | No | No |
| Browser PCM snapshots, grant / loan | 3 / 4 | 3 / 4 | 0 / 1 | 0 / 0 | 0 / 0 |
| Explicit PCM moves, planes | 0 | 0 | 0 | 7 | 7 |
| Full passes outside DSP including moves, checks and clear | 2 | 2 | 1 | 10 | 10 |
| Fresh backing requests ≥4 KiB, first / second call | 1 / 0 | 1 / 0 | 1 / 1 | 8 / 7 | 6 / 6 |
| Chromium bytes in those requests, second call | 0 | 0 | 4,096 | 28,808 | 24,760 |
| Guest Wasm export calls, excluding the engine | 0 | 0 | 0 | 0 | 5 |

A snapshot counts a structured-clone obligation. Transfer proves detachment of the named allocation. Neither reveals physical browser copies, allocator elision, GC time or OS context switches. The backing counts exclude smaller objects, views and implicit receiver storage. Other browsers or graphs can place frames differently.

| Responsibility | A and B | C | D | E |
| --- | --- | --- | --- | --- |
| Route and metadata | Four object serializations and decodes. Shell → Kehto → guest → Kehto → shell | Two object deliveries, four payload inspections and normalization. One scheduled drain for a new queue | Work and Result each encode and decode CBOR plus framing | Work encoded and decoded twice across wire and mailbox. No Result duration |
| Correlation and pressure | Established channel, Studio job and governor. No per-block transport ID or alarm | Kehto credit and cancellation, Wubl pending table and expiry | Generation, ordinal, interval, reservation, recent completions, Wubl pending maps and expiry. [Session limits][old-session] of 256 requests and 16 MiB, plus an [adapter queue][old-queue] | D plus worker admission, independent watchdog and termination |
| Trust checks | Window, identity, capability, channel, schema and finite return | Current session, authorization, payload, deferred private callback and finite return | Pinned admission, monitored opaque frame, bounds, credit, exact peak evidence and finite return | Static admission, private memory, declared regions, matching result and supervision. External code requires separate metering |
| Allocation and GC exposure | Routing envelopes, cloned typed arrays and reusable scratch | Fresh output, key arrays, descriptors and transfer lists | 18 source-level backing requests including 11 for CBOR on the fractional-duration branch | 20 JS buffer sites including key encoding. Guest allocations are separate |
| Work per sample | One scratch clear and one final exponent check | One final exponent check | Four DataView conversions, two other checking loops, three bulk moves and a clear | Seven moves including two conversions, two more checks and a clear. Two checks run inside moves |

**A and B.** The [inert endpoint][inert] sends the request to local Kehto. [A][a-send] and [B][b-send] can donate the main allocation on this first hop. Kehto forwards a snapshot, the guest posts [reusable output][scratch] by clone and Kehto forwards another snapshot. The two local deliveries remain on the host renderer.

**C.** [The caller][c-send] transfers an eligible input straight to the guest. The callback used `scheduler.postTask` in Chromium and Firefox and a zero-delay timer in WebKit. [The SDK][c-reply] replies with a fresh transferred destination.

**D and E.** [Studio][stage] grants ownership. [DeviceHost][d-send] forwards the flag. [DeviceFlows.pull][d-drop] drops it on the standalone branch. Both transfer a 4,184-byte Work record while the original 4,096-byte input remains attached. Chromium recorded a 4,144-byte D reply with duration and a 4,128-byte E reply without it. The seven moves below account for 28,672 logical PCM bytes per insert.

| Move | D iframe | E compiled |
| --- | --- | --- |
| 1–2 | [Serialize main][profile] into a fresh snapshot, then [join it to Work][wire] | Same |
| 3–4 | [Slice away private framing][guest], then [read into Float32 storage][pcm] | [Build the ABI packet][mail], then [write it into private memory][direct] |
| 5 | [Copy rendered scratch][sdk] into the borrowed output | [Slice the guest result][direct] after the call |
| 6–7 | [Join output to Result][wire], then [decode to a fresh host plane][profile] | Same |

E queries the two regions before and after `flow_call`. [Begin and end notices][watch] cross to the supervisor independently. Both D and E repeat [a finite scan][finite] after validating every returned sample.

## Costs outside the endpoint

[Clock and dispatch][clock] advance the planner, collect events and create a job for each track. With a 40 ms lock and mixer cursor 48,640, the Web target is 51,072. A frontier of 50,688 issues frames 50,688–51,199. Clock and dispatch delays can reduce that nominal 2,048-frame lead. [Accepted replies][settle] advance the same job through inserts. Taps and waiting sidechains read before strip processing, delay, bus handoff and the final mixer submission. B–E call the Rust engine synchronously through Wasm and materialize [plan views][plan] in JS. A’s desktop mixer already used Rust.

The **source-derived** Web interval below combines 32 independent instrument → insert chains without active strips or buses.

| Per 512 frames | A | B | C | D | E |
| --- | ---: | ---: | ---: | ---: | ---: |
| Guest port deliveries | 256 | 256 | 128 | 128 | 128 |
| Additional drains or notices | 0 | 0 | 64 | 0 | 128 |
| Browser PCM snapshots, planes | 160 | 160 | 0 | 0 | 0 |
| Explicit guest transport moves, planes | 0 | 0 | 0 | 320 | 320 |
| Explicit moves including Web rings and output, planes | 32 | 33 | 33 | 353 | 353 |

D and E each move three planes for a source and seven for an insert. At nominal rate the adapter alone moves 117.19 MiB/s of logical samples. All paths add 32 [worklet posts][backend], one reverse clock and a meter report every other block. A writes [JS rings][js-ring] and mixes to browser outputs. B–E write [Wasm rings][wasm-ring] and [copy the final mix][mix] across four 128-frame quanta. A 10.67 ms DSP interval spans four 2.67 ms mixer deadlines. Offline export bypasses this playback handoff.

### What survived the desktop migration

- Batched native mixing, bounded queues, coalesced clocks, [first-wave pacing][pace], recovery, editor virtualization, indexed planning and identity-strip shortcuts survived. [Electron][electron] still scans and copies each ordinary plane into a 4,110-byte packet. [Native intake][intake] checks and decodes it before [ring admission][admission]. A demand of 32 finished tracks means 3,000 such packets per second.
- [The original graph][a-bus] copied a bus source only if a later reader survived synchronous dispatch and the mixer would detach the source. For a simple sum of `m` separately arriving sources, this meant `m−1` Web snapshots and none on desktop or export. B–E [ignored that distinction][b-bus], [imported every needed source][d-bus] and copied the sum back. Empty returns could trigger 32 [history removals][forget] despite zero track compensation. In this example, adding eight clock and planning calls, 64 reply actions and 32 reader queries gives a subtotal of 136 renderer-side Wasm calls before separate worklet and guest calls.
- The [independent sink worker][stage-relay] lost direct channel ownership. In C–E two stages added four worker/renderer messages. Co-locating the [runtime and sink][combined] avoids them. This option was off in the main comparison.
- Standalone built new records around reusable requests and scratch. The [calibration proxy][proxy] still measured two local clones. A missing compiled duration could enter [load estimates][load] as zero. Neither proxy measures actual transport demand.

### Where the old harness lost evidence

The [old transport timer][old-timer] included SDK work. Its aggregate clock included validation and output copies that its batch clock omitted. Some [editing observers][edit] were installed after Play. The [receipt hook][probe] could credit a response before proving graph acceptance and used a potentially stale native clock. An [unseen ring][idle] could report no missing frames. In four [historical desktop runs][limitations] with 64 standalone iframe devices, all 360,768 steady sends had credited replies, yet the mixer recorded 166 late submissions and 230 missing ring quanta. Counts from simultaneous rings can overlap. They cannot establish a duration of silence.

The [replacement observer][sink] separates Play, startup, steady playback and drain. It checks planned work, admissions, actual coverage, signal and master output. [Process accounting][account] separates thread CPU from process CPU and reconciles process identity, exits, detached helpers, simultaneous footprint and RSS. Surviving-PID deltas lose short-lived work. A launch or a zero underrun counter alone cannot prove capacity.

## What the prototypes established

All timing below used muted headless Chromium 159.0.8154.6 on an Apple M4 Max, 16 logical processors, 48 GiB and macOS 15.6. A fresh page ran each trial on AC power. The 100 µs clock can return zero for a short request. Compare medians of batch elapsed time divided by measured waves. One wave ends at the last accepted reply across all chains.

### Delivery and complete SDK calls

The raw experiment echoed one plane with no DSP. The full endpoint used the real device route and SDK, a deterministic clip kernel, matched caller checks and sample verification after timing. Lowercase `a` keeps the original INC checks. The matched A, B and C controls add the generated-audio rule. Each timed batch ran 375 waves after 96 raw or 64 SDK warmups. All values are µs per wave.

| Representation | Echo, 12 rounds | One clip, 10 rounds | 8 chains, 8 rounds | 32 chains, 6 rounds |
| --- | ---: | ---: | ---: | ---: |
| a · INC with loopback | 53.73 | 58.13 | 373.07 | 1,525.07 |
| A · INC with matched checks | — | 58.27 | 384.40 | — |
| B · Rust tree INC with matched checks | — | 58.53 | — | — |
| C · NAP-FLOW with matched checks | — | 58.80 | — | — |
| D · Retained packed FLOW | 58.67 | 79.87 | 547.07 | 2,593.20 |
| S · Structured fields + transfer | 44.67 | 58.27 | 426.80 | 2,458.93 |
| X · Binary metadata + transfer | 42.67 | 59.73 | 443.20 | 2,533.07 |
| T · Fixed tuple + transfer | 44.53 | 57.73 | 425.47 | 2,472.67 |
| I · In-place tuple, fixture only | — | 57.20 | 417.20 | 2,638.80 |
| K · Tuple with cloned scratch | — | 58.00 | 425.87 | — |
| Bare guarded MessagePort | 43.20 | — | — | — |

Arm letters apply within one experiment. The binary echo reused a 40-byte header. The SDK allocated a 32-byte one. Bare echo omitted addressing. The fastest echo lost to ordinary fields in the complete SDK. Across 12 separate synchronous batches, encoding Work metadata took 4.23 µs with no events and 16.93 µs with four notes. Structured cloning that metadata took 0.88 and 1.79 µs. A view took 0.029 µs, a slice 0.598, a finite scan 0.500 and DSP clipping 1.336. These 44 measured layers overlap.

Separate placement traces found all 64 guest frames sharing one Chromium renderer main thread. The structured candidate deferred every callback. [Guarded][guard] inline dispatch and captured primitives reduced guest CPU from 2.407 to 1.685 ms per wave across two diagnostic runs. INC used 1.414 ms. A microtask alone exposed the private message event in a failed pilot. Reusing cleared output also failed a Node lifetime test. Writing through an earlier callback’s saved view changed a later published sample from 0 to 2.

### Selected JavaScript endpoint

Six matched rounds used 32 [Acid][acid] → [Saturate][saturate] chains, 64 opaque frames, 64 warmups and 375 measured waves. All arms used identical DSP definitions. Each timed wave included a comparison of every effect output word with a precomputed oracle, including signed zero. Ready ends when all devices report readiness and their patch commands are sent. Values are milliseconds. Percentiles use nearest ranks within trials and medians across trials. Maximum is the largest observation.

| Arm | Mean wave | p50 | p95 | p99 | Maximum | Ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| a · Original INC | 8.240 | 8.50 | 8.80 | 10.50 | 13.50 | 193.25 |
| A · INC with matched checks | 8.237 | 8.45 | 8.80 | 10.40 | 13.20 | 192.20 |
| D · Retained FLOW | 9.458 | 9.60 | 10.20 | 11.50 | 12.70 | 201.75 |
| T · Specialized frame | 8.527 | 8.80 | 9.10 | 9.50 | 11.10 | 205.25 |
| Z · Four supervised JS effects | 7.738 | 8.00 | 8.30 | 8.70 | 10.60 | 227.40 |
| z · Z with two local deliveries | 7.802 | 8.00 | 8.40 | 9.05 | 10.00 | 226.95 |

Z beat original INC and D in six of six rounds, by paired medians of 6.09% and 18.18%. **Placement saved 9.27% against T. Removing the two local deliveries saved 0.95% against z.** The relay measures forwarding on candidate buffers. Original INC adds different serialization and authorization. The 10.60 ms maximum establishes neither a playback deadline nor a worst-case bound.

**Resource correction.** Four additional matched rounds observed eight active Chromium processes per trial. Against original INC, Z used 2.87% less CPU in those processes and 31.97% less host renderer main-thread CPU. Removing the relay saved 5.65% of observed CPU. Adding workers to T cost 0.81% more observed CPU and 4.31% more mean footprint. Later launch checks found two detached crash handlers outside that census. Their original costs are unknown. All prototype process CPU, footprint and RSS figures have incomplete coverage and must stay separate from application totals.

**Compiled control.** Six matched rounds used the same pinned Saturate guest, 128 warmups and 1,024 requests. Median batch time fell from 201.50 ms for E to 185.90 ms for a compact transfer and 178.00 ms for a direct private mailbox. The mailbox kept two PCM moves and improved elapsed time by a paired 11.98%. Median mount rose from 43.80 to 44.95 ms. No compiled guest participated in the JavaScript comparison.

## Design consequences

The following links point to the corrective implementation in Wubl and [FLOW f40b3873][f]. The timing tables above measured disposable prototypes.

- [`@sandwichfarm/flow`][session] owns negotiation, [bounded reservations][slots] and ordered completion. Its [structured messages][native] separate metadata from transferable buffers on one channel. [`@wubl/protocol`][new-profile] owns audio semantics, [`@wubl/host`][new-host] checks authority and [`@wubl/device`][new-sdk] renders. Studio supplies the interval and grant. `window.flow` preserves single-document authoring.
- A reviewed 512-frame playing insert with an exclusive full allocation, no events or sidechain and all samples within ±4 uses [scalar tempo][tempo], one input classification, direct typed views, a fresh zeroed destination and one trusted result scan. That branch needs zero explicit JS plane copies outside DSP. A new destination prevents retained aliases and preserves the immutable input. Views, envelopes, transfer lists, slots and queues still cost memory. [Checked delivery][checked] binds the validated storage to its live consumer.
- [Reader lifetime][readers] governs transfer. A full-size view alone cannot establish exclusivity. Borrowed whole planes require a browser snapshot. Slab slices and aliases require isolated storage. Dry paths, taps, fan-out, sidechains, recovery and [queued work][queue] retain independent data as required. A main sample outside ±4 triggers a [private main-plane copy][witness]. Only an unchanged value at its original channel and frame can exceed the generated limit. Nonfinite audio always fails.
- [Compiled processing][new-mail] copies each authorized input into private memory and the result out once. The host retains authority across all four ordered projection pairs. [Worker placement][placement] requires independently pinned code. The [bounded policy][policy] permits four supervised JS effects at 32 eligible inserts. External HTML remains behind [metered QuickJS][strict]. Older pins keep their original binding. Application tests still need to measure classification, rich event traffic, supervision, graph retention and sink deadlines together.

## Recompute the published cells

The [source and raw records](prototypes/README.md) include all 23 endpoint series, individual wave order, the raw transport comparisons, layer probes, the selected process study and excluded launch diagnostics.

The [JSON extract][data] contains all 326 ordinary-clock batches in the named cells, selected wave histograms, 44 layer timings, build hashes, CPU observations, browser capture details and exclusions. It omits unrelated workloads, precision mirrors, individual samples and wave order. The original disposable overlays are identified by digest. This extract supports numerical replay. Run the following beside it with Python 3.

```python
import json
from statistics import median

with open("prototype-evidence.json") as source:
    studies = json.load(source)["series"]
for name, study in studies.items():
    by_arm = {}
    for pair, arm, ms, *extra in study["rows"]:
        by_arm.setdefault(arm, {})[pair] = (ms, extra)
    for arm, runs in by_arm.items():
        assert len(runs) == study["rounds"]
        batch = median(ms for ms, _ in runs.values())
        if name == "selected":
            waves = [[x for x, n in e[-1] for _ in range(n)] for _, e in runs.values()]
            assert all(len(w) == 375 for w in waves)
            tails = [median(w[i] for w in waves) for i in (187, 356, 371)]
            ready = median(e[0] for _, e in runs.values())
            print(arm, batch / 375, *tails, max(w[-1] for w in waves), ready)
        elif name == "wasm":
            print(arm, batch, "ms per batch")
        else:
            print(name, arm, 1000 * batch / study["blocks"], "µs per wave")
    if name == "selected":
        for candidate, control in ["Za", "ZD", "ZT", "Zz", "Ta"]:
            delta = [100 * (t / by_arm[control][i][0] - 1) for i, (t, _) in by_arm[candidate].items()]
            print(candidate, control, round(median(delta), 2), "%")
```

[a]: https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21
[b]: https://github.com/sandwichfarm/wubl/commit/a156c42bf0063e6f0444003263940ca2ffe05460
[c]: https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2
[d]: https://github.com/sandwichfarm/wubl/commit/622bcff337c4a3961cfdd46c9473301751502d6d
[v]: https://github.com/sandwichfarm/flow/commit/71874992069f69f76759d7f5665f0b3f2ef11838
[d0]: https://github.com/sandwichfarm/wubl/commit/73fd8bb55fecdb7022f3adad8d08d6338d8a3704
[v0]: https://github.com/sandwichfarm/flow/commit/0d125fb742f6549a13f739204c9c1024bd5c2527
[matrix]: ../../../tests/bench/standalone/README.md
[history]: historical/README.md
[limitations]: historical/limitations.md
[data]: prototype-evidence.json
[rust-pr]: https://github.com/sandwichfarm/wubl/pull/196
[wubl-pr]: https://github.com/sandwichfarm/wubl/pull/208
[compiled-pr]: https://github.com/sandwichfarm/wubl/pull/177
[flow-pr]: https://github.com/sandwichfarm/flow/pull/1
[selector-pr]: https://github.com/dskvr/nips/pull/32
[inert]: https://github.com/sandwichfarm/wubl/blob/7023da45137667b2fc06129a4b33eb51a95f6f21/packages/host/src/index.ts#L203-L251
[a-send]: https://github.com/sandwichfarm/wubl/blob/7023da45137667b2fc06129a4b33eb51a95f6f21/packages/host/src/index.ts#L332-L380
[b-send]: https://github.com/sandwichfarm/wubl/blob/a156c42bf0063e6f0444003263940ca2ffe05460/packages/host/src/index.ts#L333-L381
[scratch]: https://github.com/sandwichfarm/wubl/blob/7023da45137667b2fc06129a4b33eb51a95f6f21/packages/device/src/core.ts#L153-L164
[c-send]: https://github.com/sandwichfarm/wubl/blob/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2/packages/host/src/device-flow.ts#L85-L103
[c-reply]: https://github.com/sandwichfarm/wubl/blob/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2/packages/device/src/runtime.ts#L36-L69
[stage]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/module-router.ts#L440-L476
[d-send]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/host/src/index.ts#L228-L254
[d-drop]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/host/src/device-flow.ts#L132-L159
[profile]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/protocol/src/audio-flow.ts#L77-L146
[wire]: https://github.com/sandwichfarm/flow/blob/71874992069f69f76759d7f5665f0b3f2ef11838/web/src/wire.ts#L69-L95
[guest]: https://github.com/sandwichfarm/flow/blob/71874992069f69f76759d7f5665f0b3f2ef11838/web/src/guest.ts#L57-L64
[pcm]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/protocol/src/audio-flow-pcm.ts#L37-L67
[mail]: https://github.com/sandwichfarm/flow/blob/71874992069f69f76759d7f5665f0b3f2ef11838/web/src/wasm/mailbox.ts#L43-L58
[direct]: https://github.com/sandwichfarm/flow/blob/71874992069f69f76759d7f5665f0b3f2ef11838/web/src/wasm/direct.ts#L56-L65
[sdk]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/device/src/flow.ts#L45-L79
[watch]: https://github.com/sandwichfarm/flow/blob/71874992069f69f76759d7f5665f0b3f2ef11838/web/src/wasm/worker.ts#L19-L35
[finite]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/host/src/pcm.ts#L7-L16
[clock]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/studio.ts#L583-L789
[settle]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/studio.ts#L816-L884
[plan]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/engine/src/planner-block.ts#L72-L140
[backend]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/backend.ts#L133-L142
[js-ring]: https://github.com/sandwichfarm/wubl/blob/7023da45137667b2fc06129a4b33eb51a95f6f21/packages/worklet/src/pcm-rings.ts#L72-L95
[wasm-ring]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/worklet/src/mixer.ts#L84-L100
[mix]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/worklet/src/memory.ts#L79-L93
[electron]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/desktop/bridge.cjs#L62-L75
[intake]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/desktop/audio/src/main.rs#L350-L377
[admission]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/desktop/audio/src/mixer.rs#L689-L758
[a-bus]: https://github.com/sandwichfarm/wubl/blob/7023da45137667b2fc06129a4b33eb51a95f6f21/packages/engine/src/routing.ts#L475-L491
[b-bus]: https://github.com/sandwichfarm/wubl/blob/a156c42bf0063e6f0444003263940ca2ffe05460/packages/engine/src/routing.ts#L429-L434
[d-bus]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/rust/routing/src/graph.rs#L197-L215
[forget]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/engine/src/routing.ts#L450-L456
[combined]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/host/src/runtime-sink-worker.ts#L3-L24
[proxy]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/calibration.worker.ts#L15-L21
[load]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/load.ts#L282-L304
[probe]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/tests/bench/sweep/probe.mjs#L57-L132
[idle]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/rust/worklet/src/pcm.rs#L149-L162
[sink]: ../../../tests/bench/standalone/capacity-recorder.md
[account]: ../../../tests/bench/standalone/process-accounting.md
[session]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/session.ts#L100-L142
[slots]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/reservations.ts#L47-L103
[native]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/native.ts#L151-L176
[new-profile]: ../../../packages/protocol/src/audio-flow-native.ts
[new-host]: ../../../packages/host/src/device-flow.ts
[new-sdk]: ../../../packages/device/src/flow.ts
[tempo]: ../../../packages/protocol/src/audio-flow-tempo.ts
[checked]: ../../../packages/host/src/device-handle.ts
[readers]: ../../../rust/routing/src/planes.rs
[queue]: ../../../packages/host/src/flow-queue.ts
[witness]: ../../../packages/protocol/src/audio-flow-spans.ts
[new-mail]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/work.ts#L73-L103
[placement]: ../../../packages/host/src/flow-placement.ts
[strict]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/strict/interpreter.ts#L27-L55
[old-session]: https://github.com/sandwichfarm/flow/blob/71874992069f69f76759d7f5665f0b3f2ef11838/web/src/session.ts#L59-L109
[old-queue]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/host/src/flow-processor.ts#L145-L185
[stage-relay]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/packages/host/src/sink-worker-core.ts#L96-L134
[guard]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/event-guard.ts#L4-L25
[policy]: ../../../apps/studio/src/audio/effect-placement.ts
[f]: https://github.com/sandwichfarm/flow/commit/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e
[pace]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/apps/studio/src/audio/startup-pacing.ts#L42-L79
[old-timer]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/tests/bench/flow-diagnostics/probe.mjs#L86-L109
[edit]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/tests/bench/sweep/workload.mjs#L93-L120
[acid]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/devices/acid/src/device.ts#L139-L191
[saturate]: https://github.com/sandwichfarm/wubl/blob/622bcff337c4a3961cfdd46c9473301751502d6d/devices/fx-saturate/src/device.ts#L159-L192
