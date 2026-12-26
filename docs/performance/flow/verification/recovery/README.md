# Recovery after a forced sink failure

**The held note recovered within the 250 ms limit in all four captures.** The Web runs had a 53.33 ms quiet interval. The Mac runs had no quiet interval detected by the 256-frame bins. All three interrupted actions recovered on both hosts. Each row describes one run per fixture. There are too few observations to estimate a failure rate.

| Host | Forced interruption | Longest quiet interval | Increase in XRUN counter | Lost blocks | Reconciled key events |
| --- | --- | ---:| ---:| ---:| ---:|
| Muted Chromium | Held key | 53.33 ms | 20 | 5 | — |
| Muted Chromium | Key down | — | 20 | 5 | 2 |
| Muted Chromium | Key up | — | 20 | 5 | 1 |
| Mac, paced simulation | Held key | 0 ms | 0 | 0 | — |
| Mac, paced simulation | Key down | — | 19 | 1 | 2 |
| Mac, paced simulation | Key up | — | 19 | 1 | 1 |

The two fixture variants agree on all entries in the table. [Each result](results.jsonl) is separate. The [original driver](../../../../../tests/bench/sweep/sink.mjs) can resolve legacy processors in an ordinary distribution. The [additional probe](../../../../../tests/evidence/flow/recovery.mjs) binds the current FLOW iframe pins, inspects the mounted hashes before and after the interruption and rejects any placement change. The optional sink worker is separate from the four JavaScript DSP workers in the capacity experiment.

No run reported lost blocks or XRUNs in startup, steady play or the bypass transition before the fault. The XRUN column counts [accumulated starvation increments](../../../../../apps/studio/src/audio/studio.ts#L640-L650). Several increments can describe one audible interruption. Only the held-key test measures [quiet intervals](../../../../../tests/bench/sweep/sink-continuity.mjs) against the 250 ms limit. The bin width at 48 kHz is 5.33 ms. The two key-transition faults deliberately interrupt a pending event. [The recovery checks](../../../../../tests/bench/sweep/sink-recovery.mjs) require the attack or release to take effect. All twelve results verified the retrigger, and the 24 subsequent WAVs had the same digest.

## Verify the table

Unpack the [W8 verification archive](../w8/) and set `CHECKS` to the directory containing `commands.jsonl`. From this directory use Node 26.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
d=$(mktemp -d)
gzip -dc replay.mjs.gz > "$d/replay.mjs"
node "$d/replay.mjs" "$CHECKS/faults/w8_faults" > "$d/verified.jsonl"
cmp "$d/verified.jsonl" results.jsonl
```
