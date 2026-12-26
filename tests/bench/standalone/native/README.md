# Observing desktop playback

These scripts build a test-only copy of each revision's own audio helper. Nothing imports the observer into the shipping desktop. The staged helper refuses hardware output and requires `--test-clock`. Use the original release binaries to assess the observer's effect independently.

## Preparation

Run from the corrected Wubl checkout. Supply absolute paths to the four frozen source trees and an empty staging directory outside them. The Cargo registry must already contain the dependencies in each revision's lockfile. Use the same toolchain, flags and machine for every helper. The sibling `target` directory is a shared build cache, so run these commands serially.

```sh
set -eu
adapter=tests/bench/standalone/native
for arm in A B C D I
do
  case "$arm" in
    A) tree="$CONTROL_A" ;;
    B) tree="$CONTROL_B" ;;
    C) tree="$CONTROL_C" ;;
    D) tree="$CONTROL_D" ;;
    I) tree="$PWD" ;;
  esac
  node "$adapter/build.mjs" "$tree" "$STAGE/$arm"
  node "$adapter/verify.mjs" "$STAGE/$arm"
done
```

Each arm gets a copy of the exact native inputs, the instrumented source, a release binary, `manifest.json` and `verified.json`. The latter requires a simulated bridge run, real acceptance and output checks, deliberate telemetry loss, a partial first block, a flush, a queue overflow, malformed captures and a round trip through the benchmark column store.

When two arms have byte-identical native inputs, lockfile, patched code, compiler, declared flags and observer, the second build can use `--reuse=C` with C as a previously verified sibling. It still needs its own verification. To bind a previously qualified helper to a later committed corrected tree, run `node "$adapter/build.mjs" "$PWD" "$STAGE/I" --rebind`. The command retains the original build revision and checks input digests, the helper, its verification receipt and Git tracking before updating the revision. A differing build needs a fresh stage.

Install the matching `wubl-audio` only in a separate test application. Preserve the hash at build, record any signing step, and hash the final measured bundle again. Require the capture signature to equal the staged helper signature.

## Capture and replay

Set `WUBL_TEST_CLOCK=1`, `WUBL_TEST_HIDDEN=1`, `WUBL_BENCH_HARDWARE=0` and `FLOW_NATIVE_OBSERVER` to a new absolute file prefix in a private directory for each application launch. The helper adds `.<pid>.bin`. Start capture before Play. Use the renderer's `performance.timeOrigin` for alignment and independently calibrate its clock. Run the decoder after process exit and outside the accounting window.

```js
import {readNative, removeNative} from './native/read.mjs';
const receipt = readNative(prefix, sink, {timeOrigin});
// Check the signature and the full measured span, then persist the reductions.
removeNative(receipt);
```

`sink.admit` receives the actual ingress outcome and signed headroom is `startFrame - consumerCursor`. `sink.gains` receives the initial gains and each change. `sink.quantum` receives each 128-frame interval at 48 kHz, including absent inputs during startup grace. The three-word masks distinguish presence, expectation, direct routing and post-fader signal across 73 lanes. Sparse frame masks preserve partial activity and clipping. The interleaved stereo master view is borrowed until the callback returns. Peak and clip counts use the pre-clipped output. Master samples reflect the actual clipped signal.

Callback start times are mapped to the page clock with bracketed wall-clock samples. Admission timestamps include the elapsed offset within the callback. Report the observed skew and page calibration. `callbackNs` measures through the native callback accounting point and `observedNs` extends through encoding, excluding queue publication and I/O. Both include observer work. This simulated driver cannot establish physical speaker latency.

The callback uses 128 reusable 9 KiB packets. The existing telemetry thread writes at most 512 MiB plus an overflow marker. Reject a missing, restarted, truncated, overflowing or internally discontinuous capture. Shutdown can interrupt a pending final packet, so also reject any requested interval that was not fully observed through drain. Preserve failure evidence, reduce valid observations durably, then delete the temporary files.
