# Isolated Kehto endpoint experiment

[Kehto #572](https://github.com/kehto/web/pull/572) adds asynchronous endpoint lookup. This comparison uses commit `29be5277310aeec642e0389efb5b3415c7899a3b`. The script clones the local repositories into a temporary directory, builds the pinned shell and links it only inside the disposable wubl clone. It removes both temporary clones on exit. The requested output must be new. It includes `REPRO-572.txt` with both commits and the index hash. Set `PNPM_OFFLINE=1` to require cached packages.

From a committed wubl tree with a local Kehto repository containing the pinned commit, run the following. Substitute the absolute path to the Kehto clone.

```sh
kehto=/absolute/path/to/kehto
out="$(mktemp -d)"
tests/bench/sweep/repro-572.sh HEAD "$kehto" "$out/dist"
export TRIALS=3 SECS=15 COUNTS=16,64,76,80,84 TARGETS=shell MODES=lock
export BASELINE_LABEL=main FEATURE_LABEL=worker
FEATURE_QUERY='?kehto=worker' node tests/bench/sweep/compare.mjs \
  "$out/dist" "$out/dist" "$out/runtime.jsonl"
FEATURE_QUERY='?kehto=worker&sink=worker' node tests/bench/sweep/compare.mjs \
  "$out/dist" "$out/dist" "$out/combined.jsonl"
node tests/bench/sweep/report.mjs "$out/runtime.jsonl"
node tests/bench/sweep/report.mjs "$out/combined.jsonl"
```

A missing commit, dependency or build failure, missing endpoint lookup or existing output produces a nonzero exit. The build script requires git, pnpm, grep and shasum. Benchmarks run separately. Confirm the runtime placement, handler activity and sink activity before interpreting worker measurements. [The matched sweep guide](README.md) explains what counts as a clean trial.
