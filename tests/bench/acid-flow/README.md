# Acid on INC and standalone FLOW

This comparison uses the [wubl #177](https://github.com/sandwichfarm/wubl/tree/b77c1c45f827f990c494a2d0ea09f4d902c6d54f/tests/bench) score, 48 kHz stereo output and 512-frame blocks. A uses the original unpinned INC Acid document and its existing Workbench driver. D and E use the retained standalone iframe and compiled guest. I and W use the candidate iframe and compiled guest. All five run Studio's `acid` instrument.

## Check the harness

With Playwright Chromium installed, run the synthetic and static browser tests from the repository root. The optional smoke command needs the indicated Studio build and records no timings.

```sh
node --test tests/bench/acid-flow/*.test.mjs
ARM=A DIST=/absolute/path/to/INC/dist node tests/bench/acid-flow/smoke.mjs
ARM=D DIST=/absolute/path/to/retained/dist node tests/bench/acid-flow/smoke.mjs
ARM=I DIST=/absolute/path/to/candidate/dist node tests/bench/acid-flow/smoke.mjs
```

The smoke check compares 384,000 samples in the real Workbench and checks the independently recorded #196 PCM hash. It verifies the original bytes or both projection pins, checks normalized layouts, plays through the muted Web Audio mixer and compares two Studio renders. For FLOW it also plays a mixed scene.

## Read the comparison

Only the [standalone operator](../standalone/) launches `run.mjs`. Its deadline and a local 35-minute ceiling both apply. The run requires AC power. The operator fixes the [order](../standalone/order.mjs) before measurement. Each of six rounds visits 1, 4, 8, 16 and 32 instruments. At each count, three seeded permutations of the five arms alternate with their exact reversals. Every one of the 150 observations starts a fresh Chromium process and a private browser context. Studio loads the Starter project before clearing its tracks. Unmeasured preflights check the score, runtime, artifact identities and exact PCM on all three builds.

| Phase | Retained evidence |
| --- | --- |
| Workbench | Setup runs from concurrent driver creation through first reset. After 64 warmup blocks and a second reset, each of 375 timed rounds waits for every guest to return one decoded stereo block. The input varies waveform, filter poles, accents and notes at sample offset 27. Nearest-rank percentiles and the maximum use every observation. A round over 10.67 ms exceeds one block of audio. The wider process window includes source lookup, setup, warmup, reply-shape checks and teardown. |
| Live | Transposed one-bar patterns at 120 BPM with slides, overlaps, accents and a cutoff lock. All faders are −30 dB. The horizon is locked to 40 ms. Collection begins after two seconds and the loading grace period. At least four seconds elapse between complete meter reports. Each starved ring in a 128-frame quantum counts as one XRUN. A clean window also requires at least 375 completed blocks per device, a 2,432-frame lead and zero routing or health failures. The process interval includes warmup. Hardware output latency is unknown. |
| Render | Each two-bar in-memory render is timed separately, with the second preselected as warm. Both must contain all 192,000 finite, non-silent stereo frames, no skipped modules and identical Float32 values. After both timers stop, the PCM digest must match the independent frozen reference for that count. These renders omit WAV encoding. The matched editing sessions separately measure complete WAV throughput. |

`OUT` holds one JSON object per attempted trial, including stage, status, raw rounds, profile and artifact proofs, routing counters and machine observations. Each `processPath` points to a separate process-tree recording. Machine load and whole-system busy percentages cannot substitute for application CPU. `OUT.meta.json` records each build, original and current guest digests, raw and gzip byte counts, runtime and preflight checks. Gzip uses level 9 on the exact guest bytes. These sizes exclude registry and Studio packaging.

Only a complete verified matrix produces `OUT.summary.json`. Its `complete` field indicates evidence completeness. Check `cleanLive`, per-group XRUNs and process qualification independently. For a pair such as AI, throughput changes use 100 × (time A / time I − 1) at equal count and work. A secondary gain requires at least 5% paired median increase and five of six favorable pairs. The report retains individual changes and flags the numerical threshold separately. A short in-memory or batch result cannot establish an application or capacity gain.

The historical 60-row D/E archive remains readable under its original two-arm order and ratio convention. That experiment reused one browser process and isolated each observation in a fresh context. Keep it separate from this fresh-process comparison.
