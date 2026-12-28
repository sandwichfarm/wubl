# Master input and retained audio in scene 1

This checks [#215](https://github.com/sandwichfarm/wubl/issues/215) in Wubl `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4`. We observe Studio's real offline sends to the 64-device graph and verify the host's private evidence for samples outside the generated-audio limit. No WAV digest enters the decision.

The first master insert input contained **431 samples outside ±4** in 512 stereo frames. The first excursion was 4.227916240692139 at frame 22, channel L, interleaved index 44, byte offset 176. The host made one independent 4,096-byte copy of the exact main plane. All 188 left-channel and 243 right-channel excursions are listed in [coordinates.csv](coordinates.csv).

The recording used Chromium 159.0.8154.6, Node v26.14.0, darwin arm64 and 64 pinned iframe devices. The first span began at host frame 537088. Frame coordinates in the CSV are relative to that span. The main and witness shared SHA-256 `68bab2f3581a135f4a620c8a4e40114fbe11c86262b3e4cb4a7ad03d13559e6c`. The original input backing was detached when the send returned.

Across the master chain, 379 of 1,640 spans needed a private copy. They contained 77,294 excursions and accounted for 1,552,384 cumulative witness bytes. The table counts every main-bearing offline send observed in this export. The final column counts original input backings detached before the handle returned.

| Position / frames / class | Spans | Excursions | Bytes per witness-bearing span or zero | Cumulative witness bytes | Detached |
| --- | ---: | ---: | ---: | ---: | ---: |
| other/512/cold | 37,078 | 0 | 0 | 0 | 37,078 |
| other/4096/cold | 512 | 0 | 0 | 0 | 512 |
| other/1024/cold | 188 | 0 | 0 | 0 | 188 |
| master/512/hot | 379 | 77,294 | 4,096 | 1,552,384 | 379 |
| master/512/cold | 1,261 | 0 | 0 | 0 | 1,261 |
| other/1536/cold | 182 | 0 | 0 | 0 | 182 |
| other/2048/cold | 105 | 0 | 0 | 0 | 105 |
| other/2560/cold | 80 | 0 | 0 | 0 | 80 |
| other/3072/cold | 106 | 0 | 0 | 0 | 106 |
| other/3584/cold | 104 | 0 | 0 | 0 | 104 |

Both production decoders accepted the unchanged first master plane in replay. Both rejected an absent witness, a one-step change to each of the 431 finite over-limit words, a copy into the other channel and a copy one frame later at an unequal position. These controls replay host admission with captured input. They do not describe the signal produced by the compressor.

The [raw capture](raw.json.gz) and [replay digest](digest.json) include the scene and release hashes, representative input and witness bytes per class, and the total observed extent by class. The compressed capture stores sample arrays for those examples. SHA-256 of the decompressed capture is `f6bd2341038670fd35f35c6b69ebae8acb0fe3f2d3ab730874287bc6d0091eca`.

## What the capture measures

The [capture script](capture.mjs.gz) starts the built static Studio with muted headless Chromium and the starter session. It uses the [existing scene builder](../../../../../tests/bench/sweep/workload-scene.mjs), waits for all 64 devices and selects scene 1. The track-sidechain vocoder remains connected. The live sidechain is removed for the export. The scene hash must be `28aecf240c87968068b58b32d01391f9cde94dcff7c9587a655e1acc7a5c6641`, and the declared and mounted pins must match the generated W8 HTML roster. The probe performs one offline export. It omits Play, UI edits and the second export from the [full headroom journey](../../../../../tests/e2e/headroom.mjs).

* The test wraps each handle's original send after [offline grouping](../../../../../apps/studio/src/audio/offline-spans.ts). It inspects only offline calls with a main plane. Each span is labelled by master or other, actual frame count and presence of any finite value outside ±4.
* During that synchronous send the test counts input-sized `DataView` constructions in the top-level realm. For a hot main it requires one separate, exact-sized backing whose bytes match the original main saved before the call. For a cold main it requires zero such constructions. The [native encoder](../../../../../packages/protocol/src/audio-flow-spans.ts) creates this view over an independent copy. Neither the probe's copies nor slices owned by the graph are included in the witness cost. The count excludes hidden browser allocations and storage used by other realms.
* The raw master ledger stores one row per actual send in the order observed. Fields are host start frame, frame count, excursion count, first interleaved index or null, matching witness count and witness bytes. Only the first input and witness of each class are saved in full. An interleaved binary32 word has byte offset `4 × index`, stereo frame `floor(index / 2)`, and channel L for even indices or R for odd indices. Its hexadecimal bits represent the little-endian word interpreted as an unsigned integer.
* The [Node replay](replay.mjs.gz) applies the stock native and packed W8 encoders and decoders to the captured examples. It detaches the native donor and overwrites the recipient before checking the result against the retained source. Negative controls use the first master input. The packed path is a decoder control only. No historical guest or WASM instance is substituted in the live capture.

The capture is deliberately instrumented. It cannot establish processing speed, retained memory at a point in time, copy counts elsewhere, or deadline reliability. Multiplying frames by eight gives the bytes of a complete interleaved stereo main, even when only one word needs proof. A witness authorizes only an unchanged value at its original frame and channel. A delayed dry over-limit impulse remains subject to [the shifted-sample rejection test](../../../../../packages/host/test/saturate-witness.test.ts).

## Reproduce

Start in the checkout containing these files with Node 26. Point W8 at a separate local checkout of the exact candidate revision above. The captured-data replay needs source files only. Repeating the browser run also needs the standard workspace dependencies, Chromium and the built W8 Studio. Check the [file hashes](SHA256SUMS) before extracting the scripts.

```sh
evidence="$PWD/docs/performance/flow/verification/hot-scene"
cd "${W8:?Set W8 to the candidate source root}"
(cd "$evidence" && shasum -a 256 -c SHA256SUMS)
scratch=$(mktemp -d)
gzip -dc "$evidence/capture.mjs.gz" >"$scratch/capture.mjs"
gzip -dc "$evidence/replay.mjs.gz" >"$scratch/replay.mjs"
node "$scratch/replay.mjs" "$evidence/raw.json.gz" >"$scratch/digest.json"
node "$scratch/replay.mjs" "$evidence/raw.json.gz" --csv >"$scratch/coordinates.csv"
cmp "$scratch/digest.json" "$evidence/digest.json"
cmp "$scratch/coordinates.csv" "$evidence/coordinates.csv"
```

For a fresh run, keep the same extracted scripts and start from the W8 source root. The host frame base can vary between runs. Compare relative coordinates and hashes of the first master plane before comparing absolute times.

```sh
node "$scratch/capture.mjs" >"$scratch/raw.json"
node "$scratch/replay.mjs" "$scratch/raw.json" >"$scratch/fresh.json"
```

| Decompressed script | SHA-256 |
| --- | --- |
| capture.mjs | `4f19830bcd6ca12b906f4778df6b3212017e4a9cd037069380542af6a169212c` |
| replay.mjs | `2ca608dbc767843d50b5fcf34891e5fe1e4c69c1216da9f1ff70abff68b6450a` |
