# Earlier experiments

These are independently collected data sets. They use different builds, workload layouts, timings or process scopes from the [first standalone comparison](README.md). Their trials stay in their original archives. The hashes below were checked against the archived bytes, including compression where present.

## Wasm through INC

[Wubl #177](https://github.com/sandwichfarm/wubl/pull/177) used Kehto INC for both Acid guests. The Web guest ran in an iframe and the compiled guest ran in a worker. DSP, assets, placement and presentation differed. Each linked JSON contains 60 entries in `trials` and full source identities in `pins`. The Wubl revision in the table identifies the measured build, while the link identifies the commit storing the results.

| Observations | Wubl / Kehto / Wasm toolkit | File SHA-256 |
| --- | --- | --- |
| [Initial](https://github.com/sandwichfarm/wubl/blob/b77c1c45f827f990c494a2d0ea09f4d902c6d54f/docs/bench-wasm-initial.json) | `8f956ca5` / `53efdf07` / `561cc3f7` | `f754823f5fc897db9791fe7def6f1e840075f3c6566347a5aa6eb9288db61327` |
| [After INC changes](https://github.com/sandwichfarm/wubl/blob/c97384b5a2419a548da4f4a7b220cc1fd72267cd/docs/bench-wasm.json) | `f874d26e` / `03ce142c` / `26a703ed` | `29e8d1e0dee67973fc9273d847d38897f08160e4055e01d851744a94a4bc6446` |
| [Updated guest bindings](https://github.com/sandwichfarm/wubl/blob/b77c1c45f827f990c494a2d0ea09f4d902c6d54f/docs/bench-wasm.json) | `5a889b44` / `3024579d` / `f68a2889` | `563f8e3c7854c9f777763cbdff4eaa4ca8c582d8ff7fc109cc484c443209312d` |

All three used muted Chromium, 48 kHz, 512 frames, 64 warmups and 375 measured rounds with four-second live windows. Machine activity before launch differed. Do not pair these trials with `runs/acid/raw.jsonl`, which uses standalone FLOW. A matching track count or PCM digest alone cannot isolate compilation or transport cost.

## Playback, host and buffer experiments

The [earlier Electron work](../../109/README.md) includes dense playback, isolated allocations, input, mixer callbacks and routing. [Wubl #196](https://github.com/sandwichfarm/wubl/pull/196) includes the INC engine pilot and the later NAP-FLOW experiments. Its references to FLOW predate the independent protocol.

| Archived rows | Count | Compressed file SHA-256 |
| --- | ---: | --- |
| [Earlier dense playback](../../109/runs/historical.jsonl.gz) | 48 | `4241e778f3878e0352d9b44399d59b307c3ab9fc7bae6f6734f3fe057ebcb7c6` |
| [JavaScript and Rust INC pilot](../../rust/runs/pilot.jsonl.gz) | 24 | `c8cde58ecfeb3c5cd4267d2997ba65e2cf5d44843ea8206044ce58414c83920e` |
| [Note onset](../../rust/runs/port-onset.jsonl.gz) | 24 | `5554422943fb8e8b075c85195eec90ce984884d9f245d2bd30af841f437e1847` |
| [Guest output ownership](../../rust/runs/guest-buffers.jsonl.gz) | 36 | `64c6b858067689604d697a4387dc2e324f03b4ff3e018871b5aa42b6dc3a61e2` |
| [Kehto host placement](../../rust/runs/flow-hosts.jsonl.gz) | 48 | `91c6d67325ceb8d1e1250aba64ce117cea835fef1b534ae70b8e6c1a650f1699` |
| [Portable host harness](../../rust/runs/flow-portable.jsonl.gz) | 48 | `b7afe7b26f0354c5a94f6377b33b6f8a5ae29fb5ed50f3c840a622fef15dec6c` |

The [INC pilot](../../rust/pilot.md) used the same A and B source revisions but a dense scene and 30 s windows. The [buffer trial](../../rust/guest-buffers.md) compared fresh transfer, fresh clone and scratch clone at 64 processors. The [host trials](../../rust/flow-hosts.md) compared Kehto controller implementations. Their Wasm scheduler was a host component. These are separate questions from guest projection or live application capacity. The [accounting limits](README.md#limits-on-interpretation) also preclude treating old endpoint readings as complete process costs.
