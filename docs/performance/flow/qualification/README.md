# Functional qualification before timing

**25 of 26 launches passed.** The corrected JavaScript path (I) and its compiled (W) and mixed (M) counterparts produced the expected initial PCM at 64 modules on Web and desktop. The desktop alternative with all processors on the iframe main thread (P) lost samples at startup. Nine partially late writes missed 16 lane-quanta over three mixer ticks. The mixer reported 16 underruns. The following second of clean steady output could not restore the failed startup or its PCM digest.

| Probe | Web | Local macOS | Selection |
| --- | ---: | ---: | --- |
| 64 modules, fixed score | 5/5 | 4/5 | I, W, M, R, P |
| 64 modules, distinct source attacks | 5/5 | 5/5 | I, W, M, R, P |
| 32 modules, fixed score | 3/3 | 3/3 | I, P, R |

The [per-launch phase tables](phases.md) retain every attempt. These short probes check that the observer can detect late writes, distinguish lanes, reject dropped samples and verify the requested processor placement. They have no INC arm. **Exclude them from all performance comparisons.**

## Scope and identity

The [operator](../../../../tests/bench/standalone/README.md) used 48 kHz stereo, 512-frame blocks and 128-frame mixer quanta. Desktop used the local packaged app and paced silent driver. Web used muted full Chromium. Fixed-score checks requested one steady second. Marker checks varied the attack position of every source. Each used a fresh process. R added two local relay turns on the I placement. P inverted the four-worker selection at both module counts. Those workers run only the reviewed JavaScript Saturate processor.

The controls used [47a0d07a](https://github.com/sandwichfarm/wubl/commit/47a0d07af09be4a8eae13d9b162fd82712f02100). The embedded `build-link.json` compares the staged trees with [81748594](https://github.com/sandwichfarm/wubl/commit/81748594207bc90dd94021ddac05911f2245bc6f). All 328 Studio files and 625 desktop files matched byte for byte. It records source, stage and receipt changes separately. The instrumented harness digest was `0f600621e5512c82760a80ff03ceb26a13b3eaaeab172ecf935168644748b24c`.

All 26 full playback windows passed process and clock qualification. None of the 250 ms drain-only windows satisfied the 1% clock bound. The recorded resource values and rejection reasons remain in the archive. Lane delivery and clock eligibility are independent checks.

## Replay

From the repository root with dependencies installed, extract to a fresh directory. The combined gzip stream has SHA-256 `091c41ae8d204c8841989f1d253f46a8add0e10ce9c7131a68946468cafb3773`. Both a per-part manifest and an inner 162-entry manifest protect the archive.

```sh
export WUBL_ROOT="$PWD"
d=$(mktemp -d)
cd docs/performance/flow/qualification
shasum -a 256 -c SHA256SUMS
cat preflight-*.part | tar -xzf - -C "$d"
cd "$d"
shasum -a 256 -c SHA256SUMS
node replay.mjs
cmp corrected-v1-phases.json recorded/corrected-v1-phases.json
cmp corrected-v1-phases.md recorded/corrected-v1-phases.md
```

The archive holds the original graph and process observations, individual recorder exits, native samples, clock marks, placement and signal receipts, plus the 26-position register. It omits private launcher paths and console logs. Replay reads only the archive and operator modules. It launches no browser or audio device.
