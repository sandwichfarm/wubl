# Try a mixed project

Open [Acid and vocoder](./acid-vocoder.wubl.json) in a fresh Studio profile. The [archived version](./archived.wubl.json) has the same notes, routing, automation, IDs and settings. Only three module hashes differ. Each file selects its own bytes. Neither file grants permission to an unknown module.

Acid runs as Wasm. Saturate runs in a sandboxed iframe. Its output feeds the second track’s iframe vocoder. Switch Saturate to Wasm, then undo. The same sound should survive both transitions. On the Web, load the archived bytes online once before testing an offline restart. See [archive admission and disconnected reopening](./compatibility.md).

## What the importer reproduced

On Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2 and packaged macOS Electron 45.7.0, both files opened through the ordinary file input. The [eight records](./receipts.jsonl) include each saved pin, browser version, project digest, PCM and WAV digests. Both projects reproduced the byte references from [the earlier Rust engine](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2). Web also reloaded the page and rendered again. Undo restored the exact pins on all four hosts.

The [reference check](../../../tests/e2e/fixtures/flow-studio-graph.mjs) compares 96,000 stereo frames at 48 kHz, independently for master, source after its insert and vocoder. It checks a separate 384,044-byte WAV export. In the timing scene the first source and master signal lands at frame 600, 88 frames into the second device block. The vocoder stays silent in that scene.

| Output | SHA-256 |
| --- | --- |
| Master PCM | `6e9b81732b5f5b73220ce3eb7e81e626cb6ba3129e8cb6d5c33838e14cbafe21` |
| Post-insert PCM | `81a1847d209a93ca18ba05dec8daaf3adea693af36da0cce20fbaa4537feb477` |
| Vocoder PCM | `683c0fd5ac9810d29ea021a698a2f85db3467b3b72e90eb26d9c0d3ff735c453` |
| Arrangement WAV | `7600754e3973d3578c9c01fa3c230bb86db7012b3b4ef117a844f39e6df470c2` |
| Timing scene WAV | `49a67d0d192b5235ccfeb03d5f651e7a7de788fd1bfaa06a2ef54a840932d27a` |

## Reproduce

Use the [project probe](../../../tests/evidence/flow/project.mjs) from the Wubl root with the locked dependencies, built Studio distribution and unpacked desktop app. These checks use a muted Web sink and simulated native output. They cover offline rendering and project state. The [application results](./README.md) measure playback separately.

```sh
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
probe=tests/evidence/flow/project.mjs
node "$probe"
TARGET=desktop node "$probe" --unpacked
node "$probe" --historical
TARGET=desktop node "$probe" --historical --unpacked
```
