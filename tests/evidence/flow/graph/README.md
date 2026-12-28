# Acid and Saturate replay

From a Wubl checkout with a built Studio and the Playwright browsers installed, run

```sh
WUBL_ROOT="$PWD" node tests/evidence/flow/graph/run.mjs > replay.jsonl
```

`WUBL_DIST` selects a different distribution. `WUBL_ENGINES` selects a comma-separated subset of Chromium, Firefox and WebKit using lowercase names. The static Studio fixture blocks off-origin requests. The ten-second wait detects a missing reply. This check collects no timings.

For each browser and negotiated guest rate (44,100 or 48,000 Hz), the iframe → iframe run supplies the ungrouped reference. The other three pairs use the same seven 512-frame blocks. The score starts with the first Workbench block from the Acid fixture and adds edits at frames 511, 512, 513 and 3,072. Each stage must return its requested interval, finite interleaved stereo and the expected state before rendering and after blocks 1, 2 and 7.

- The live pass hands Acid's result directly to Saturate. A private test copy preserves the pre-effect bits. The seek pass reconfigures the same handles, restores the initial patches and starts at frame 2³² + 1,536.
- Separate passes reverse tied note-ons and tied drive changes. Their first differing PCM frame must fall in the second block. A drive edit must leave Acid identical. The test records the event order submitted to the host and checks observable effects through parameter snapshots and PCM. Private guest instructions remain unobserved. The protocol's real-port test in `packages/protocol/test/audio-flow-channel.test.ts` separately inspects delivered event order.
- Fresh mounts restore the reference patches at the seek origin. Acid lacks offline spans and receives seven requests. The test combines four event-free Acid blocks for one eligible Saturate request. It checks the following block too. This exercises package adapters with an explicitly constructed span. Studio's offline scheduling policy, mixer, hardware sample rate and historical guests are outside this check.

Each JSON line records one browser. Stage arrays are ordered Acid, Saturate. The runner compares raw Float32 bytes, including signed zero, before recording SHA-256 digests. The five digest pairs cover live, seek, notes, drive and fresh replay. A first changed frame of `-1` denotes identical PCM. Require a zero process exit, including the comparison across selected engines.
