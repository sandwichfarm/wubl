# Historical diagnostic observations

**The diagnostic job failed.** Of 51 scheduled rows, 41 cover five diagnostic workloads, eight memory profiles are incomplete and two memory profiles timed out. The [slot list](control-status.csv) also has one authoring inventory entry without a slot. The [386 retained metric fields](control-retained.csv) are marked unverified. A status of `ok` means the probe returned a record. It cannot certify a complete trace or a successful application trial.

These observations belong to the [first comparison](README.md#builds-in-the-first-comparison), with standalone Wubl `73fd8bb5`. Browser probes ran on muted Chromium 159.0.8154.6 at 48 kHz stereo Float32, blocks of 512 frames.

## Planner

One Node record contains six alternating A and D passes on each of three 64-track traces of 1,000 blocks. Planning and setup were timed separately. The observations concern scheduling work without live guest processing.

## Unpaced processing

Eighteen pass-through records cover A, C and D. All used the same kernel digest, 32 warmups, 375 measured blocks and a single outstanding request. The SDKs, host checks, security paths and guest artifacts differed. The archived `applicationPinned` field is false for A and C and true for D. That flag describes the operator’s setup and cannot establish equivalent trust policies.

Elapsed time includes output checking and retention outside the per-batch timer. The samples include 760 zero readings for A, 671 for C and 453 for D out of 2,250 per arm. These values reflect timer granularity. Neither the elapsed time nor individual batches isolate the cost of a MessagePort hop. Six more records run a soft clipper directly and through D, with different placement and boundary work.

### Restricted execution

Four records cover two orders of 16 simultaneous half-gain instances using supervised HTML or metered Wasm. Each run had four warmups and 32 measured batches. Nearest-rank p99 is the observed maximum. This workload used a separate trust policy from the pinned application graphs.

## Launch

Twelve observations cover two orders across A–F. Cold landing includes process and local host startup. Warm navigation reuses a browser process. The initial starter graph precedes placement of the chosen processors. Only the replacement graph mount measures that placement.

## Partial profiles

Slots 45 and 48 timed out on E. Each other profile went from 12 to 11 observed processes and reported trace loss. No process exit cause can be inferred. Whole-tree and role CPU, precise GC timing and dedicated GPU memory remain unknown. The sampled V8 allocation estimate covers the page isolate. GPU process footprint overlaps the observed tree. The [detached helper finding](README.md#limits-on-interpretation) independently limits the Web accounting.

## Recorded inventory

The archived summary includes the source and artifact hashes, tokenizer version and counts for the gain and sine examples. Source lengths reflect differences in interface code, shared SDKs and build steps. Asset totals include files a particular navigation might never load.

## Evidence boundary

Use the [offline reader](evidence.md#inspect-one-record) on `runs/diagnostics/diagnostics/raw.jsonl` and `runs/diagnostics/diagnostics/summary.json`. Their SHA-256 values are `7cc45a89e870eb57ecca7b23aa1a26a44233dfa7f2dc965e7b3c448781fbc52d` and `a404bfc2f03f73d64cc4d370fc7c93e938b709ed845a94a82d933daca27e859f`. The summary’s stored pair calculations are historical output of an incomplete run. They cannot substantiate a transport ranking.
