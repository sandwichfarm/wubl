# Live input under pressure

A live sidechain needs samples that have actually arrived. Asking the mixer to render farther ahead can consume several queued input blocks before the next capture arrives. A silent input can still yield a perfectly punctual output block. This is why the LOAD panel reports input gaps separately from XRUNs.

The [workload](../../../tests/bench/sweep/README.md) runs two vocoders, a send, a return and a master chain. It switches editors every 250 ms. A synthetic signal goes through the browser capture worklet or the packaged Rust test driver. The live input probe compares both channels of every complete captured chunk that enters and leaves the queue in its observation window. It also checks the count and order of reads against incoming frames and the change in queue depth. Offline rendering runs twice after disconnecting live input.

## Cost of growing the horizon

The [stress test](runs/input-steps.jsonl.gz) proposed three increases of 10 ms after 2, 4.5 and 7 seconds. It overrode the advice from the policy. All decisions about whether to apply it and all audio processing ran in the application. This is a separate failure test and does not contribute to any capacity claim.

At 32 modules, three matched trials on each host used 11 seconds of playback and the same 16-block maximum queue. The [control](https://github.com/sandwichfarm/wubl/commit/bf06092e906d5cbfbf60b39a5a00d4518f13df9c) starts reading with four 512-frame blocks buffered. In the alternate build, `LIVE_TARGET` in [Studio](../../../apps/studio/src/audio/studio.ts) was three blocks and `LIVE_MAX` stayed at 16.

| Queue target | Trials with an underflow | Reads without audio | Trials passing all checks |
| --- | ---: | ---: | ---: |
| 4 blocks | 2/9 | 7 | 4/9 |
| 3 blocks | 9/9 | 27 | 0/9 |

The four-block build had three additional failures because the queue was empty when sampled, although every observed read had succeeded. The checks keep those failures separate from counted underflows. After an underflow the queue must fill again, so one underflow can cause several empty reads.

Across the 18 trials there were **zero steady mixer XRUNs**. All 605,024 measured module requests received replies, with no late PCM. All 36 offline WAVs matched. None of those checks alone would have caught the missing capture audio.

```sh
WORKLOAD_MODULES=32 WORKLOAD_START=settled MODE=adaptive DURATION_SEC=11 \
  CAPTURE_FLOW=1 CAPTURE_STEPS=1 OUT=/tmp/input-steps.jsonl \
  node tests/bench/sweep/workload.mjs
```

Use a separate output file for each build. Set `DIST` to its Studio build. Add `CHANNEL=chromium` for full Chromium or `TARGET=desktop WUBL_BENCH_DIR=...` for a matching packaged app. See [running the sweep](../../../tests/bench/sweep/README.md) for the simulated driver and build instructions.

## Protecting a connected input

The [second series](runs/input-guard.jsonl.gz) paired the same four-block control with the live-input change alone. The fixture proposed the same three increases as above. Studio now defers voluntary increases while a connected device needs a live sidechain. The user can still select a buffer manually, the mixer can still react to starvation and the governor can reduce the lead when there is headroom.

| Host | Passed checks out of 3 | Input underflows | Empty reads | Final horizon in ms |
| --- | ---: | ---: | ---: | --- |
| Headless shell | 2 → 3 | 0 → 0 | 0 → 0 | 70 → 30, 30, 30 |
| Chromium | 2 → 3 | 0 → 0 | 0 → 0 | 70 → 30, 40, 40 |
| Packaged desktop | 2 → 3 | 1 → 0 | 3 → 0 | 70 → 40, 40, 40 |

The browser controls each had one zero-depth snapshot without a failed read. The desktop control had an underflow. The protected build passed all nine trials. Both arms together received all 604,096 requested replies with zero skipped plans, late PCM or steady XRUNs. All 36 offline WAVs matched.

The protected Studio distribution has the hash `a492716716204f94ec2364e483f26df8d66ffd53f0531353205149c9e6d2489a`. This isolates the five runtime files from [the input fix](https://github.com/sandwichfarm/wubl/commit/f73b481aaddb0cd7d3724b049f889db21a9af71c) on the control build. The committed version also recognizes a failed mount without an active session. All test devices were mounted successfully. [Live route tests](../../../apps/studio/test/live-route-edit.test.ts) exercise disarming, bypassing, freezing, failed mounts and retries.
