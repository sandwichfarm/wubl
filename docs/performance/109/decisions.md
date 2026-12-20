# Playback decisions for [wubl #109](https://github.com/sandwichfarm/wubl/issues/109)

## What a musician can do

Open **LOAD** in the status bar during playback. The estimate combines measured device work and delivery deadlines. A value above 100% means the current workload is over the estimated budget. A negative p5 margin means some blocks reached the mixer after their deadline. The display refresh target is independent of audio scheduling.

- Hover over or focus a module before adding it. The browser uses its measured cost when available and labels an estimate based on Poly otherwise. An empty track has no instrument DSP. The estimate covers an added module. Replacing an insert or instrument can remove work, so the browser identifies a replacement separately.
- **FREEZE** offers the most expensive eligible timeline track. It names the track and keeps that choice stable while the control is active. Unfreeze to edit it again. The studio never freezes tracks automatically.
- Leave **Adaptive quality** off for full requested detail. Enabling it allows a temporary one-step reduction on an instrument that advertises SKETCH, PLAY and RENDER. The governor changes one module at a time. Recovery and opt-out restore the latest requested setting, including automation. The saved project and offline renderer keep the original settings.
- A manual horizon lock wins over automatic changes. A short lock trades less buffering for tighter deadlines. **RECALIBRATE** reruns the background measurement after a machine or power-mode change.

Agents can call `playback_performance` with `check` for a report or use `project` with a module kind for an estimate. The report lists device cost by track, pressure, delivery time, margin, callback budget, routing, XRUNs and freeze blockers. The `quality`, `recalibrate` and `freeze` actions are explicit. The [tool contract](../../../apps/studio/src/agent/tools-health.ts) describes units and opt-in behavior.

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
| Calibration and budgets | Time a four-voice Poly patch and the structured clones for two stereo messages in a worker. Cache the result for at most 30 days, invalidated by revision, browser identity, hardware concurrency, sample rate or block size. Use observed module costs, clock-handler load, outstanding work, p99 reply, p5 margin, XRUNs and native callback pressure. [Governor tests](../../../apps/studio/test/load.test.ts) cover stale and malformed data, gaps and recovery. |
| Headroom and latency | Warn before an underrun, limit the size and frequency of increases, return buffering gradually and try a shorter lead after sustained headroom. Respect locks in both mixers. During startup bound the number of pending blocks without moving the first note. [Architecture](../../01-architecture.md) and [startup tests](../../../apps/studio/test/startup-pacing.test.ts) cover scheduling and cancellation. |
| Quality and freeze | Add reversible live quality, track costs, an explicit freeze action and load projections. The [browser checks](../../../tests/e2e/performance.mjs) exercise the UI, agent actions, locking, freezing and unfreezing. All comparative timing runs keep adaptive quality off. |
| UI and arrangement | Lower visual refresh from 60 to 30 or 15 updates per second under pressure. Keep editor state during playback, stop updates to hidden views and release them when playback stops. Cache preview geometry, index visible notes, reuse ordered musical events and avoid repeated lane scans. Recording follows the audio clock. |
| PCM | Reuse scratch when the frame synchronously snapshots a reply. Give retaining callers independent blocks. Validate f32 data in place when owned, snapshot partial or shared buffers and transfer only after the last reader. Keep dry/wet, sidechain, bus, capture and encoded fallback readers intact. [Device tests](../../../packages/device/test/core.test.ts) include retained and detached blocks. |
| DSP, input and native mixing | Use block and span operations, batch the Rust mixer without reordering sample sums and remove redundant DSP work. [Isolated measurements](isolated.md) include parity checks at three sample rates. |
| Fault detection | Count skipped, missing and out-of-order work. Reject gapped live captures by default. Fault probes can opt into a capture with the missing-frame count. Record native over-budget callbacks cumulatively even when the renderer coalesces meter updates. |

## Experiments and upstream dependencies

- **Independent sink worker** is opt-in. The released bridge permits the host side of authorized loopback sessions to advance eligible effects and deliver to the mixer. Direct delivery waits for a mixer lease. Studio retains the graph for dependencies such as sidechains and returns. A worker fault can lose audio while routes reopen. An uncertain note attack can retrigger during recovery.
- **Runtime placement and attached media port** are measured separately with [the pinned #572 build](../../../tests/bench/sweep/repro-572.md). Production still needs an authorized asynchronous device endpoint lookup in a released bridge. The worker experiment uses the existing runtime permission checks and leaves the production lockfile unchanged.
- **Host peers, guest buffer transfers, direct guest ports and sandboxed guest workers** depend on different upstream releases. The [placement ledger](../../kehto-placement.md#what-still-needs-an-upstream-release) links each dependency and specifies its acceptance conditions. Runtime sharding needs evidence that one worker is the limiting resource.
- **WASM** stays outside this change. The [wubl-specific DSP experiment](https://github.com/sandwichfarm/wubl/pull/179) covers the worker pool and the synchronous worklet and native ABI. [The portable napplet/web projection](https://github.com/sandwichfarm/wubl/pull/177) has a separate protocol, runtime and tooling path.
