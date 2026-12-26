# A full offline refill restores export throughput

**The planner change removed 1.55 seconds from the median paired warm WAV export and reduced whole-app CPU time by 45.33%.** All four pairs favored the new code. Peak resident memory rose by a median 76.34 MiB (+3.91%) in four of four pairs. Peak physical footprint increased in three pairs, with a paired median rise of 52.80 MiB (+3.43%). This experiment qualifies the offline change for the tested scene. The [original INC comparison](../) and [full release requirements](../registration/) stay separate.

## A completed export in Studio

Each fresh muted Chromium session opened the same 64-device iframe project, edited it for 24 seconds, then exported the complete scene twice. All 16 WAVs matched byte for byte. The second WAV return was the preselected measure. B denotes [before](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) and A denotes [after](https://github.com/sandwichfarm/wubl/commit/b5cc1af4ec6341ad7f51b3a151f5e18c24f3d7b0) **only in this order column**. Both builds used the corrected iframe path, no compiled guest substitutions and no processor workers in this particular scene.

| Pair | Order | First WAV ms, before → after | Warm WAV ms, before → after | Warm frames/s gain | Warm tree CPU ms, before → after |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | BA | 4,332.3 → 2,883.3 | 4,315.0 → 2,745.3 | 57.18% | 8,685 → 4,736 |
| 2 | AB | 4,419.0 → 2,832.9 | 4,361.2 → 2,740.5 | 59.14% | 8,759 → 4,748 |
| 3 | AB | 4,381.1 → 2,866.9 | 4,284.4 → 2,746.0 | 56.02% | 8,611 → 4,720 |
| 4 | BA | 4,487.2 → 2,834.4 | 4,260.7 → 2,757.9 | 54.49% | 8,466 → 4,700 |

| Paired median change | First export | Warm export |
| --- | ---: | ---: |
| Elapsed time until WAV return | −35.23% | −36.14% |
| Frames per second | +54.40% | +56.60% |
| Application CPU time | −42.10% | −45.33% |
| Editor main-thread CPU time | −54.86% | −55.97% |
| Peak simultaneous physical footprint | +1.78% | +3.43% |
| Peak simultaneous resident memory | +0.72% | +3.91% |

The [per-trial summary](summary.json) retains the clock brackets, total, main, peaks, playback observations and error flags. The product clock ends when Studio returns the WAV. The broader resource window includes verification and hashing. Medians use each matched pair's relative change. A shorter duration and a higher rate have different denominators.

Each file contains 839,225 stereo frames at 48 kHz, 16-bit PCM, 3,356,944 bytes. WAV SHA-256 `28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772`. PCM SHA-256 `5038f6d367b14369b6f5460e0e7f55c08d79c3495fe1ab360e7b446759c0b7d8`.

The [prior original JavaScript INC sessions](../editor-audit/) on this same immediate Web fixture returned the second WAV in **4,178.2–4,205.8 ms** across three trials. This candidate took **2,740.5–2,757.9 ms**. The output and workload match. INC ran during the earlier matrix, outside this interleaved comparison. No matched percentage against INC follows from those ranges.

The [arithmetic and archive review](arithmetic.md) was conducted by the author of the measurement adapter. It checks the raw figures, exclusions, memory cost and digest substitutions separately.

## What the change fixes

Separate terminal replies were waking the planner one position at a time. Every pressure wait flushed incomplete groups, defeating the existing grouping of up to eight safe consecutive blocks. The [isolated change](https://github.com/sandwichfarm/wubl/commit/b5cc1af4ec6341ad7f51b3a151f5e18c24f3d7b0) waits for enough completions for one full refill after the window fills. The planner still emits every original interval. The 5 ms progress poll, cancellation, 5 s stall test, exact ownership rules, event boundaries, explicit flush and final drain remain in place. A partial terminal stall can report a different stage. The cadence also affects ungroupable graphs.

The [independent review](review.md) covers a separate untimed Chromium export. For 104,960 logical blocks the physical send count fell from **91,510 to 23,540**, down 74.3%. The outstanding peak remained 33. The identical WAV also took 32,290 requests on Rust NAP-FLOW and 35,000 on previous standalone FLOW. These four instrumented width counts establish the mechanism. Timing comes only from the eight unwrapped application launches above.

The [new regression](https://github.com/sandwichfarm/wubl/blob/b5cc1af4ec6341ad7f51b3a151f5e18c24f3d7b0/apps/studio/test/offline-delivery.test.ts) separates terminal replies. It failed before the change and passed after it. The [qualification record](qualification.json) covers all 230 focused tests across 22 suites, TypeScript, stacked quality checks and browser width receipts. The simulated grouping case opts a synthetic processor into spans. Real Acid does not opt in.

## Decision and limitations

The private plan recorded this rule before the change. The public plan and registration replace the local output path. The archived operator plan carries the registration digest.

> Retain only with four eligible before/after WAV pairs, at least three faster directions, median paired relative second-export frame rate increase >=5%, unchanged required hashes, no new audio loss, and regression and independent review. This short editor study cannot replace any registered W8 gate.

The [initial plan](plan.json) and [completed registration](registration.json) set four eligible pairs, at least three favorable directions, at least 5% median second-export rate improvement, unchanged hashes, no new audio loss, regression checks and independent review. The [independent reviewer](independent.md) checked all 16 resource windows, the release archive and the regression. **Keep the refill change.** All eight runs checked 96 switches, clean steady playback and an independently complete graph from Play with zero reported XRUNs and skips. The immediate fixture masks application-level startup. Each run exceeded the existing 8 ms JavaScript switch budget once. No UI, sustained playback, route or hardware latency claim is made.

The first 45-minute allowance began at 22:41:41.540 UTC on 26 December 2026. Timing ended at 22:52:32.979 after 10.86 minutes of that allowance. No replacement ran. See the [before](before.json) and [after](after.json) machine snapshots. The Mac stayed on AC, both endpoint censuses were empty and no thermal warning was reported. Measured whole-machine busy readings ranged from 24.09% to 28.54%.

The [sealed comparison](prepared.json) fixes the code, browser, measured assets and operator. The only application edit is the refill inside `Studio.renderOffline` plus its import of the existing span bound. The second changed file adds the regression. A preparation check rejected newly compiled, byte-different desktop sidecars before any launch. After verifying no native source changes, the stock packager reused all three W8 native executables and the original observer. The second preparation matched every host digest. The study exercised Web only.

## Replay

Use Node 26.14.0, the locked dependencies and a separate checkout **W8** at [9b76e8b0](https://github.com/sandwichfarm/wubl/commit/9b76e8b09a520f6a45c6d42d873d2bd622b73b82). This is the pre-change application plus its frozen registration. Point **STUDY** to a verified [unpack of the main study](../replay/). Begin in this directory.

```sh
set -eu
d="$PWD"
shasum -a 256 -c SHA256SUMS
work=$(mktemp -d)
cat evidence-*.part | tar -xz -C "$work"
cd "$work"
shasum -a 256 -c SHA256SUMS
node operator/driver.mjs replay --study "$STUDY" --wubl "$W8" --out "$work/trials" \
  --seal 38ca9c3d7368804beb81c77daa7dffbc3a56182c91fb5fbb7490d057aa3844f5 > replay.json
cmp replay.json "$d/summary.json"
W="$W8" U="$STUDY" node --test --test-concurrency=1 operator/private.test.mjs
```

The two parts join to SHA-256 `85047963e61f3629b8be8798e267eca91f1b9ccae426c146a1e59fae0aeeb548`. Inside are six operator and test sources, 43 structured records, the release receipt and a checksum list. The [collector](export.mjs.gz) substitutes a local placeholder for each distribution path and a nonnumeric label for the eight launcher IDs. Only dependent digest references change. The two registration files shown here replace the local output directory. Their original digests remain in the receipts. No private working directory is required to replay the outcomes.

The [comparison of original and public records](verification.json) verified every unchanged byte, reconstructed both sets of digest references and compared every remaining result field with [this verifier](verify-release.mjs.gz). All six extracted operator self-tests pass using the pre-change source. The isolation self-test intentionally rejects the new application as the old baseline.
