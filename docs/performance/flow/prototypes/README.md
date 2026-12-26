# Endpoint experiment data

These experiments preceded the [corrective application study](../README.md). They isolate delivery, processing and validation. They do not measure mixer deadlines or interactive Studio performance. The [audit](../audit.md) explains the comparisons. The [compact extract](../prototype-evidence.json) covers the selected ordinary-clock cells.

## Data

The two parts form a gzip-compressed tar archive. Its SHA-256 is `639b45c8e3cbc50058d300759cd5b3075a7389da4953b58dacde9911ef5fe50c`. The uncompressed archive has 258 source and evidence files plus the checksum list. It retains the original timestamps inside the measurements.

| Directory inside the archive | Records |
| --- | --- |
| `raw` | Direct MessagePort, routed INC, packed FLOW, transfer and metadata controls. The ordinary and isolated-clock observations retain their own orders, conditions and seals. |
| `results` | 1,540 timed rows across 15 series and 156 short functional rows across eight series. Each series has a manifest, receipt and JSONL rows in recorded order. |
| `excluded` | Failed launches, diagnostic excerpts and checksums of the excluded captures. |
| `layers` | 44 synchronous probes across 12 passes. The 528 batches have no message dispatch and cannot be summed to predict a round trip. |
| `selected-cost/evidence` | 24 separate resource observations. Eight observed Chromium processes omit two detached helpers. The CPU delta in this series cannot establish a total-application saving. |
| `notes/trials.txt` | One line per series with driver directory, result directory, arm order, repeat count, workloads and clock overrides. |

Arm letters are local to each experiment. In `results/selected`, lowercase `a` is the original INC implementation. Uppercase `A` adds equivalent caller checks. `D` is the retained packed path. `T` uses transfer and frame-main JavaScript. `Z` moves four effects into workers inside their frames. Lowercase `z` adds one local delivery each way at that placement. The matched application matrix uses different identifiers.

## Offline replay

Start in this directory in a checkout of the pull request. Use a fresh directory, a POSIX shell, tar, Node 26 and Python 3 with assertions enabled. These commands do not launch browsers or play audio.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
unpack=$(mktemp -d)
cat proof-01.part proof-02.part | tar -xzf - -C "$unpack"
cd "$unpack"
shasum -a 256 -c SHA256SUMS
python3 raw/verify.py
python3 summarize.py $(awk '{print $2}' notes/trials.txt) > endpoints.md
python3 presentation/contrasts.py
node layers/summarize.mjs layers/chromium.json > layers-replay.md
cmp layers/results.md layers-replay.md
```

The endpoint replay verifies driver and ledger hashes, scheduled fields, sample counts, observed digests, detachment and ownership. It regenerates `results/verified.json` and `results/selected/contrasts.json`. Real DSP comparisons ran sample by sample in the browser. The saved digests cannot reconstruct the samples. No audio files are included.

For an additional source check set `WUBL_ROOT` to an installed [622bcff3 checkout](https://github.com/sandwichfarm/wubl/commit/622bcff337c4a3961cfdd46c9473301751502d6d) with its pinned [FLOW 7187499](https://github.com/sandwichfarm/flow/commit/71874992069f69f76759d7f5665f0b3f2ef11838) and run `node layers/verify.mjs layers/chromium.json layers/results.md` from the extracted directory. This checks 22 input hashes and builds the synchronous fixture in memory. The archived prototype programs preserve their original paths relative to their working trees. They are experimental sources and some historical notes refer to separate local investigations.
