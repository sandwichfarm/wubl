# Acid on standalone FLOW

This comparison ports [wubl #177](https://github.com/sandwichfarm/wubl/tree/b77c1c45f827f990c494a2d0ea09f4d902c6d54f/tests/bench) to pinned Studio processors. Arm D uses the iframe and E uses the compiled guest. Both load the `acid` instrument. The report keeps the historical `acid` and `acid-wasm` column names.

## Check the harness

From the repository root, with the Playwright Chromium browser installed, run the synthetic tests. The smoke check also needs the standalone production Studio build in `apps/studio/dist` or `DIST`.

```sh
node --test tests/bench/acid-flow/*.test.mjs
node tests/bench/acid-flow/smoke.mjs
```

The smoke check compares 384,000 samples in the real Workbench and checks the independently recorded #196 PCM hash. It verifies both mounted pins, matches their normalized layouts and plays a mixed scene through the muted Web Audio mixer. It checks repeatability across two Studio renders. It records no timings.

## Read the comparison

Only the [standalone operator](../standalone/) launches `run.mjs`. Its deadline and a local 20-minute limit both apply. The run requires AC power. Each of six rounds visits 1, 4, 8, 16 and 32 Acid instruments. The first count rotates. At every count the two guests run consecutively, three pairs in each order. All 60 observations share one Chromium launch and have fresh browser contexts. Every context uses the Starter project to warm Studio before clearing its tracks.

- **Workbench** measures concurrent setup through the first reset. After 64 warmup blocks and another reset, each of 375 timed rounds waits for every guest to return one decoded 512-frame stereo block. The input score varies waveform, filter poles, accents and notes at sample offset 27. The reported percentiles use nearest rank. The maximum is the largest observed round. A round over 10.67 ms exceeds one block of audio.
- **Live** loops transposed one-bar patterns at 120 BPM with slides, overlaps, accents and a cutoff lock. All faders are at −30 dB. The horizon is 40 ms. Collection begins after two seconds and all loading grace periods. At least four seconds elapse between complete mixer meter reports. Each starved ring in a 128-frame quantum counts as one XRUN. These counts describe the muted mixer. Hardware output latency is unknown.
- **Export** times the second two-bar render into memory. Both renders must contain finite, non-silent, identical stereo Float32 samples, with no skipped modules. The PCM digest must agree across both projections and all repeats at the same count. WAV encoding and digest work stay outside the timer.

`OUT` holds one JSON object per attempted trial, including stage, status, raw rounds, profile and artifact proofs, routing counters and system load. `OUT.meta.json` records the build, original and current guest digests, raw and gzip byte counts, runtime and preflight checks. Gzip uses level 9 on the exact guest bytes. These sizes exclude registry and Studio packaging. CPU utilization covers the whole machine.

Only a complete verified matrix produces `OUT.summary.json`. Its `complete` field indicates evidence completeness. Check `cleanLive` and per-group XRUNs independently. Ratios divide D time by E time within each pair. A ratio above one means E finished sooner. A short live window cannot establish sustained capacity.
