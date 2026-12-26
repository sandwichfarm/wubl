# Acid stopped during Ubuntu worker coverage

**The W4 Ubuntu check failed during graph setup.** Two later macOS probes reached the end of the fixture and produced identical PCM hashes. They recorded different branch coverage. Neither identifies the cause of the Ubuntu stop or measures application performance.

## The Ubuntu failure on 26 December 2026

The [application coverage job](https://github.com/sandwichfarm/wubl/actions/runs/51937446940/job/160583750847) used Ubuntu 24.04 and Node 26.13.1. GitHub tested merge `d71d41f4da79975d8a2eac206f0899aecce6e517` of the [W4 candidate](https://github.com/sandwichfarm/wubl/commit/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571) into `fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2`. The job installed Chromium 159.0.8154.6 and reported it in the preceding host check. The failed processor check exited before printing its own version.

At 12:30:32 UTC the [readiness predicate](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/flow-processor.mjs#L106-L115) reported `acid stopped no audio for 1502 ms`. It was waiting for all 32 Acid instruments and 32 Saturate inserts to stream. A stopped device makes this predicate throw immediately, independently of its 8 s timeout. The snapshot reports the first stopped device in array order. It gives neither a track number nor the order of stops. No placement result, playback measurement or offline PCM comparison followed.

The [Studio watchdog](../../../../../apps/studio/src/audio/studio.ts) and [request check](../../../../../apps/studio/src/audio/health.ts) imply an outstanding local request and an active 1,500 ms watchdog. The audio clock runs stopped audition requests before Play. The log lacks a request trace that could separate guest execution, queueing, late delivery and profiler effects. See [Ubuntu readiness issue 223](https://github.com/sandwichfarm/wubl/issues/223). The [packaged Linux failure](https://github.com/sandwichfarm/wubl/issues/226) occurred after readiness in a different graph.

| W4 source | SHA-256 |
| --- | --- |
| [Complete downloaded job log](https://github.com/sandwichfarm/wubl/actions/runs/51937446940/job/160583750847) | `66d4f6c33d367cf0898345d79ff5e4ff4dc640b6437687ac641f63cdeb266a7b` |
| [Verbatim lines 4739–4763](processor-startup.txt) | `41236ed32cfa61594b059cc896948c12c62d44641695102b660f38e1e0723cca` |
| [Partial coverage archive uploaded by the failed job](https://github.com/sandwichfarm/wubl/actions/runs/51937446940/artifacts/17912017799) | `2c85522003d72632fba9a80d2ee093d175eb6f4dc81f318ed55f64d1c2d0c4c0` |

## What the profiler measures

The [processor collector](../../../../../scripts/coverage/web-processor.mjs) accepts only the reviewed program in a worker realm. It checks all four instances independently for callback activation and measured execution inside the DSP loop. The original preload also enabled precise profiling of the main page during this journey. Those page counters earned no credit here. The [page and guest journeys](../../../../../scripts/coverage/web.mjs) and [host checks](../../../../../scripts/coverage/web-flow.mjs) provide their own evidence.

The [adjusted preload](../../../../../scripts/coverage/web-cdp.mjs) leaves the main page unprofiled during this processor check and retains frame traversal and precise child profiling from launch. It adds a bounded diagnostic for matching device warnings. The [preload tests](../../../../../tests/coverage/web-cdp.test.mjs) distinguish these paths. The graph, isolation checks, deadlines, watchdog, worker proofs, edits and PCM comparisons stay in force.

## Matched macOS probes

The [original receipt](receipt.json) binds the W5 candidate `a92266a67897c5e8c4ae0b725bccaca58111c05a` to verification checkout V5 `38d48ff0ec39a441ead89155e2627b00d7862f23`. The driver built Studio once from that checkout with Vite 8.4.0, hidden source maps and no minification. It ran Chromium 159.0.8154.6 once per preload in this fixed order.

1. **Previous** used the V5 preload. Its bytes match W4.
2. **Worker only** used the same build and runner with the replacement preload whose bytes match `beebc690be44288090cf33362c5319db7d217ffa`. Only the preload came from that revision.

Both [fixture records](journeys.jsonl.gz) report worker effects on zero-based tracks 0, 8, 16 and 24. Each paired control was five tracks higher. The [fixture](../../../../../tests/e2e/flow-processor.mjs) compared stereo PCM sample by sample within each pair over 24,000 frames at 48 kHz, before and after editing Drive on tracks 0 and 5. All eight hashes at each stage match across runs. Only the edited pair changed. These local runs have one observation per preload and no timing control. W5 later failed separate release checks. These rows qualify neither a later release nor Linux readiness and consume no performance trials.

| Observations | Previous | Worker only |
| --- | ---: | ---: |
| [Source layout](locations.json.gz), files | 22 | 22 |
| Measured DSP lines per worker within lines 168–192 | 16 × 4 | 16 × 4 |
| Positive lines | 368 / 713 | 368 / 713 |
| Positive statements | 468 / 972 | 468 / 972 |
| Positive functions | 88 / 171 | 88 / 171 |
| Positive branch arms | **347 / 1,087** | **346 / 1,087** |
| Worker script rows including four activation records | 76 | 66 |
| Function records | 7,277 | 6,410 |
| V8 ranges | 20,479 | 17,912 |

Of 2,943 location keys, the only change in hit status was the exact-target arm of [Saturate’s Ramp.next](../../../../../devices/fx-saturate/src/device.ts#L95), line 95, columns 56–70, branch 7 arm 0. Line 95 executed in both runs. The [detailed comparison](ramp.json.gz) groups the raw V8 samples by worker, excludes activation-only and non-block records, then selects the innermost range containing each probe offset. The assembled program uses UTF-16 offsets. The method spans `[58770, 58869)`. The four probes are 58770, 58809, 58824 and 58836.

| Ramp.next deltas | Previous | Worker only |
| --- | ---: | ---: |
| Calls | 2,321,774 | 2,297,344 |
| Active updates | 1,440 (512 + 928) | 512 |
| Assigned the exact target | 1 | 0 |
| Incremented the current value | 1,439 | 512 |

For every precise method record, target assignments plus increments equal active updates. One worker in each recording had active updates. Several ramp instances share this code. These observations cannot identify a specific knob or event, establish why the update counts differ, or show equal branch behavior. No hits carry over to another run.

## Verify the archive

Run in this directory with Node 26.14.0. The [checksums](SHA256SUMS) cover these instructions, the [read-only replay](replay.mjs.gz) and each evidence member. The default replay checks the source locations, all point outcomes, both PCM receipts, per-worker activation and the raw ramp counters. It starts no browser.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
gzip -dc replay.mjs.gz | env -u WUBL_V5_ROOT node --input-type=module
```

To regenerate processor identity, per-worker DSP proofs and counter digests from both archived profiles, set `WUBL_V5_ROOT` to an absolute path to the V5 checkout with its original dependencies and generated device pins. The optional pass calls the repository’s `verifyProcessor` in memory. It was checked against V5.

```sh
gzip -dc replay.mjs.gz | WUBL_V5_ROOT="$WUBL_V5_ROOT" node --input-type=module
```

The [original probe driver](isolated-processor.mjs.gz) documents how the two captures were made. Its decompressed SHA-256 is `script` in the top-level receipt. Each run’s `script` and `preload` identify the copied collector and preload. The `layout` and `census` digests cover the uncompressed common locations and the [previous](previous/counts.json.gz) and [worker-only](worker-only/counts.json.gz) point rows, respectively.

The `raw` fields refer to the private, original compressed profiles. The public [previous](previous/processor-v8.json.gz) and [worker-only](worker-only/processor-v8.json.gz) profiles retain every row and counter. Each run’s four opaque object URLs were replaced with aliases in encounter order before recompression. Reversing the aliases in memory restored both original uncompressed byte streams exactly. The aliases carry no cross-run track identity. Use `SHA256SUMS` for the public bytes.
