# 64-module desktop pressure controls

These macOS packaged desktop observations investigate [Wubl issue 227](https://github.com/sandwichfarm/wubl/issues/227). The Linux packaged headroom failure in [issue 226](https://github.com/sandwichfarm/wubl/issues/226) remains a separate observation. No control occupies a registered application trial or optimization round. No run qualifies sustained playback, deadlines or capacity.

## W8 candidate under renderer pressure

**W8 retained 64 streaming devices at the final sample of each 12-second observation.** The observer recorded no device stops, rejected sends, repeated or decreasing starts, or block callbacks with an unchanged reply count. At 6× the starvation counter rose by 169,709 and the scheduler skipped eight blocks. The last complete interval began 14,848 frames behind the audible cursor.

| Run | CDP | Starvation Δ | Skipped blocks | Outstanding | Jobs | Last complete start | Audible cursor | Start − cursor (frames) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [10](raw/placement-2026-12-26T14-12-33.496Z.json) | 1× | 0 | 0 | 0 | 0 | 717824 | 716288 | 1536 |
| [11](raw/placement-2026-12-26T14-12-49.003Z.json) | 4× | 7 | 0 | 4 | 4 | 718336 | 716800 | 1536 |
| [12](raw/placement-2026-12-26T14-13-04.521Z.json) | 6× | 169709 | 8 | 624 | 640 | 702464 | 717312 | -14848 |

These are secondary functional controls after admission, one attempt per setting. They supply no matched application performance comparison. The four workload and session fixtures have identical hashes across all 12 reports. The placement observer differs from the original events observer. The 1× run leaves renderer speed unchanged. The 4× and 6× settings emulate renderer CPU pressure.

### What the counters establish

- A full window records elapsed observation time. The 15-second wait limit governs the probe. It does not measure individual audio deadlines. The manifest flags observation errors and device failures. Its flags do not grade starvation or skipped blocks.
- The complete flag stays true after one interval with an absolute master input above 4, accepted replies from all expected devices and nonzero master output. Live and track input flags record whether each sidechain ever carried signal. These observations can occur in different intervals.
- Last complete start is the latest interval start with accepted replies from all expected devices and nonzero master output. The cursor difference is a final snapshot. Earlier gaps, deadline compliance and audible latency cannot be inferred from it. The status check uses a frontier of zero, so an empty missing list requires only one accepted nonnegative start per device.
- Starvation Δ sums positive per-ring counter changes since the probe began. Several rings can starve in one audio quantum. The sum does not count distinct audible interruptions. The final outstanding requests and jobs can overlap.

### Optional processor placement

Before starting playback, W8 read `handle.processingWorkerHash` once for each mounted device. The host supplies a digest when a separately reviewed processor worker is active. Each run captured 64 slots, one Saturate effect and zero processor-worker digests. One effect falls below the threshold of 32 eligible inserts for this placement. The snapshot does not measure later remounts, Wasm execution, sink workers or relay workers.

| Run | Initial slots | Saturate effects | Processor-worker digests |
| --- | --- | --- | --- |
| [10](raw/placement-2026-12-26T14-12-33.496Z.json) | 64 | 1 | 0 |
| [11](raw/placement-2026-12-26T14-12-49.003Z.json) | 64 | 1 | 0 |
| [12](raw/placement-2026-12-26T14-13-04.521Z.json) | 64 | 1 | 0 |

The W4 and W5 events probe read `handle.processor`, which the registered device handle did not expose. Its false values leave worker placement unknown. W8 changed that startup read and the output filename. The per-block observers, workload, throttle sequence and retention criterion stayed the same. The observer clock includes the startup snapshot.

## Earlier controls

W4 produced two different 6× observations. The retention run stopped the vocoder and ended with 63 streaming devices. Its probe did not capture the rejected interval. The events run ended with 64 streaming devices and set playback true. It captured nine rejected drum sends. Each included a note-off at frame 149166, 338 frames before the requested block began at 149504. The event time violated the half-open interval. A separate vocoder record shows a later start submitted ahead of an earlier one. The two arrays share no sequence number.

W5 planned one events run at 1×, 4× and 6×, in that order. All three attempts are included in order. All three reached 12 seconds with 64 streaming devices. The observer saw no rejected sends, non-increasing starts, unchanged reply counts or device stops. In run order, the xrun counter increased by 0, 13708, 167788. Skipped blocks were 0, 0, 112.

Among the W4 attempts, only the 6× events probe captured individual render submissions. The diagnostic and retention probes used different instrumentation or stop rules. The preflight hook saw no offers in any run. It is conditional on reports or presentation receipts, so zero refusals cannot establish acceptance of every block.

- Run [4](raw/retention-2026-12-26T11-31-55.220Z.json) recorded a first stop for op1-vocoder 4-0 at 4203.700 ms. The reason was “render refused: Invalid wubl audio timed event”.
- Run [6](raw/events-2026-12-26T11-33-12.343Z.json) first rejected drums 0-0 for `[149504, 150016)`. Submitted events were off at 149166 (offset -338). The observer saw audible frame 147968.
- Run [6](raw/events-2026-12-26T11-33-12.343Z.json) first recorded non-increasing starts on op1-vocoder 4-0. The sequence was 149504 → 146432 at audible frame 147968.

## Chronology

Each run number links to its report. UTC stamps bracket the full script. Observer time runs from installation of the probe to the final sample. An em dash means the probe supplied no observation for that field.

| Run | Build | Probe | CDP | Start UTC | End UTC | Observer ms | Samples | Observed | Playback |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [1](raw/diagnostic-2026-12-26T11-31-00.096Z.json) | W4 | diagnostic | 1× | 2026-12-26T11:31:00.096Z | 2026-12-26T11:31:03.710Z | 49.600 | 1 | false | true |
| [2](raw/diagnostic-2026-12-26T11-31-15.838Z.json) | W4 | diagnostic | 4× | 2026-12-26T11:31:15.838Z | 2026-12-26T11:31:19.322Z | 77.300 | 1 | false | true |
| [3](raw/retention-2026-12-26T11-31-35.424Z.json) | W4 | retention | 4× | 2026-12-26T11:31:35.424Z | 2026-12-26T11:31:50.856Z | 12008.700 | 49 | false | true |
| [4](raw/retention-2026-12-26T11-31-55.220Z.json) | W4 | retention | 6× | 2026-12-26T11:31:55.220Z | 2026-12-26T11:32:03.035Z | 4284.800 | 17 | true | false |
| [5](raw/retention-2026-12-26T11-32-17.748Z.json) | W4 | retention | 1× | 2026-12-26T11:32:17.748Z | 2026-12-26T11:32:33.146Z | 12005.000 | 49 | false | true |
| [6](raw/events-2026-12-26T11-33-12.343Z.json) | W4 | events | 6× | 2026-12-26T11:33:12.343Z | 2026-12-26T11:33:28.203Z | 12236.700 | 49 | false | true |
| [7](raw/events-2026-12-26T12-26-34.344Z.json) | W5 | events | 1× | 2026-12-26T12:26:34.344Z | 2026-12-26T12:26:50.743Z | 12006.600 | 49 | false | true |
| [8](raw/events-2026-12-26T12-26-50.925Z.json) | W5 | events | 4× | 2026-12-26T12:26:50.925Z | 2026-12-26T12:27:17.662Z | 12017.400 | 49 | false | true |
| [9](raw/events-2026-12-26T12-27-17.838Z.json) | W5 | events | 6× | 2026-12-26T12:27:17.838Z | 2026-12-26T12:27:33.620Z | 12217.200 | 49 | false | true |
| [10](raw/placement-2026-12-26T14-12-33.496Z.json) | W8 | placement | 1× | 2026-12-26T14:12:33.496Z | 2026-12-26T14:12:48.848Z | 12009.200 | 49 | false | true |
| [11](raw/placement-2026-12-26T14-12-49.003Z.json) | W8 | placement | 4× | 2026-12-26T14:12:49.003Z | 2026-12-26T14:13:04.362Z | 12009.800 | 49 | false | true |
| [12](raw/placement-2026-12-26T14-13-04.521Z.json) | W8 | placement | 6× | 2026-12-26T14:13:04.521Z | 2026-12-26T14:13:20.101Z | 12145.200 | 49 | false | true |

Each script requests 64 modules and checks that all 64 stream before the probe begins. The scripts use a hidden packaged app, test clock, synthetic track and live inputs and automatic horizon. Only after startup does the probe request renderer CPU throttling through CDP. At 1× it makes no throttle call. This emulation cannot calibrate machine speed or reproduce Linux.

The diagnostic exits at the first stop or when complete, live and track flags are all true. Retention, events and placement wait for a stop or a periodic check at 12 seconds. All use a 15-second wait limit. The bounded trace starts immediately and then samples approximately every 250 ms, up to 60 entries. A request to stop and the final sample can have different counters.

## Signals

| Run | Invalid sends | Stale Offs | Earlier starts | Equal starts | Missed | Stop hook | Status stops | Session errors | Wait timeout | 12 s window |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [1](raw/diagnostic-2026-12-26T11-31-00.096Z.json) | — | — | — | — | — | 0 | 0 | 0 | false | — |
| [2](raw/diagnostic-2026-12-26T11-31-15.838Z.json) | — | — | — | — | — | 0 | 0 | 0 | false | — |
| [3](raw/retention-2026-12-26T11-31-35.424Z.json) | — | — | — | — | — | 0 | 0 | 0 | false | true |
| [4](raw/retention-2026-12-26T11-31-55.220Z.json) | — | — | — | — | — | 1 | 1 | 0 | false | false |
| [5](raw/retention-2026-12-26T11-32-17.748Z.json) | — | — | — | — | — | 0 | 0 | 0 | false | true |
| [6](raw/events-2026-12-26T11-33-12.343Z.json) | 9 | 9 | 1 | 0 | 0 | 0 | 0 | 0 | false | true |
| [7](raw/events-2026-12-26T12-26-34.344Z.json) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false | true |
| [8](raw/events-2026-12-26T12-26-50.925Z.json) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false | true |
| [9](raw/events-2026-12-26T12-27-17.838Z.json) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false | true |
| [10](raw/placement-2026-12-26T14-12-33.496Z.json) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false | true |
| [11](raw/placement-2026-12-26T14-12-49.003Z.json) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false | true |
| [12](raw/placement-2026-12-26T14-13-04.521Z.json) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | false | true |

- Observed is the probe’s first stop hook. Status stops come from the separate headroom observer. Playback means the first hook saw no stop and complete, live and track were true at the end. The playback flag ignores event rejection, ordering, timeout, session errors and xruns.
- Invalid sends count caught render exceptions. Stale Offs count individual note-offs before the submitted block start. A rejected request alone does not establish which event was invalid. The allowed interval includes its start and excludes its end. Inspect the event’s own request. The shared recent array retains up to 48 eventful requests and can grow after a rejection.
- Earlier and equal starts compare each send with the previous start for that device. The tail recorder observes submissions, irrespective of acceptance. Missed counts block callbacks whose session block count did not advance. These are separate observations from scheduler losses. The events and placement probes cap invalid sends at 12, non-increasing starts at 32 and missed callbacks at 48. A cap makes the count a lower bound.
- A full window requires a final sample at or beyond 12 seconds with neither a first stop nor a wait timeout. It says nothing about audio quality. The diagnostic has no retention window.

## Counters

| Run | Streaming | Reply Δ | Xrun Δ | Skipped | Lost | Cancelled | Drops | Offered | Expired | Queued | Jobs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [1](raw/diagnostic-2026-12-26T11-31-00.096Z.json) | 64 | 259 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 36 | 37 |
| [2](raw/diagnostic-2026-12-26T11-31-15.838Z.json) | 64 | 224 | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 63 | 65 |
| [3](raw/retention-2026-12-26T11-31-35.424Z.json) | 64 | 72742 | 14627 | 0 | 0 | 0 | 0 | 0 | 0 | 24 | 24 |
| [4](raw/retention-2026-12-26T11-31-55.220Z.json) | 63 | 20413 | 56726 | 62 | 54 | 0 | 27 | 0 | 0 | 637 | 637 |
| [5](raw/retention-2026-12-26T11-32-17.748Z.json) | 64 | 72001 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [6](raw/events-2026-12-26T11-33-12.343Z.json) | 64 | 70883 | 170743 | 18 | 9 | 0 | 9 | 0 | 0 | 923 | 945 |
| [7](raw/events-2026-12-26T12-26-34.344Z.json) | 64 | 72000 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 35 | 36 |
| [8](raw/events-2026-12-26T12-26-50.925Z.json) | 64 | 72761 | 13708 | 0 | 0 | 0 | 0 | 0 | 0 | 40 | 41 |
| [9](raw/events-2026-12-26T12-27-17.838Z.json) | 64 | 64482 | 167788 | 112 | 0 | 0 | 0 | 0 | 0 | 929 | 945 |
| [10](raw/placement-2026-12-26T14-12-33.496Z.json) | 64 | 71940 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [11](raw/placement-2026-12-26T14-12-49.003Z.json) | 64 | 72058 | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 4 |
| [12](raw/placement-2026-12-26T14-13-04.521Z.json) | 64 | 71451 | 169709 | 8 | 0 | 0 | 0 | 0 | 0 | 624 | 640 |

Reply Δ sums final minus initial device block counters. Xrun Δ is relative to the observer baseline. Skipped, lost and cancelled come from the final headroom status. Drops count observed retirements excluding jobs waiting for a source. Offered and expired count calls and refusals seen by the preflight hook. Zero offers leave preflight acceptance unobserved, even with many replies. Queued and jobs are end snapshots. These counters have different scopes and cannot be summed into a failure rate.

## Identity and reproduction

| Build | Source revision recorded at launch | Node |
| --- | --- | --- |
| W4 | `3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571` | v26.14.0 |
| W5 | `a92266a67897c5e8c4ae0b725bccaca58111c05a` | v26.14.0 |
| W8 | `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4` | v26.14.0 |

| Gzip archive | Extracted file | SHA-256 after extraction |
| --- | --- | --- |
| [diagnostic](sources/reproduce.mjs.gz) | `reproduce.mjs` | `9db42c37791b73f770f98e22af5d92b20d6b4f98ea94259daf05acd04fae4cd3` |
| [events](sources/events.mjs.gz) | `events.mjs` | `4a9284bb7ac30ed605373a665ad474b7fd81025dd0f8620defab77a76368e4b0` |
| [placement](sources/events-placement.mjs.gz) | `events-placement.mjs` | `3eb951ab9a6fa3aa0531404a5e75adf98751cbcb0ade394fc71a5e0f7a862c28` |
| [retention](sources/retention.mjs.gz) | `retention.mjs` | `959734109848d152685160402cd80e66c512b48113a258386dafc60f2c1e4a02` |

Every JSON report retains its original bytes. No local paths required redaction. Loopback bundle URLs retain their original ports and stack offsets.

The archive links contain the complete Node.js scripts. Each gzip member has no filename or timestamp. [File checksums](SHA256SUMS) cover every other file in this directory, including each archive and [the checksums of the extracted sources](SOURCE_SHA256SUMS). The [manifest](manifest.json) records the archive and source hashes separately. Each report’s `source` field identifies the uncompressed program.

To extract the probes, start in this evidence directory. Keep the original reports here and use a fresh writable directory for replay.

~~~sh
evidence="$PWD"
probes=$(mktemp -d)
(
set -eu
shasum -a 256 -c SHA256SUMS
for name in reproduce retention events events-placement
do
  gzip -dc "sources/$name.mjs.gz" > "$probes/$name.mjs"
done
(cd "$probes" && shasum -a 256 -c "$evidence/SOURCE_SHA256SUMS")
)
~~~

Use a clean checkout of the recorded revision with dependencies and its matching unpacked desktop app. In the same shell, change to that checkout’s root. Set `run` to a row number in the chronology. The example uses W5 at 1×. It checks the source revision, all four fixture files and the extracted program before invoking it with the recorded rate. Use the Node version from the identity table.

~~~sh
(
set -eu
run=7
checks=$(node --input-type=module - "$evidence/manifest.json" "$run" "$probes" <<'JS'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const [file, number, dir] = process.argv.slice(2);
const { rows, probes } = JSON.parse(readFileSync(file, 'utf8'));
const row = rows.find(r => r.id === Number(number));
assert(row, 'Choose a recorded run number');
const script = probes.find(p => p.probe === row.probe).source;
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), row.revision);
for (const [path, digest] of Object.entries(row.files)) assert.equal(hash(path), digest, path);
assert.equal(hash(join(dir, script.name)), row.source);
console.log(script.name, row.rate);
JS
)
probe="$probes/${checks% *}"
rate="${checks##* }"
env -u FLOW_MATRIX WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0 node "$probe" "$rate"
)
~~~

The script writes a new timestamped JSON file next to the extracted probe. Keep failed attempts. The controls assert packaged mode and record the checkout revision and fixture hashes. They do not measure machine speed or independently identify the packaged binary or Electron version. Scheduling, timing and failures can vary between runs.
