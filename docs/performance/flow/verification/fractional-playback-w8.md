# W8 scheduler replay

W8 `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4` passed all 212 directed timing cases. It preserved the earlier 183 W7 diagnostic rows byte for byte after removing the generated engine hash headers. All 29 additional cases check three wraps of a half-open loop. They had 29 failures in W6, 23 in W7 and 5 in an intermediate build. W8 had none.

At 44.1 kHz, W8 excludes notes, tempo changes and Torus commands at the loop end. The third wrap lands at frame 45504 and its next valid note begins at 45527. At 48 kHz, the clipped end of the held note coincides with the wrap at 49542, one frame later than the interim build. These direct Scheduler checks establish frame ownership. Application performance and live playback require separate evidence.

The archive `fractional-playback-w8.tar.gz` has SHA-256 `1ec157baa904fb158992238b725b20920cb7616be2ee02d3a84bfa9d58954574`. Verify that digest, extract the archive and run the offline replay under Node v26.14.0.

```sh
tar -xzf fractional-playback-w8.tar.gz
cd fractional-playback-w8
node replay.mjs
```

For live replay, set the three variables below to installed checkout roots with their pinned release engines. The first path alone reruns W8. The verified replay matched all 57 streams on the three releases and checked all 109 internal file hashes.

```sh
node replay.mjs "$WUBL_W8" "$WUBL_W7" "$WUBL_W6"
```

The archive includes each captured stream, all comparison scripts, manifests, per-case differences in `loop-evaluation.jsonl`, and the counts in `summary.csv`. The unpinned intermediate build is retained as archived evidence only.
