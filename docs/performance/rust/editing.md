# Editing while 24 devices play

The [Studio acceptance check](../../../tests/e2e/acceptance.mjs) plays eight tracks. Each track sends chords through a synthesizer, a delay and a reverb at 124 BPM. For 30 seconds the driver rotates through the four views once per second, selects tracks and changes cutoff five times each second. It counts every stopped device and underrun from launch. It also counts page tasks longer than 50 ms.

An earlier [port run](https://github.com/sandwichfarm/wubl/commit/d933393f050ae00aa9a14fe1a99bf288cf80eb9f) recorded 192 underruns during other work on the machine. The test allows three. We left that failure in the [record](runs/editing.json) and repeated the test with just one build active at a time. The concurrent run has no matched original or pre-run load sample. It cannot establish the cause of the underruns.

| Build | Source | Transport |
| --- | --- | --- |
| Original | [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) | INC |
| Port | [0917ac7](https://github.com/sandwichfarm/wubl/commit/0917ac7a442d7c8623765c6040b601b8e44b644c) | FLOW |

| Order | App | System load | Modules stopped | XRUNs | Horizon ms | Live ms | Messages/s | Long tasks | Result |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Concurrent | Port | — | 0 | 192 | 50 | 85 | 4500 | 0 | Fail |
| 1 | Port | 8.7 | 0 | 0 | 30 | 65 | 4500 | 0 | Pass |
| 2 | Original | 6.88 | 0 | 0 | 40 | 75 | 4500 | 0 | Pass |
| 3 | Original | 6.0 | 0 | 0 | 30 | 65 | 4500 | 0 | Pass |
| 4 | Port | 4.23 | 0 | 0 | 30 | 65 | 4499 | 0 | Pass |
| 5 | Port | 5.47 | 0 | 0 | 40 | 75 | 4500 | 0 | Pass |
| 6 | Original | 5.76 | 0 | 0 | 40 | 75 | 4500 | 0 | Pass |

All three pairs passed. Every device kept streaming. Neither build registered an underrun or long task in those six runs. This covers the tested project on an Apple M4 Max. It does not bound dropouts under contention.

System load is the preceding one-minute average from Node's `os.loadavg()[0]`. It counts runnable and waiting jobs. Horizon, estimated live delay and message rate are final readings, independent of the cumulative XRUN and long-task counts. The two versions of the driver differ only in which protocol counter they read and its printed name.

## Repeat

Build each web app in its own checkout. Run one command at a time from the corresponding root, alternating which build goes first. Use a fresh free local port for each invocation.

```sh
WUBL_PORT=29519 node tests/e2e/acceptance.mjs --skip-network
```
