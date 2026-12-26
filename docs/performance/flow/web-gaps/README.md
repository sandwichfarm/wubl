# W8 Web Audio frame discontinuities

**Keep the failed verdicts.** The 12 numbered failures with retained Web binary traces and one diagnostic recording contain 18 isolated repeated frame positions. Each one produced two resets in the recorder. The output callback received the address of the previous quantum, then skipped the expected quantum and returned to the ordinary sequence. The cumulative frame count is unchanged. This explains the two resets without assuming two separate stalls. It also explains why equal durations, correct phase receipts or zero reported XRUNs are insufficient proof of correct playback.

The evidence goes beyond clock labels. In the two non-silent pairs within the full capture window, **all 256 binary32 words of the two consecutive stereo output quanta matched bit for bit**. The silent pair did too. The 15 pairs outside full PCM capture matched exactly in recorded energy, peak, silent-frame count and clips. Those aggregates alone cannot establish bit identity. The values come from the worklet's output channels, upstream of physical audio delivery. The journal cannot establish what reached the DAC or which browser-internal action caused the repeated frame. This affects the JavaScript control and several Rust arms on this host. There is no basis to attribute the shared pattern to one transport.

## Evidence scope

Read-only review of Wubl `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4`, the privacy-filtered application archive, the failed binary receipts and the pre-existing stock mixer release. Node 26.14.0, Playwright 1.65.1 and Chromium 159.0.8154.6 were recorded on Darwin 24.6.0. This is a failure census, not an incidence estimate. Successful runs discard full traces. The separate diagnostics directory supplies one retained buffer without a numbered slot or graph file. I make no inference about the other diagnostic errors.

[Reduced receipts](receipts.json) contain scene identifiers, relative frame information, artifact hashes and counts. They omit PCM, project contents, names, absolute host paths, process IDs, environment variables and wall time. Each zero-based quantum ordinal counts outputs since arm. The omitted start is the recorder's expected next frame **F**. For every row, the observed sequence of starts was **F − 256, F − 128, F − 128, F + 128, F + 256**. The first reason-2 reset moves back 128 frames, the next moves forward 128. No forward interval starting at F is present.

| Slot and arm | Phase | Quantum ordinal | Omitted start F | Ring writes already accepted | Last lead in frames | Output evidence |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 174 F | drain | 6470 | 948224 | 32/32 | 1792 | aggregate |
| 275 E | startup | 475 | 172672 | 8/8 | 2432 | stereo nonzero |
| 311 D | steady | 2125 | 407424 | 29/32 | 128 | aggregate, three expired |
| 323 A | steady | 32143 | 4244352 | 38/38 | 2176 | aggregate |
| 349 I | startup | 3835 | 578176 | 1/1 | 1664 | stereo silent |
| 378 A | steady | 56586 | 7373056 | 38/38 | 2304 | aggregate |
| 391 I | steady | 6272 | 890880 | 1/1 | 2304 | stereo nonzero |
| 408 A | steady | 98895 | 12788096 | 38/38 | 2176 | aggregate |

Lead is F minus the recorded admission cursor of the last accepted main write covering the entire omitted interval. It uses frame positions, independent of wall timestamps. The other ten pairs were five in 321 C, one in 360 D, one in 405 D, two in 407 C and one after drain in diagnostics. Their individual word offsets, frame positions, coverage, lead and hashes are in the receipts. All three A sessions contain exactly 113,318 quanta and advance 14,504,704 frames from arm to read. The absolute and relative fault positions differ.

All 17 numbered events with a graph have a planned 512-frame row, zero row failure bits, every scheduled processor committed, all six stage bits set and matching distinct submitted lanes. These graph facts do not guarantee timely reads. In 311 there were **three expired ring writes** for the relevant block, with 1,664 missing expected lane-frames already present two quanta before the repeated callback. This is an additional real late-delivery problem. In the remaining 17 pairs, including diagnostics, all spanning writes were accepted before the repeat and none of the five surrounding output records lacked expected lane coverage.

## How to distinguish the causes

1. **Verify the source and reader.** The archive journal hashes of the compressed files, metadata, graphs and numbered raw result files match. The uncompressed binary hashes match the respective worklet receipts. A separate integer parser follows the record format, retaining the raw reason nibble and little-endian Float64 currentFrame from each epoch. All counts, final cursor, captured extent and generation match. No flush, tracks reset, overflow, absent output, truncated write or misaligned marker occurs. The original, unchanged `decodeWeb` also consumes all quanta, validates the phase offsets and fails its final completeness check at `tests/bench/standalone/web/web-decode.mjs:173`. The only failing term is `discontinuities`. Nobody sets that field to zero.
2. **Check the frame source.** `bench-record.mjs:40–49,134–155` compares the supplied frame directly with an integer cursor before storing wall time. The 48 kHz values here are exactly representable. Neither a fractional page clock nor Date.now rounding enters that comparison. All four phase receipts, arm and end agree on currentFrame and the expected cursor at their own offsets. Between those sparse samples the stream contains two separate epoch records. The pair cancels in the end-frame count. Moreover 137 explicit wide port admissions immediately before repeated reads report the previous frame, and 23 before resumed reads report the forward frame. Slot 378 alone has 37 of the former. These are separate currentFrame reads on port delivery, not deduced from compressed deltas.
3. **Check actual rendering.** The staged JavaScript mixer passes the same `now` used for summation to the post-output observer. The Rust host passes worklet `currentFrame` to the real mixer and reads that global again immediately after rendering for the observer. See `tests/bench/standalone/web/mixer-edits.mjs:49–100` and `bench-port.mjs:64–82,128–134`. In production, `packages/worklet/src/mixer.ts:112–115` and `memory.ts:79–91` invoke Rust with this frame and copy the samples returned. `rust/worklet/src/render.rs:137–166,222–238` and `pcm.rs:237–255` index the ring by the supplied frame. Reusing the frame can therefore read the same samples twice without an empty ring. The observer could affect how frequently this condition occurs. Its deployment here does not establish an uninstrumented browser frequency.
4. **Reproduce the consequence without the observer.** [The calibration regression](regression.mjs.gz) loads the pre-existing stock W8 mixer JS and WASM into Node, substitutes a deterministic worklet environment, preloads each frame with unique opposite-channel calibration words and injects the eight cursor patterns above. No observer is present in those mixer calls. Both channels return the previous 128 words, then advance across the unrendered 128. The normal control advances every word. A separate recorder control holds its wall clock constant. Regular clocks pass even with repeated signal or silence. The repeated frame yields exactly two discontinuities, a forward-only jump one. [Regression result and exact release hashes](regression.json). This establishes the mixer's response given a stale cursor. It does not recreate a browser clock anomaly or evaluate a new application build.

## Input windows

The original `createInputTap` replayed the retained unmodified quanta and reproduced all 24 stored master receipts. Its inclusion test at `tests/bench/sweep/sink-output.mjs:17–30` requires in-order frames and one continuous generation. Slot 349's anomaly preceded steady start and occurred during silence. All twelve master windows and all twelve source windows were valid. The whole observation failed and all twelve output estimates remain unavailable.

In slot 391, note eight's source tap remained valid. Its window starts at 885760, press at 889856, track onset at 889878 and release at 893440. The first 40 quanta supplied 5,120 consecutive frames. The callback repeated 890752–890879 instead of producing 890880–891007. It carried a new recorder generation. The following 72 window intersections, including the final 64-frame fragment, could no longer join that prefix. Thus **one repeated callback plus 72 further refusals produced 73 faults**, not 73 independent audio dropouts. The source and mixer taps cover different obligations. Eleven valid master windows and zero reported xruns or lost blocks do not repair this window. All twelve output estimates remain unavailable.

## Correction and qualification

Do not change the scorer, mark the pair continuous, subtract affected runs or reassign a missing interval. Counting these as two lost quanta would also be misleading. A safe reporting improvement is to retain independent fields for raw first/second frames, generation, ordinal, phase, prior energy and signal coverage when the original guard fails.

The smallest production candidate to evaluate belongs at the Web mixer boundary. Track the next expected frame from **actual previous output length** and separately retain the raw worklet clock. On a continuous, fixed-size stream, treat an immediately repeated raw start as a possible stale clock and consider using the expected read position once. A repeated measurement cannot prove the next callback will catch up. Require raw resynchronization on the following call, surface unresolved differences explicitly, and preserve real forward gaps, resets, missing output and reconfiguration. Account for listen windows, cutovers, clock notifications and queued writes as well as ring reads. A display-only monotonic clamp or recorder-only change would leave duplicated audio. The alternate position needs browser and downstream validation before production use.

A future disposable probe should capture raw and effective positions, a worklet call ordinal and an independent downstream sequence of known per-frame calibration words at the affected boundary. Require an unbroken calibration sequence and the same raw anomaly flag. Exercise repeats at all four 128-frame offsets within a 512-frame block, two consecutive repeats, a forward jump, a genuine reset and nonstandard output sizes. Require no lost or duplicated samples for the isolated recoverable pattern and fail closed for unqualified patterns. Keep the existing clock and note-window gates unchanged. This is a proposed investigation, not a benchmark improvement or a verified fix.

## Replay the archive

Use the W8 source root at the exact revision above, Node 26 and the published application archive. Set `WEB_GAPS` to this supplement's absolute directory and `ARCHIVE` to the archive directory containing `index.json`. Its SHA-256 is `fd013b1441c3ff103c7ce725dd777ff92c942e9a61b8ff9b91d21d7e4cfb1dd6`. The expanded public journal must have SHA-256 `7f258254d94f1a182895f6d7c322ba197b749e3351d47272a739f4bcf3c937c8`. Skip unpacking if you already have this directory.

```sh
(cd "$WEB_GAPS" && shasum -a 256 -c SHA256SUMS)
scratch=$(mktemp -d)
expanded="$scratch/expanded"
node --input-type=module -e 'import {unpack} from "./tests/bench/standalone/archive.mjs"; unpack(process.argv[1], process.argv[2])' "$ARCHIVE" "$expanded"
gzip -dc "$WEB_GAPS/receipts.mjs.gz" >"$scratch/receipts.mjs"
node "$scratch/receipts.mjs" "$expanded" >"$scratch/receipts.json"
cmp "$scratch/receipts.json" "$WEB_GAPS/receipts.json"
```

[The reader](receipts.mjs.gz) checks the source hashes of the stock decoder, note tap and graph reader before importing them. Its independent record parser verifies the frame positions directly. It also replays the original rejection and both input captures. This step uses no browser or audio device. The archive unpacker uses the ordinary Wubl workspace dependencies. The reader itself uses the W8 sources and Node built-ins.

## Repeat the synthetic mixer control

This optional check additionally needs the existing W8 release assets in `apps/studio/dist/assets`. It validates their exact hashes against [the original receipt](regression.json) before loading them. There is no benchmark launch or timing comparison.

```sh
gzip -dc "$WEB_GAPS/regression.mjs.gz" >"$scratch/regression.mjs"
node "$scratch/regression.mjs" >"$scratch/regression.json"
cmp "$scratch/regression.json" "$WEB_GAPS/regression.json"
```

| Decompressed file | SHA-256 |
| --- | --- |
| receipts.mjs | `fc178b701ea1ac14ae7ab853cf91272e079dc2083332e777cef06990f71b1b2b` |
| regression.mjs | `bfff7eb922d1010ece86031ab17b90e9fe30383a3a222c4510f1a789a0dc8cf2` |

The [checksum file](SHA256SUMS) covers all five published files. The scripts use gzip with a zero modification time.
