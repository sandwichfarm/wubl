# Final preflight for the measured build

All **26 of 26** muted functional launches of [acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) passed. This includes the desktop placement control that lost samples during [earlier qualification](../qualification/). The earlier failure remains on record. These brief checks do not enter the [application study](../).

Web and local Mac ran 64 processors on five routes with a fixed score and again with distinct attacks for each source. At 32 processors each ran the three JavaScript controls. A fixed-score launch requests one steady second. The controls cover the reviewed JavaScript worker placement, the opposite placement, an extra local relay, compiled processors and mixed graphs. All full playback windows qualified for resource accounting. The 250 ms isolated drain windows all exceeded the clock uncertainty limit.

The joined gzip archive has SHA-256 `503b028dff5d9e58228052bf7b5e40b0b638f791a369fd3cbf6f59f4b723e04d`. To inspect and replay its 163 files, start at the measured Wubl revision with dependencies available.

```sh
set -eu
root="$PWD"
d=$(mktemp -d)
cd docs/performance/flow/qualification-w8
shasum -a 256 -c SHA256SUMS
cat preflight-*.part | tar -xz -C "$d"
cd "$d"
shasum -a 256 -c SHA256SUMS
WUBL_ROOT="$root" node replay.mjs corrected-w8
cmp corrected-w8-phases.json recorded/corrected-w8-phases.json
```

The embedded `build-link.json` identifies the stage. The recorded Markdown and JSON contain the per-launch playback, drain, signed margin and process results.
