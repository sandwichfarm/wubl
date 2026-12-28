# Whole-tick seek compatibility

A pending seek can land inside a block and cross a tempo point in the destination before the next pull. The original [JavaScript engine](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and both Rust candidates play tick 110 at frame 1275 when the launch interval is 41. The first tempo step takes effect one block late. Applying 90 BPM from tick 105 at frame 1150 would place the next note at 1316. Changing this behavior also diverged from the original playback traces on seed 41. The comparison preserves this existing behavior for integral landings. [Issue 229](https://github.com/sandwichfarm/wubl/issues/229) tracks both compatibility decisions.

The 41.25 case reaches tick 100 at sample 1031. Both corrected Rust builds apply 90 BPM at sample 1156 and play tick 110 at 1322. The [first capture](grid-seek.jsonl) used [839b9a04](https://github.com/sandwichfarm/wubl/commit/839b9a046c8bd51c000d0289dafc78096c7b6434). The [second capture](grid-seek-w7.jsonl) used [480db1fc](https://github.com/sandwichfarm/wubl/commit/480db1fcf844ea9c6087ccb3c176254500618909). The frame sequences agree between these two captures.

The [last capture](grid-seek-w8.jsonl) checks the [measured candidate](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4). All three Rust captures agree on the four frame sequences.

## Automation ownership

The [first ownership probe](owner-w7.jsonl) and the [corrected probe](owner-w8.jsonl) compare the same JS control with the last two Rust schedulers. At 48 kHz, 512 frames and 120 BPM, seek to 940 and change a track between its clip and the timeline. The `joining` field indicates the direction. Each row lists the previous block’s controls, the expected switch frame and all controls sent in the switch block.

| Launch interval in ticks | Switch frame | JS INC | Intermediate Rust | Corrected Rust |
|---|---:|---|---|---|
| 20.72, join | 1554 | 1550, 1561 | 1536, 1550, 1561 | 1554, 1561 |
| 20.72, leave | 1554 | None | None | 1536, 1550 |
| 21, join | 1575 | 1550 | 1550 | 1550 |

The whole-tick version applies the final track ownership to automation for the whole window. Changing that behavior changed the editing trace for seed 499 at row 93. The corrected engine retains the choice of grid when a launch is queued. A later change of interval cannot reclassify that launch. [Scheduler tests](../../../../../packages/engine/test/automation-boundary.test.ts) exercise both directions.

A [separate probe](owner-prefix.jsonl) checks returns just before the first full tick. Launch intervals 20.48, 20.49 and 20.4999 land on frame 1536 or 1537. Each starts the ramp on its return sample, then samples again at 1550. These three follow-up cases ran outside the LLVM suite. They do not contribute to any coverage percentage.

## Reproduce

Use the original and corrected checkouts at the linked commits, with their frozen dependencies installed. Build the corrected Rust bindings with `pnpm build:rust`. Run from this directory with `WUBL` and `INC` set to the absolute paths of the acd831bf checkout and the original JS engine.

```sh
shasum -a 256 -c SHA256SUMS
tmp=$(mktemp -d)
gzip -dc grid-seek.mjs.gz > "$tmp/grid-seek.mjs"
node "$tmp/grid-seek.mjs" "$WUBL" "$INC" > "$tmp/capture.jsonl"
cmp "$tmp/capture.jsonl" grid-seek-w8.jsonl
gzip -dc owner-split.mjs.gz > "$tmp/owner-split.mjs"
node "$tmp/owner-split.mjs" "$WUBL" "$INC" > "$tmp/owner.jsonl"
cmp "$tmp/owner.jsonl" owner-w8.jsonl
gzip -dc owner-prefix.mjs.gz > "$tmp/owner-prefix.mjs"
node "$tmp/owner-prefix.mjs" "$WUBL" > "$tmp/prefix.jsonl"
cmp "$tmp/prefix.jsonl" owner-prefix.jsonl
```
