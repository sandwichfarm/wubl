# Wubl production coverage

Measured Wubl [`5c79ae02247a`](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c) against [`74a7b53c`](https://github.com/sandwichfarm/wubl/commit/74a7b53caf2c19308d2ecaa205c1284daad195d3) using FLOW [`09d139f5f889`](https://github.com/sandwichfarm/flow/commit/09d139f5f88992b489c5cd81d57917817d850266).

| Collection | Added executable lines | Result |
| --- | ---: | --- |
| Scoped browser, unit and desktop IPC | 793/793 | pass |
| Extended Web and desktop adapters | 797/797 | pass |
| Asset generators | 5/5 | pass |

The two application collections overlap. Each counts a source line once. The generators have a separate inventory. A failed or incomplete collection provides diagnostic counts only.

The extended collection measured 62938/62938 source lines in total. 61 of 61 browser journeys passed. Additional browser and fixture maps can locate lines outside the scoped test set.

The [per-file record](./wubl-coverage.json) gives source digests, V8 evidence digests, line numbers, command exit statuses and failed checks. Each source row uses the repository-relative path. Uncounted additions include comments, type declarations, re-exports and continuations. The audit checks original expressions separately before deciding whether a changed line needs a counter.

| Source | Scoped | Repository gate | Missed additions | Physical additions without counters |
| --- | ---: | ---: | --- | ---: |
| `apps/desktop/main.cjs` | 7/7 | 7/7 | — | 2 |
| `apps/studio/src/audio/backend.ts` | 22/22 | 22/22 | — | 9 |
| `apps/studio/src/audio/module-source.ts` | 9/9 | 9/9 | — | 16 |
| `apps/studio/src/audio/sessions.ts` | 1/1 | 1/1 | — | 6 |
| `apps/studio/src/audio/signed-devices.ts` | 12/12 | 12/12 | — | 5 |
| `apps/studio/src/audio/studio.ts` | 28/28 | 28/28 | — | 7 |
| `apps/studio/src/audio/torus-controls.ts` | 11/11 | 12/12 | — | 27 |
| `apps/studio/src/library.ts` | 3/3 | 3/3 | — | 1 |
| `apps/studio/src/modules.ts` | 19/19 | 19/19 | — | 11 |
| `apps/studio/src/song-file.ts` | 34/34 | 34/34 | — | 13 |
| `apps/studio/src/state.svelte.ts` | 3/3 | 3/3 | — | 2 |
| `apps/studio/src/ui/App.svelte` | 8/8 | 8/8 | — | 3 |
| `apps/studio/src/ui/Mix.svelte` | 1/1 | 1/1 | — | 2 |
| `apps/studio/src/ui/Timeline.svelte` | 1/1 | 1/1 | — | 2 |
| `packages/device/src/flow.ts` | 4/4 | 4/4 | — | 1 |
| `packages/device/src/legacy-binding.ts` | 95/95 | 95/95 | — | 78 |
| `packages/device/src/legacy-guest.ts` | 7/7 | 7/7 | — | 4 |
| `packages/device/src/legacy-render.ts` | 31/31 | 31/31 | — | 24 |
| `packages/device/src/legacy-supervision-guard.ts` | 39/39 | 39/39 | — | 40 |
| `packages/host/src/archive.ts` | 18/18 | 18/18 | — | 19 |
| `packages/host/src/artifact-digest.ts` | 2/2 | 2/2 | — | 2 |
| `packages/host/src/device-flow.ts` | 26/26 | 26/26 | — | 9 |
| `packages/host/src/device-handle.ts` | 16/16 | 16/16 | — | 5 |
| `packages/host/src/device-payload.ts` | 5/5 | 5/5 | — | 3 |
| `packages/host/src/device-registration.ts` | 6/6 | 6/6 | — | 7 |
| `packages/host/src/flow-mount.ts` | 7/7 | 7/7 | — | 3 |
| `packages/host/src/flow-placement.ts` | 3/3 | 3/3 | — | 4 |
| `packages/host/src/flow-processor.ts` | 55/55 | 55/55 | — | 25 |
| `packages/host/src/flow-queue.ts` | 4/4 | 4/4 | — | 4 |
| `packages/host/src/history-releases.ts` | 7/7 | 7/7 | — | 108 |
| `packages/host/src/index.ts` | 22/22 | 22/22 | — | 5 |
| `packages/host/src/legacy-mount.ts` | 5/5 | 5/5 | — | 19 |
| `packages/host/src/legacy-publication.ts` | 18/18 | 18/18 | — | 25 |
| `packages/host/src/legacy-supervision.ts` | 112/112 | 113/113 | — | 78 |
| `packages/host/src/napplet-adapter.ts` | 1/1 | 1/1 | — | 2 |
| `packages/host/src/resolve.ts` | 2/2 | 2/2 | — | 3 |
| `packages/host/src/runtime-device-flows.ts` | 2/2 | 2/2 | — | 0 |
| `packages/host/src/runtime-sink-worker.ts` | 1/1 | 1/1 | — | 1 |
| `packages/host/src/sink-chain-request.ts` | 2/2 | 2/2 | — | 2 |
| `packages/host/src/sink-reconnect.ts` | 1/1 | 1/1 | — | 0 |
| `packages/host/src/sink-worker-core.ts` | 3/3 | 3/3 | — | 4 |
| `packages/protocol/src/audio-flow-host.ts` | 27/27 | 27/27 | — | 15 |
| `packages/protocol/src/audio-flow-samples.ts` | 2/2 | 2/2 | — | 0 |
| `packages/protocol/src/audio-flow-signals.ts` | 13/13 | 13/13 | — | 8 |
| `packages/protocol/src/audio-flow-spans.ts` | 4/4 | 4/4 | — | 4 |
| `packages/protocol/src/audio-flow-state.ts` | 91/91 | 93/93 | — | 74 |
| `packages/protocol/src/index.ts` | 0/0 | 0/0 | — | 3 |
| `packages/sdk/src/legacy.ts` | 3/3 | 3/3 | — | 0 |
| `scripts/build-devices.mjs` | — | 3/3 | — | 3 |
| `scripts/flow/legacy-guest.mjs` | — | 2/2 | — | 8 |

The final two columns use the repository gate where available and otherwise the scoped collection. A 0/0 entry means no new line location was emitted for that file.

## Provenance

The scoped collection uses Vitest V8 inputs, Node desktop IPC tests with simulated services, hidden Vite maps for the playing Studio editors, and precise Chromium profiles for the archived Acid, Saturate and Torus iframe adapters. The test browser is muted. The generated wrapper is checked against the exact document and adapter bytes. The browser lane does not certify physical audio or microphone hardware.

The extended gate checks full Web line coverage and separate playback placements. The packaged desktop and Rust jobs have their own results. There were no changed Rust source files in this comparison.

The archive check reassembled 255 programs from 261 gzip members. It verified all 102 added pieces against their filenames and matched both 50-document history sets to the draft and candidate inventories. These are archived data. They supply no new execution counters.

The [repository collection guide](https://github.com/sandwichfarm/wubl/blob/5c79ae02247a9dfc27625b35f79a3ab7547bf27c/scripts/coverage/flow.md) lists the prerequisite builds. Reproduce the repository gates on the measured revision with Node v26.14.0 and the pinned dependency tree. Raw profiles and machine-specific source maps remain with the local evidence.

```sh
node scripts/coverage/build.mjs --base=74a7b53caf2c19308d2ecaa205c1284daad195d3
pnpm coverage:web --extended-journeys --require-full --base=74a7b53caf2c19308d2ecaa205c1284daad195d3
```
