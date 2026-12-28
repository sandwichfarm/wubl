# Inputs and replay

[Qualification](./README.md) · [Failure analysis](./DIAGNOSIS.md) · [Inventory](./inventory.json)

## Identity

Use separate source trees for [W3, 81748594207bc90dd94021ddac05911f2245bc6f](https://github.com/sandwichfarm/wubl/blob/81748594207bc90dd94021ddac05911f2245bc6f/package.json) and [W4, 3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/package.json). Both pin [FLOW f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/bootstrap.ts). The [build record](./builds.json) identifies the paired inputs, selected source file hashes and changed paths from each build's source inventory. A null hash means the file was absent in that revision.

The qualification machine used Darwin 24.6.0 arm64, Apple M4 Max, 16 cores and 48 GiB RAM. The local toolchain included Node 26.14.0, pnpm 10.24.0 and Playwright 1.65.1. Browser reports identify Chromium 159.0.8154.6, Firefox 159.0 and WebKit 27.2. These functional probes were outside the timed benchmark. They do not record a thermal, load or cache baseline. Fresh processes do not ensure cold system caches.

For each distribution the probes took the sorted list of relative `.js`, `.css`, `.html` and `.wasm` paths, paired each path with its file SHA-256, serialized that array with `JSON.stringify` and hashed the resulting string with SHA-256. Each input had 287 matching files. The digest excludes other assets, including maps and fonts.

| Input | SHA-256 |
| --- | --- |
| W3 paired Studio | `0e0d261b23b27e192ac549dea791188d0be1672f092354c88b84963b938c5ccb` |
| W4 paired Studio | `48e91a28b145ca05465046b15a5d9bbf07eae6fd22d35769e5ab884fee24ad09` |
| W3 coverage Studio, also used without coverage collection | `8fa97f130be352b8d366a39aed4e975821acdc5113046afc3c1bd03a8fbbb206` |
| W3-based guarded coverage experiment | `55f1a3a30e9354f9dc41fd1248794eeb5dee5803770618b6a24c58749f14996b` |

The [inventory](./inventory.json) lists byte sizes and SHA-256 for the evidence and source files in this bundle. The eight NDJSON streams, six browser receipts, distribution comparison and owner test output are byte copies. The three other browser receipts, all failed scaled-input attempts, have the shared journey directory replaced by `<guard-compare>` in two error traces per receipt. `originalSha256` records the prior digest for a source with local path substitutions or a log with temporary paths removed. The Torus journey logs use `<journey>`. The later launcher summaries retain the receipt basenames. The build, status and observation indexes are derived from the recorded files. Authored Markdown and the inventory itself are outside that inventory.

## Replay the paired distributions

Use the repository's build prerequisites and the matching Playwright browser installations. Set `W3` and `W4` to the respective source directories. Set `TORUS_EVIDENCE` to the absolute path of this directory. The scripts run from W4 to use its [local distribution fixture](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/fixtures/static-distribution.mjs) and [muted Studio observer](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/fixtures/static-probe.mjs). Both fixture hashes match W3. The included [frame check](./source/paired/torus-paired.mjs.txt) accepts the appropriate dispatch per build.

The original paired runs used the ordinary `apps/studio/dist` outputs. The macOS packaging task includes `pnpm build`. This narrower command produces the Studio inputs. Compare the resulting asset hashes before treating a replay as equivalent.

```sh
(cd "$W3" && pnpm install --frozen-lockfile && pnpm build)
(cd "$W4" && pnpm install --frozen-lockfile && pnpm build)
export W3_DIST="$W3/apps/studio/dist"
export W4_DIST="$W4/apps/studio/dist"
cd "$W4"
probe="$(mktemp -d)"
mkdir "$probe/paired" "$probe/non-profile"
for group in paired non-profile
do
  for source in "$TORUS_EVIDENCE/source/$group/"*.mjs.txt
  do
    name="$(basename "$source" .txt)"
    cp "$source" "$probe/$group/$name"
  done
done
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
```

Run each command independently. A failed arm makes its launcher exit nonzero. Retain the timestamped receipt in `$probe/paired` for every attempt, including failures. The second launch is specific to macOS.

```sh
node "$probe/paired/paired.mjs" "$W3_DIST" "$W4_DIST"
node "$probe/paired/torus-gpu.mjs" "$W3_DIST" "$W4_DIST"
```

The scripts use a separate browser and context per arm, a local static origin, blocked service workers, a 1440 × 900 viewport and `?starter`. They check distinct distributions, the exact Torus HTML hash, dispatch and live owner. The scripts compare state only after both arms of a pair complete. The [first](./paired/receipt-2026-12-26T10-50-45.260Z.json) and [second](./paired/metal-receipt-2026-12-26T10-53-18.162Z.json) reports contain the expected distribution digests. The launchers enforce distinctness. Compare both exact application hashes with the table above.

## Replay the full Chromium diagnostics

Use the paired build and extraction commands above. Both follow-up launchers use the full Chromium channel. They share the original interaction helpers and gather geometry only on failure. Run them separately and retain both nonzero statuses if the failure recurs.

```sh
mkdir "$probe/guard-compare"
cp "$probe/paired/"*.mjs "$probe/guard-compare/"
for source in "$TORUS_EVIDENCE/source/guard-compare/"*.mjs.txt
do
  cp "$source" "$probe/guard-compare/$(basename "$source" .txt)"
done
node "$probe/guard-compare/full-click.mjs" "$W3_DIST" "$W4_DIST"
node "$probe/guard-compare/full-key.mjs" "$W3_DIST" "$W4_DIST"
```

Read the [failure receipts](./guard-compare/README.md) before attributing a timeout. The scripts log the reported bounding box and the local and host hit lists. The on-card estimate multiplies each guest coordinate by the reported transform scale and adds the corresponding iframe origin. Preserve a new control's outcomes separately from these original attempts.

## Replay the scaled Chromium checks

The [four scaled pairs](./scaled/README.md) use the ordinary W3 and W4 distributions above. Each launcher requires both 328-file tree digests from the first-frame section below, the 287-asset hashes and the W4 fixture hashes. The [site launcher](./source/scaled/site/site-run.mjs.txt) additionally checks the known inline bootstrap and native call location. The earlier attempts preserve their original checks. A failure is an expected historical outcome for the first three pairs. Keep any replay result distinct.

Run the paired setup through the extraction of `$probe/paired` above. This step makes a new tree for all four independent source revisions. It restores the relative `../guard-compare/` imports from the same five byte-matched helpers in [the paired sources](./source/paired/journey.mjs.txt). The checkout provides Playwright and both W4 fixtures. Compare the included fixture mirrors before launching.

```sh
cd "$W4"
scaled="$probe/scaled-replay"
mkdir "$scaled" "$scaled/guard-compare"
for name in observe journey torus-paired attached-frame diagnose
do
  cp "$probe/paired/$name.mjs" "$scaled/guard-compare/$name.mjs"
done
for name in static-distribution static-probe
do
  cmp "$TORUS_EVIDENCE/source/scaled/fixtures/$name.mjs.txt" "tests/e2e/fixtures/$name.mjs"
done
for attempt in first-attempt second-attempt third-attempt site
do
  mkdir "$scaled/$attempt"
  for source in "$TORUS_EVIDENCE/source/scaled/$attempt/"*.mjs.txt
  do
    cp "$source" "$scaled/$attempt/$(basename "$source" .txt)"
  done
done
```

Run the following commands individually from the W4 checkout. The first three launchers preserve the failed controls. The last uses a Chromium conditional breakpoint, which must resolve to exactly one call in the same deployed program. A pause fails that attempt. These are isolated functional checks with muted output. Each command writes the timestamped receipt next to its launcher. The first three launchers can include the local journey directory in an error trace. Remove that directory before sharing any replay logs.

```sh
node "$scaled/first-attempt/run.mjs" "$W3_DIST" "$W4_DIST"
node "$scaled/second-attempt/run.mjs" "$W3_DIST" "$W4_DIST"
node "$scaled/third-attempt/run.mjs" "$W3_DIST" "$W4_DIST"
node "$scaled/site/site-run.mjs" "$W3_DIST" "$W4_DIST"
```

## Replay the first-frame check

Set up the same distributions and `probe` directory as above. The published clean launcher reads the W4 fixture and Playwright from the W4 working directory and takes both distribution roots from the environment. The Python comparison uses the same environment variables. These are path substitutions. The [recorded source hashes](./w4-clean/receipt-2026-12-26T11-29-29.945Z.json) refer to the original files. The [inventory](./inventory.json) records both forms where they differ. The exact byte comparison and the launcher's `--verify` step require the complete distribution hashes, including assets outside the 287-file subset.

| Directory | SHA-256 of all 328 path and file digest pairs |
| --- | --- |
| W3 | `7c2b3fbf61cc058f0dd924741e06fa993b69d6bb4354c77ef150e9fa2ba81921` |
| W4 | `ff09b80e4b87ab2a509c5b4a4332a59fd76557ff9fe6927016fc81804bef751a` |

```sh
cd "$W4"
clean="$probe/w4-clean"
mkdir "$clean"
for source in "$TORUS_EVIDENCE/source/w4-clean/"*.txt
do
  cp "$source" "$clean/$(basename "$source" .txt)"
done
cp "$TORUS_EVIDENCE/non-profile/extended.ndjson" "$TORUS_EVIDENCE/non-profile/gpu.ndjson" "$probe/non-profile/"
node --test "$clean/owner.test.mjs"
node "$clean/run.mjs" --verify
python3 -ISB "$clean/equivalence.py" > "$clean/equivalence.json"
cmp "$clean/equivalence.json" "$TORUS_EVIDENCE/w4-clean/equivalence.json"
```

Only the next command in this section starts browsers. It requests software rendering for these local, verified distributions. W4 runs first. The [original owner histories](./w4-clean/README.md) remain separate from the shape-button controls.

```sh
node "$clean/run.mjs" --pair
```

## Replay the W3 startup observations

These runs used the archived W3 [coverage build configuration](https://github.com/sandwichfarm/wubl/blob/81748594207bc90dd94021ddac05911f2245bc6f/scripts/coverage/web.mjs#L91-L97) with unminified Studio code and hidden source maps. V8 coverage collection was off. The output is distinct from the ordinary distribution. The following build recipe mirrors that configuration into a new temporary directory after the W3 build above. The collectors reject a different digest. Generated source, dependency versions and the build environment can affect it. If the digest differs, preserve the original evidence separately. The debugger columns in `repeat.mjs` are specific to those assets.

```sh
export WUBL_W3_COVERAGE_DIST="$probe/w3-coverage"
(
  cd "$W3" && node --input-type=module <<'JS'
import { build } from 'vite'
import { resolve } from 'node:path'
await build({
  root: resolve('apps/studio'),
  configLoader: 'native',
  plugins: [],
  build: { outDir: process.env.WUBL_W3_COVERAGE_DIST, emptyOutDir: true, sourcemap: 'hidden', minify: false }
})
JS
)
```

Run the copied scripts from the W4 root. Only three local path expressions in each non-profile source were changed for publication. The working directory now supplies Playwright and the [Torus E2E observer](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/torus.mjs). The environment variable supplies the archived distribution. Each `meta` row reports the observer callback hash, expected `491c87ab5a93a585195420fa0ce5f4e276104b009dafa7c2cfecbd581d463358`. Only `init` modes install that audio observer.

```sh
cd "$W4"
np="$probe/non-profile"
node "$np/probe.mjs" clean init clean-trace init-trace noop-trace > "$probe/first.ndjson"
node "$np/extended.mjs" clean init observe-trace > "$probe/extended.ndjson"
node "$np/diag.mjs" diag-software diag-metal > "$probe/diag.ndjson"
node "$np/reasons.mjs" diag-software > "$probe/reasons.ndjson"
node "$np/timed.mjs" diag-software diag-metal > "$probe/timed.ndjson"
node "$np/repeat.mjs" diag-software init-diag-software diag-metal > "$probe/repeat.ndjson"
node "$np/gpu.mjs" clean-metal init-metal clean-default clean-software > "$probe/gpu.ndjson"
node "$np/timeline.mjs" clean-software clean-metal > "$probe/timeline.ndjson"
```

Read the frame history and status samples even when a collector exits successfully. A recovered device can have a failed first frame. The first six [instrumented attempts](./DIAGNOSIS.md#earlier-instrumented-attempts) used changing diagnostics. The last two used a temporary guarded asset set. Their Torus logs and runner summaries are preserved for provenance. Those experimental trees are not distributed as W4. Use the paired distributions for the production comparison.
