# kehto runtime placement: benchmarks

> These measurements use the earlier channel transport. The [current host](rust.md#module-compatibility) opens one local flow per module and needs no loopback endpoint.

kehto 0.40 (`@kehto/shell` 0.40.0, `@kehto/runtime` 0.33.0) can move its runtime (napplet ports, routing, ACL, NAP-INC) off the shell's main thread into a runtime worker, using `createShellBridge(adapter, { experimental: { runtimePlacement: 'worker' } })` (kehto/web#568). wubl updated to 0.40 in main placement. This page compares that update with the previous release, and with worker placement.

## Arms

| Arm | kehto | Placement | Build |
|---|---|---|---|
| **A** | shell 0.36.0 / runtime 0.31.1 | main | `main` at 181e370 |
| **B** | shell 0.40.0 / runtime 0.33.0 | main | this change |
| **C** | shell 0.40.0 + kehto/web#572 / runtime 0.33.0 | worker | B plus a `?kehto=worker` switch in `DeviceHost` (measurement only) |

C needs kehto/web#572 (`bridge.getIncEndpointId`). In worker placement `bridge.runtime` throws, and wubl's host reads each device's INC endpoint id from it to open the channel. Devices never emit an `inc.event`, so the host can't learn the id in-protocol either. Every C row was checked to have `runtimePlacement === 'worker'` and nonzero runtime-worker traffic.

## Method

- **Harness:** `tests/bench/sweep/` (`pnpm bench:sweep`), the same harness as #109. Headless shell (Chromium 159.0.8154.6) on an Apple M4 Max, run on the dense demo song "late tram home" with H locked at 40 ms and 512-frame blocks.
- The historical sweep duplicated the eight demo tracks to reach the original 32-track limit at 64 modules, then added effects. Current builds can use 64 tracks. See the [matched layouts](performance/109/method.md#song-and-counters).
- **Runs:** one fresh browser per run, 15 s of playback per run, 3 trials per point. The three arms run in random order within each trial and module count, so drift on the machine hits all three alike. 81 runs in all.
- **Shell main thread:** CPU ms per second of the renderer's main thread, from `ps -M`. In headless shell, the studio and every module frame share this thread.
- **Reply p99:** the time from the scheduler asking for a block to the last track's reply.
- **Glitches:** xruns are reported per trial, and "bad s" counts the seconds that contained one.

## Results (medians of 3 trials, per-trial values for xruns)

| modules | arm | shell main thread ms/s | renderer total ms/s | runtime worker busy ms/s (msg/s) | reply p99 ms | xruns | bad s | modules streaming |
|---|---|---|---|---|---|---|---|---|
| 16 | A | 176 | 234 | – | 4.0 | 0/0/0 | 0/0/0 | 16/16/16 |
| 16 | B | 177 | 235 | – | 3.9 | 0/0/0 | 0/0/0 | 16/16/16 |
| 16 | C | 177 | 266 | 16.0 (3006) | 3.8 | 0/0/0 | 0/0/0 | 16/16/16 |
| 48 | A | 432 | 562 | – | 5.7 | 0/0/0 | 0/0/0 | 48/48/48 |
| 48 | B | 436 | 565 | – | 5.7 | 0/0/0 | 0/0/0 | 48/48/48 |
| 48 | C | 404 | 590 | 37.2 (9022) | 5.3 | 0/0/0 | 0/0/0 | 48/48/48 |
| 64 | A | 563 | 702 | – | 7.5 | 0/0/0 | 0/0/0 | 64/64/64 |
| 64 | B | 556 | 694 | – | 7.3 | 0/0/0 | 0/0/0 | 64/64/64 |
| 64 | C | 503 | 721 | 47.6 (12026) | 6.7 | 0/0/0 | 0/0/0 | 64/64/64 |
| 68 | A | 648 | 805 | – | 9.1 | 0/0/0 | 0/0/0 | 68/68/68 |
| 68 | B | 693 | 853 | – | 9.2 | 0/0/0 | 0/0/0 | 68/68/68 |
| 68 | C | 612 | 850 | 49.1 (12780) | 8.2 | 0/0/0 | 0/0/0 | 68/68/68 |
| 72 | A | 760 | 914 | – | 16.1 | 0/0/0 | 0/0/0 | 72/72/72 |
| 72 | B | 798 | 954 | – | 17.9 | 0/0/0 | 0/0/0 | 72/72/72 |
| 72 | C | 729 | 984 | 54.2 (13531) | 10.5 | 0/0/0 | 0/0/0 | 72/72/72 |
| 76 | A | 881 | 1018 | – | 36.7 | 22/938/0 | 1/4/0 | 76/76/76 |
| 76 | B | 883 | 1026 | – | 42.9 | 0/250/104 | 0/1/1 | 76/76/76 |
| 76 | C | 837 | 1085 | 56.8 (14282) | 21.2 | **0/0/0** | **0/0/0** | 76/76/76 |
| 80 | A | 960 | 1099 | – | 162.4 | 7638/44570/174282 | 6/9/14 | 80/80/80 |
| 80 | B | 971 | 1113 | – | 101.1 | 12490/15988/140948 | 6/7/12 | 80/80/80 |
| 80 | C | 918 | 1175 | 58.7 (15032) | 42.3 | 2/22/534 | 1/1/1 | 80/80/80 |
| 84 | A | 1001 | 1134 | – | 1455.9 | all collapse | 11–13 | 84/53/54 |
| 84 | B | 1002 | 1130 | – | 1492.7 | all collapse | 12–13 | 84/54/37 |
| 84 | C | 1007 | 1258 | 55.9 (15649) | 704.9 | all collapse | 13 | 84/54/54 |
| 88 | A, B, C | ~1000 | 1124–1255 | – | ~1600 | all collapse | 10–12 | slow modules stopped |

```mermaid
xychart-beta
  title "Shell main thread ms/s vs modules (A 0.36 main, B 0.40 main, C 0.40 worker)"
  x-axis "modules" [16, 48, 64, 68, 72, 76, 80]
  y-axis "ms/s" 0 --> 1000
  line [176, 432, 563, 648, 760, 881, 960]
  line [177, 436, 556, 693, 798, 883, 971]
  line [177, 404, 503, 612, 729, 837, 918]
```

```mermaid
xychart-beta
  title "Reply p99 ms vs modules (A, B, C)"
  x-axis "modules" [16, 48, 64, 68, 72, 76, 80]
  y-axis "ms" 0 --> 170
  line [4.0, 5.7, 7.5, 9.1, 16.1, 36.7, 162.4]
  line [3.9, 5.7, 7.3, 9.2, 17.9, 42.9, 101.1]
  line [3.8, 5.3, 6.7, 8.2, 10.5, 21.2, 42.3]
```

## Reading

- **0.36 → 0.40 in main placement (A → B) shows no regression.**
  - Main thread, reply p99 and the breaking point match within trial noise. B's ~5% higher main thread at 68 and 72 modules isn't backed by its reply p99 or glitch counts.
  - Both A and B glitch at 76 modules in 2 of 3 trials and break at 80.
- **Worker placement (C) takes 5–11% off the shell main thread from 48 modules up.**
  - Reply p99 drops by about a third at 72 modules and by 40–75% at 76 and 80.
  - The glitch point moves from ~76 to ~80 modules. C was clean in all 3 trials at 76 and marginal at 80 (1 bad second per trial, against 6–14 for A and B).
  - Past that point, everything collapses at 84.
- **Worker placement costs CPU overall.**
  - Renderer total is 3–14% higher, because every block now crosses one more thread.
  - The runtime worker thread itself uses ~130–160 ms/s from `ps -M`. kehto's `getRuntimeWorkerStats` reports only ~50–60 ms/s of handler time, because it doesn't count postMessage and structured clone.
- **Why the gain is modest:**
  - Every audio block still lands on wubl's sink port, and so on the main thread. The sink is the loopback endpoint (kehto/web#546).
  - Module frames also share the main thread in headless shell.
  - The next wins are a host endpoint on a port the worker can own, so blocks bypass the main thread (`bridge.attachMediaPort`, kehto/web#568 phase 2), and module frames on their own processes.

## Reproduce the historical layout

Use [the matched sweep](../tests/bench/sweep/README.md) with `TRACK_LIMIT=32` when comparing to these older results. The 64-track sweep can duplicate additional instruments at the same module count. Report these as separate layouts.

## Routing experiments on the earlier INC host

The switches below are still available. See [FLOW placement](rust.md#worker-placement) for the current host. The lookup and loopback port requirements in this experiment applied to the INC implementation.

The [32-module editing trials](performance/109/routing.md) compare six routes on web and packaged desktop. At a fixed 40 ms, the default and released sink worker both completed all nine trials cleanly. The independent worker used more CPU in both browsers. It remains opt-in. The trial set includes all observed failures in the pinned placement experiment.

| Switch | Owner of the loopback ports | Kehto runtime | Availability |
|---|---|---|---|
| Default | Studio | main | Released |
| `?sink=worker` | Host worker | main | Released |
| `?kehto=worker` | Studio | worker | Requires an asynchronous endpoint lookup |
| `?kehto=worker&sink=worker` | Media handler in the runtime worker | worker | Requires the lookup and a successful media port attachment |

On desktop, `WUBL_SINK_WORKER=1` and `WUBL_RUNTIME_WORKER=1` select the corresponding experiments. Inspect the reported placement, worker activity and direct block counts. A requested placement can fall back. The default uses normal NIP-5D frames throughout.

The independent sink worker uses wubl's end of the existing loopback ports. Kehto still validates and authorizes NAP-INC traffic. The worker advances eligible f32 inserts on the same authorized channels and hands completed direct tracks to the mixer. A zero-delay insert can use a dry/wet blend or process the mid or side signal. Studio snapshots the slot settings with the request. The worker keeps that job's dry input until the wet reply arrives. Stereo blends need a copy for the guest. Mid/side projections own a separate buffer that the host can transfer. Both routes use the same stateless functions from `@wubl/engine/slot`. Studio keeps delayed dry history, sidechain dependencies, bus sums and offline rendering. Copies that protect later readers remain necessary. Desktop uses an Electron bridge and the native PCM stream. Transfers on the host's own ports do not require new permissions in the napplet. No napplet receives a direct mixer or control port.

A mixer lease identifies a host generation and its first frame. It must be acknowledged before direct delivery. Planned topology changes drain old work up to an exclusive cutover frame. Revocation and cancellation close the lease, including when a message is already in transit on a different port. A device reply identifies its channel and frame. During cancellation those pairs are quarantined to avoid confusing a late reply with a retry. Retrying an identical pair during quarantine can leave a gap. A protocol request ID would remove that ambiguity. On worker startup failure the host can use the main sink. An active sink watchdog runs on the audio clock with a wall-time fallback. When a sink disappears the host revokes the old synthetic endpoints and tries a fresh, authorized INC open to each retained bundled device. It uses a new sink identity and the runtime’s current endpoint lookup. The existing NIP-5D frame stays mounted. Only an identical application hello from that retained instance resumes queued requests without resetting its processor. In-flight requests whose delivery is uncertain count as lost. Queue overflow, a failed open, revocation or a timeout falls back to normal device recovery. This can interrupt a held note.

For a resumed bundled module the host tracks up to 32 unconfirmed event lists and 4,096 events. It retains no PCM in this journal. On the first new live block it reasserts the most recent parameter values and uncertain key state in attack order. A lost release cannot leave a sustained key on indefinitely. A lost acknowledgement after a real attack can cause that attack to sound twice. One-shot data commands are never replayed. Recovery tests separately interrupt attacks, releases and sustained sound. Missing capture frames, XRUNs and lost jobs stay in the results.

A patch write has no acknowledgement of its own. The first valid reply to a render sent after that write on the same ordered channel confirms delivery. Until then the journal retains the restored parameter values and applies any later automation over them. An uncertain device-specific patch or sample change requires a fresh processor configured from the project. Wubl keeps no sample data in the journal. A failed worker falls back to the main sink for the rest of that host's lifetime. If that replacement subsequently disconnects, normal device recovery applies.

[Kehto #569](https://github.com/kehto/web/pull/569) and [#570](https://github.com/kehto/web/pull/570) supply runtime placement and media attachment. `attachMediaPort` lets the host attach its own control channel to the runtime worker. Wubl transfers its own endpoint ports over this channel and runs the same sink router after authorization. This path still needs a device's INC endpoint ID. With shell 0.40.0 the synchronous `bridge.runtime` API is inaccessible when placed in a worker. The host therefore falls back to main placement until [#572](https://github.com/kehto/web/pull/572) ships an accessible `bridge.getIncEndpointId`. With a supported runtime but failed media attachment, wubl can still create an independent sink worker.

Use the [isolated build script](../tests/bench/sweep/repro-572.md) for the pinned experiment. Compare main, runtime worker, and combined routing against the *same* pinned artifacts. The production lockfile remains on released packages. Runtime sharding would require evidence that a single worker limits throughput.

### What still needs an upstream release

Checked against the npm releases and upstream changes on 21 December 2026. The Studio host currently resolves shell 0.40.0 and runtime 0.33.0. The web bindings in `@napplet/core` and `@napplet/nap`, both in the host's locked 0.45.0 and in 0.46.0, still accept only a message on the bound shell transport. Installing a newer NAP package alone cannot make PCM transferable.

| Optimization | Released behavior and precise next step |
|---|---|
| Established-channel rate limits | [Kehto #549](https://github.com/kehto/web/pull/549) already removes the second charge for traffic on an established INC channel. Continue to observe channel creation limits. |
| Runtime and service placement | [#568](https://github.com/kehto/web/issues/568) tracks the larger proposal. [#569](https://github.com/kehto/web/pull/569) and [#570](https://github.com/kehto/web/pull/570) provide the worker and media infrastructure. To enable the runtime path on a released build, the bridge must expose [#572](https://github.com/kehto/web/pull/572) or an equivalent authorized, placement-independent endpoint lookup. Re-run the paired comparison before changing the default. |
| Replace loopback sessions | [Kehto #546](https://github.com/kehto/web/issues/546) depends on the [INC capability work in #550](https://github.com/kehto/web/pull/550), including [#552](https://github.com/kehto/web/pull/552), and [NAP-INC #167](https://github.com/napplet/naps/pull/167). Switch only once a released bridge exposes a shell peer that enforces the grants and channel revocation rules. |
| Transfer device buffers | [NAP #166](https://github.com/napplet/naps/pull/166) covers single-recipient payload transfer. Both the NAP shim and Kehto need to implement ownership transfer across all hops, including failure semantics. Until then a guest emit clones synchronously. A wubl-owned port can transfer an exclusively owned buffer today. |
| Direct guest channel | A released, authorized per-channel port would have to preserve isolation, delivery and revocation. Neither payload transfer nor a shell peer supplies that port. The direct mixer ports in the experiments are held by trusted host code. |
| Guest JavaScript workers | [NAP-WORKER #107](https://github.com/napplet/naps/pull/107) is open. [#168](https://github.com/napplet/naps/pull/168) merged into that work. A released, isolated implementation with mediated messaging and lifecycle controls is required before accepting guest worker code. |
| Portable guest DSP | [NAP #132](https://github.com/napplet/naps/pull/132) closed without merging. [NAP #169](https://github.com/napplet/naps/pull/169) now proposes the portable projection used in the [Acid experiment](https://github.com/sandwichfarm/wubl/pull/177). The [wubl-specific DSP ABI](https://github.com/sandwichfarm/wubl/pull/179) is independent. Both remain outside the playback build. |
| Sharding | Measure one worker under real traffic first. Sharding only becomes a candidate if this worker saturates while the renderers, mixer and device DSP retain headroom. |
