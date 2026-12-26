# Faster effect, failed playback requirement

**Keep the existing Saturate.** Sharing work between identical channels reduced CPU per delivered second by 14.20%, 15.46% and 14.34% in the three usable desktop pairs. The fourth candidate session lost complete track coverage for 1,664 frames. The original effect played all four sessions cleanly. The [registered decision](registration.json) requires four usable pairs and intact deadline margin. There is no qualified overall CPU estimate.

This experiment varied a JavaScript effect inside [W8](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4). The [separate export change](../round1/) was absent on both sides. The results cannot measure a protocol difference or establish an advantage over INC.

## Four desktop pairs

Each run used a fresh packaged application with 32 Acid instruments feeding 32 Saturate inserts, four reviewed JavaScript workers at indices 0, 8, 16 and 24, 48 kHz stereo, 512-frame blocks, a simulated native output with 128-frame callbacks, locked 40 ms lead and 15 seconds of steady playback. Electron 45.7.0 used Chromium 156.0.8078.129. No compiled guest substitution or physical output. In this table B means W8 before the edit and A means after the edit.

| Pair and order | CPU ms per audio second, B → A | p50 / p95 / p99 dispatch ms, B → A | Maximum ms, B → A | Complete steady frames, B → A |
| --- | ---: | --- | ---: | ---: |
| 1 AB | 1,463.39 → 1,255.57 | 8.8 / 9.4 / 15.8 → 6.6 / 7.1 / 9.0 | 21.6 → 10.4 | 720,000 → 720,000 |
| 2 BA | 1,428.73 → 1,207.78 | 8.6 / 9.3 / 14.2 → 6.4 / 7.0 / 7.9 | 21.2 → 11.7 | 720,000 → 720,000 |
| 3 BA | 1,409.97 → 1,207.79 | 8.5 / 9.5 / 16.1 → 6.4 / 7.0 / 10.0 | 20.8 → 22.5 | 720,000 → 720,000 |
| 4 AB | 1,397.49 → unavailable | 8.5 / 9.0 / 14.8 → 6.4 / 7.1 / 10.3 | 23.4 → 34.2 | 720,000 → 718,336 |

All eight startup PCM digests over 96,000 master frames matched. [Reconciled whole-application CPU](summary.json) qualified on seven observations. The fourth candidate had an incomplete process sample and a regressing tree counter as well as a playback failure. No strict process membership, editor main CPU or continuous memory comparison qualified. [Independent outcome review](decision.md).

The first percentile of headroom improved in each pair. The fourth candidate still missed a real deadline. [The interval reconstruction](failure.md) locates the loss in 13 consecutive quanta across 34.67 ms. The mixer counted 227 missing lane-quanta, with audio present throughout. The previous row had already finished well before the next dispatch. One 52.7 ms gap between dispatches was followed by a five-block clock jump. The evidence cannot assign cause to the guest, operating system, recorder or bridge. See [desktop clock delivery](https://github.com/sandwichfarm/wubl/issues/235) and [sustained playback](https://github.com/sandwichfarm/wubl/issues/217). This failed product run received no retry.

## Hypothesis and identities

A prior [capacity sweep](../capacity/) delivered zero complete steady frames in all eight 96-device iframe sessions. Sampled renderer thread marks approached a full core. At 64 the four desktop controls qualified for whole-application CPU. The [plan](plan.json) described the approximate range across both hosts. Desktop alone used 79.71–83.62% in the diagnostic renderer marks. Those marks are distinct from the registered main-thread measure.

Both channels of this instrument normally carry identical values. The [reviewed change](dsp-review.md) shares only the wet oversampler until the first unequal sample, distinguishing opposite signed zeroes. It uses 528 bytes of preallocated input and curve history and writes 24 history bytes per linked stereo frame. Before the unequal sample the second filter recovers the logical history with up to 22 calls using saved curve results. After that, channels remain independent until panic. Only documentation changed in the shared SDK. An earlier unmeasured version changed the minified names in eight unrelated documents, so it was discarded.

| Build | Source | Measured Studio SHA-256 |
| --- | --- | --- |
| Before | `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4` | `3871bac0c6d63a38e4dbb168fa0862b903ac607c6c25cd096d09aec7330c901b` |
| After, experimental only | `2f7e697d516ec7755f9422cb3e79e804c535d8aa` | `4c07664f863228ddec3d92ffec2581938817fc7a6adff2cbcc30ce6e56b5f3ed` |

The archive includes the exact three-file candidate patch, SHA-256 `47a13379f1da0f0ddccaa05d8882eaff0a2b4941ad3fee7bbedc8bbdd70c2dd8`. Applied to W8 it reconstructs source tree `e554a374e755b09bdc7e5bdec269346afc767443`. The unretained experimental commit is local. [All 53 identities](profile.json) were rebuilt. Only the [Saturate HTML and worker](inventory.json) changed. Their grant is absent from the draft. [Three browser checks](real-processor.jsonl) cover placement and refusals. [Browser graphs](graphs.jsonl) and the [packaged desktop](desktop.json) verify all projection orders. [972 exact comparisons](parity.json) checked 1,224,720 binary32 words across six rates, automation, panic and divergence. The [focused tests](qualification.json) covered [133 of 133 guest lines](coverage.json), with 58 of 61 branches.

## One instrument failure before any audio

The original 45-minute window ran from 23:13:16.688 to 23:58:16.688 UTC on 26 December 2026. All eight [first launcher attempts](launches.json) ended during Node import in less than 101 ms each. The replay tree lacked a generated engine dependency. The instrument had verified product files without checking its own import graph. No Electron session started. The failed journal and every diagnostic remain in the archive. [Two](instrument-review.md) [reviews](restart-review.md) verified the cause.

The operator restored only the [matching generated bindings](engine.sha256) and checked [all 19 static imports](link-proof.json). A [single-use recovery receipt](instrument-claim.json) maps each failed attempt to its only allowed replacement. The replacement journal uses original job IDs. Its internal ordinary-retry flag is false because the instrument mapping is external. Both journals share the same [sealed builds, settings, order and absolute clock](prepared.json). The additional recovery cutoff was 23:39:15.243, 15 minutes after the first failed launcher. No time was added. Actual sessions ran 23:27:41.362–23:30:34.291, finishing 17.29 minutes after registration.

[Before](measurement-before.json) and [after](measurement-after.json) conditions and [candidate before](measurement-candidate-before.json) and [after](measurement-candidate-after.json) show AC power, no competing registered application or handler, and no thermal warning. The [first attempt](before.json) and [its end](after.json) remain distinct. The summaries include machine observations for every attempt. These software tests cannot establish physical input latency.

## Reproduce both summaries

Use Node 26.14.0, installed dependencies at [the W8 registration](https://github.com/sandwichfarm/wubl/commit/9b76e8b09a520f6a45c6d42d873d2bd622b73b82) as **W8**, and **STUDY** pointing to the [verified main unpack](../replay/). Begin in this directory.

```sh
set -eu
d="$PWD"
shasum -a 256 -c SHA256SUMS
out=$(mktemp -d)
mkdir "$out/round1"
cat evidence-*.part | tar -xz -C "$out"
cat ../round1/evidence-*.part | tar -xz -C "$out/round1"
cd "$out"
shasum -a 256 -c SHA256SUMS
for name in launcher-errors/*.log
do
  mkdir "launches/$(basename "$name" .log)"
done
for name in launches trials
do
  node scratch/capacity-round/driver.mjs replay --wubl "$W8" --study "$STUDY" \
    --round-one "$out/round1/trials" --out "$out/$name" \
    --seal 9b6843c365e85dcd56cc3f6d04694a9dfe72376f6b22485d45dc17b28fa17101 > "$name.json"
done
cmp launches.json "$d/launches.json"
cmp trials.json "$d/summary.json"
```

The two parts join to SHA-256 `2c45b2c3a3bd7c68d0b2f20c7c2879df551d324baf912f5899de4a1a3f0ba8c4`. [The verifier](verification.json) found only child PID redactions in the two published journals. All 44 other payload files match the originals. The plan and registration shown here substitute the local output directory. Launcher error logs separately replace the local replay root. A first readback lost empty attempt directories, changing eight error hashes. The explicit directory reconstruction in the commands above restores the exact failed summary. The [independent replay review](replay-review.md) covers this and the byte-identical actual results. Both output comparisons and five isolated operator controls passed.
