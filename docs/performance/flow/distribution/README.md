# Uninstrumented Studio distributions

The complete I distribution costs **14.11 MB** with level-nine gzip per file. That is **70.8% larger than D** and **193.4% larger than A**. This affects full mirrors and offline bundles. A fresh starter on all three browsers requested zero earlier standalone module chunks. A project that needs older modules can incur extra traffic. Track total distribution cost in [#220](https://github.com/sandwichfarm/wubl/issues/220).

| Production build | Files | Raw bytes | Individual gzip bytes |
| --- | ---: | ---: | ---: |
| [A · JavaScript and INC](A.json) | 184 | 13,086,922 | 4,808,492 |
| [B · Rust and INC](B.json) | 217 | 14,813,336 | 5,453,466 |
| [C · Rust and NAP-FLOW](C.json) | 158 | 12,383,342 | 4,963,249 |
| [D · retained standalone](D.json) | 166 | 21,365,858 | 8,258,850 |
| [I · corrected standalone](I.json) | 328 | 29,265,580 | 14,106,886 |

The [register](../registration/freeze.json) binds each inventory's build hash to `builds[arm].stage.receipt.plain.buildHash`. The [diagnostics](../diagnostics/) distinguish observer builds from plain builds. The earlier D0 numbers in #220 used a different standalone revision.

## What changed from D to I

| File group | I files | I gzip bytes | Change from D |
| --- | ---: | ---: | ---: |
| Earlier standalone built-ins, by content hash | 159 | 5,688,919 | +5,688,919 |
| Historical index and notices | 2 | 20,684 | +20,684 |
| Current device chunks | 2 | 2,436,289 | +65,962 |
| Pre-FLOW Napplet catalog | 1 | 2,071,995 | +2 |
| Meter | 1 | 424,099 | 0 |
| Restricted bootstrap | 1 | 313,145 | +3,741 |
| All other files | 162 | 3,151,755 | +68,728 |
| **Complete distribution** | **328** | **14,106,886** | **+5,848,036** |

Earlier standalone payloads account for 97.3% of the increase. Their separate 159 files reconstruct 155 legacy built-ins across four inventories. The [archive test](../../../../tests/e2e/flow-history.mjs) checked requests before and after restoring the saved racks. The [six receipts](history.jsonl) cover Chromium, Firefox and WebKit at both `/` and `/app/`. Each selection fetched 21 history assets including the loader, then reopened the designated [offline rack](../compatibility.md) with four cache hits and zero additional requests. This does not imply that arbitrary old projects are available offline before their first download.

## Reproduce

Use the [frozen plain builds](../../../../tests/bench/standalone/README.md) with Node 26.14.0 and its zlib 1.2.12. Run from the Wubl root and pass the desired arm and its absolute distribution path. The file names, byte counts, individual SHA-256 values and compressed sizes are compared in order. All gzip values describe the stored bytes compressed independently. Transfer sizes depend on the files requested and the serving policy.

```sh
(cd docs/performance/flow/distribution && shasum -a 256 -c SHA256SUMS)
node --input-type=module - I "$PWD/apps/studio/dist" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { treeSizes } from './tests/bench/flow-diagnostics/inventory.mjs'
const [arm, path] = process.argv.slice(2)
const {files, bytes, gzip} = JSON.parse(readFileSync('docs/performance/flow/distribution/'+arm+'.json'))
assert.deepEqual(treeSizes(path), {files, bytes, gzip})
JS
```
