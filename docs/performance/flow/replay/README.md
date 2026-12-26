# Rebuild the application tables

The [registered order and build identities](../registration/) are the reference for the [raw records](../runs/). The [operator](../../../../tests/bench/standalone/README.md) reconstructs the report from those records. The four table generators in this folder check the registration again and publish the comparisons in [capacity and sustained playback](../capacity/), [editing and input](../editing/), [Acid](../acid/) and [diagnostics](../diagnostics/).

The source bundle contains 33 files and a checksum list. Its gzip stream has SHA-256 `dd13a10b3c8ff2406af6c6bb4b6f9b2ade1a22e9cc6a8fa505f8a14748da5d73`. Extract into an empty directory and inspect the sources before running them. Use Node 26 and the locked dependencies from the Wubl root. The following steps need no browser, device or private configuration.

```sh
set -eu
root="$PWD"
d="$root/docs/performance/flow"
scratch=$(mktemp -d)
mkdir "$scratch/src"
(cd "$d/registration" && shasum -a 256 -c SHA256SUMS)
(cd "$d/replay" && shasum -a 256 -c SHA256SUMS)
cat "$d"/replay/reports-*.part | tar -xz -C "$scratch/src"
(cd "$scratch/src" && shasum -a 256 -c SHA256SUMS)
node tests/bench/standalone/run.mjs | cmp - "$d/registration/order.json"
status=0
node tests/bench/standalone/run.mjs --unpack "$d/runs" \
  --out "$scratch/study" > "$scratch/summary.json" || status=$?
test -s "$scratch/study/report.json"
printf 'Operator exit %s\n' "$status"
node "$scratch/src/rebuild.mjs" --wubl "$root" --study "$scratch/study" \
  --registration "$d/registration" --out "$scratch/tables"
cmp "$scratch/tables/SHA256SUMS" "$d/replay/tables.sha256"
(cd "$scratch/tables" && shasum -a 256 -c SHA256SUMS)
(cd "$d" && shasum -a 256 -c replay/tables.sha256)
```

Exit 1 can report a failed or incomplete observation in an otherwise valid archive. Inspect `summary.json` and the detailed `study/report.json`. A digest mismatch, missing report or exception invalidates the replay. Keep the failed positions and any recorded replacement when interpreting the tables. The denominators include scheduled positions that produced no usable metric.

The separate [historical study](../historical/), [early experiments](../prototypes/) and [functional controls](../qualification/) use different inputs. Their results never fill a missing application trial.
