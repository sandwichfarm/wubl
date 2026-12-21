# Moving audio work off the renderer

**Keep the default route for general playback.** The independent sink worker preserved every block in the editing test, but used more browser CPU than the default. The runtime worker needs a [released endpoint lookup](../../kehto-placement.md#what-still-needs-an-upstream-release). These are separate experiments. The audio modules remain in NIP-5D frames in each case.

## Editing a 32-module song

The [workload](../../../tests/bench/sweep/workload.mjs) switches between MIX and ARRANGE every 250 ms on an 80-bar song with 20 tracks and 152 regions. Two vocoders use a track and a synthetic live input. The mix includes pre- and post-fader sends, a reverb return and master processing. Every test used 48 kHz stereo, a 40 ms lock, the same full-quality settings and three trials per host and route. Playback started after loading settled. Each table reports the median of the three 22-second steady windows unless it gives a count. A clean run also had to pass the startup and drain checks.

The [54 records](runs/workload-routing.jsonl.gz) contain all six routes. The normalized song hash matched within each host. All 3,597,984 module requests received one reply, with no scheduler skips. Late audio still caused dropouts. All 108 WAV exports were identical, including across hosts. For the [builds and commands](method.md#routing-experiments), keep released and pinned runs separate.

### Released packages

Main uses [9442e80](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e). Both candidate routes use [4079d8d](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6). CPU is process-tree time as a percentage of one core. The switch measurement includes the first frame after changing editors.

| Host and route | Clean | XRUNs | Affected seconds | Reply p50 / p95 / p99, ms | Margin p5, ms | Switch p95, ms | CPU |
|---|---:|---:|---:|---:|---:|---:|---:|
| Headless main | 0/3 | 1,165 | 21 | 3.0 / 17.3 / 26.7 | 13.3 | 42.8 | 69.2% |
| Headless default | 3/3 | 0 | 0 | 2.6 / 4.5 / 11.8 | 37.3 | 32.4 | 57.2% |
| Headless sink worker | 3/3 | 0 | 0 | 2.7 / 6.4 / 15.9 | 37.3 | 32.3 | 62.7% |
| Chromium main | 0/3 | 318 | 21 | 2.7 / 12.1 / 20.2 | 16.0 | 42.9 | 81.2% |
| Chromium default | 3/3 | 0 | 0 | 2.4 / 4.5 / 13.4 | 37.3 | 32.2 | 67.4% |
| Chromium sink worker | 3/3 | 0 | 0 | 2.6 / 4.7 / 12.7 | 32.0 | 32.4 | 75.1% |
| Desktop main | 0/3 | 2,694 | 23 | 2.8 / 13.5 / 21.8 | 10.7 | 49.9 | — |
| Desktop default | 3/3 | 0 | 0 | 2.5 / 4.8 / 13.1 | 42.7 | 18.8 | — |
| Desktop sink worker | 3/3 | 0 | 0 | 2.6 / 4.8 / 13.9 | 42.7 | 18.8 | — |

Main had 12,218 steady XRUNs and 2,918 late PCM blocks across the nine trials. The device status samples included starvation. Two runs also registered a capture underflow. Both candidate routes kept every module streaming with zero XRUNs, late blocks and capture underflows. The sink worker handled 525,168 stages. All 28 eligible stages ran in the worker on every scheduled block. Studio still had to sum the graph, so direct mixer delivery stayed at zero here.

Desktop process churn made the whole-window CPU deltas incomplete. The audio counters remain usable. A 22-second trial can touch 23 one-second buckets when the last editor iteration runs past 22 seconds. The raw sample times and affected bucket numbers are retained.

### Pinned kehto experiment

The [isolated #572 build](../../../tests/bench/sweep/repro-572.md) can resolve authorized device endpoints after runtime placement. **Main** below runs this pinned dependency on the main thread. **Runtime** moves kehto to a worker. **Media** also attaches the host sink with `attachMediaPort`. All three routes use the same pinned artifact.

| Host | Clean trials, main / runtime / media | Reply p99, ms | Process CPU |
|---|---|---:|---:|
| Headless | 3 / 3 / 2 | 12.5 / 12.3 / 13.1 | 55.7 / 56.8 / 60.5% |
| Chromium | 3 / 3 / 3 | 10.3 / 9.8 / 10.1 | 64.2 / 69.3 / 71.5% |
| Desktop | 2 / 3 / 3 | 20.9 / 15.3 / 12.0 | — |

All 524,580 eligible media stages reached the worker. Headless media trial 2 had 1,803 XRUNs and 738 late PCM blocks even though its median across trials was zero. In desktop main trial 3, a 6,060 µs callback exceeded its 2,667 µs budget with zero reported XRUNs. That trial also fails the clean criterion. Neither failure proves a limit in a single runtime worker.

## Desktop CPU after switching projects

One renderer exited after the song changed in each of [18 additional desktop trials](runs/desktop-route-cpu.jsonl.gz). The full process CPU interval is incomplete. For trials 4–6 we selected a second interval in advance with `WORKLOAD_CPU_AFTER=15`. Its start and end samples covered the same six processes in all 18 observations. The medians below cover the last seven seconds of each 22-second run. The busiest renderer column is process CPU, including the other threads in that renderer.

| Packages | Route | Process CPU | Busiest renderer ms/s | Clean from Play | Total XRUNs |
| --- | --- | ---: | ---: | ---: | ---: |
| Released | Main branch | 91.9% | 487 | 0/3 | 8,264 |
| Released | Playback build | 76.0% | 356 | 3/3 | 0 |
| Released | Sink worker | 82.7% | 417 | 2/3 | 0 |
| Pinned #572 | Main-thread runtime | 78.3% | 364 | 3/3 | 0 |
| Pinned #572 | Runtime worker | 80.3% | 383 | 3/3 | 0 |
| Pinned #572 | Runtime worker with attached sink | 81.5% | 401 | 3/3 | 0 |

Playback checks cover the whole run, including startup and drain. Every one of 1,200,032 module requests received a reply. The main branch delivered 526 late PCM blocks. The sink worker missed one native callback budget in trial 6. The maximum reached 3,371 µs against a 2,667 µs budget, with p99 at 53 µs across reported window maxima. That trial fails even with no mixer XRUNs. All 36 WAVs matched.

## Interrupting a live note

The [recovery test](../../../tests/bench/sweep/README.md) terminated the host sink worker while a Poly note was held, during its attack or during its release. The last two tests dropped the message containing that transition. The test only passes when the same instrument and effect sessions resume through authorized channels, the note reaches the correct state and the instrument can release and retrigger. The control route does not use this worker.

All [27 interruptions](runs/worker-recovery.jsonl.gz) on [the initial playback build](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6) recovered. The 162 strikes before the faults had no XRUNs and all 10,994 expected replies arrived. During recovery the counters recorded **517 starved track quanta and 97 lost blocks**. For held notes, the longest observed continuous gap was 53.3 ms. An uncertain attack can trigger twice. A successful recovery can still interrupt the music.

| Host | Interrupted | Recovered | XRUNs | Lost blocks | Longest quiet interval ms |
|---|---|---:|---:|---:|---:|
| Headless | Held | 3/3 | 60 | 15 | 53.3 |
| Headless | Attack | 3/3 | 60 | 15 | — |
| Headless | Release | 3/3 | 60 | 15 | — |
| Chromium | Held | 3/3 | 57 | 14 | 53.3 |
| Chromium | Attack | 3/3 | 60 | 15 | — |
| Chromium | Release | 3/3 | 60 | 15 | — |
| Desktop | Held | 3/3 | 40 | 2 | 53.3 |
| Desktop | Attack | 3/3 | 60 | 3 | — |
| Desktop | Release | 3/3 | 60 | 3 | — |

The table sums counter changes across all three trials per cell. The six-second tap measures gaps only for held notes. Attack and release trials check the signal before and after the interruption. The WAV comparison runs separately through the offline path. All 54 exports matched.

## Stereo, mid, side and dry inserts

The [integrated build](https://github.com/sandwichfarm/wubl/commit/d757f355ec3651b5fc895b8c4651c9a24146c951) can advance zero-delay Filter inserts in the sink worker. A stereo blend retains the dry input until the wet reply arrives. Mid and side send the projected samples. The dry-only case still runs the filter. All four variants keep the original instrument and effect frames and their authorized channels.

The [24 observations](runs/worker-inserts.jsonl.gz) pair the default route with the worker once for each host and setting. The stereo, mid and side slots use 60% wet. Each trial plays four strikes with a locked 40 ms lead and then exports twice. All 96 strikes produced signal. Each setting gave the same 2,048 live sample values and the same WAV digest across both routes and all three hosts. The four settings gave four distinct live captures and four distinct WAV digests.

| Host | Replies on both routes | Stages handled by worker | XRUNs before fault | XRUNs during recovery | Lost during recovery | Longest gap ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Headless shell | 2,174 | 1,082 | 0 | 80 | 20 | 53.3 |
| Chromium | 2,160 | 1,080 | 0 | 80 | 20 | 53.3 |
| Packaged desktop | 2,178 | 1,090 | 0 | 0 | 0 | 0 |

All 6,512 requested replies arrived on time. Every processor in the worker arm reported its stage there. After the initial playback checks the harness terminated each worker during a held note, then verified signal recovery and note release. All 12 interruptions recovered. The browser gaps, and earlier desktop gaps with Saturate, are reasons to keep the worker opt-in. The [insert test command](../../../tests/bench/sweep/README.md) accepts `SLOT=stereo`, `mid`, `side` or `dry`.
