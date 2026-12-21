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
