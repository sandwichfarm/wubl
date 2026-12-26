# FLOW diagnostic controls

[Application results](../README.md) · [Replay archive](../runs/) · [Methods](../../../../tests/bench/flow-diagnostics/README.md)

**0 of 127 positions fully observed.** 127 readable raw records, 0 partial observations with verified cost records and 0 positions without a raw record. The registered diagnostics isolate specific costs. Application performance and hardware latency require separate evidence.

Operator job **failed** · child checkpoint incomplete · series replay incomplete · raw and summary digests match. Reported limits include Nonzero exit, incomplete controls, other archived reason, Aggregate replay issue.

The study specifies muted Chromium 159.0.8154.6, Node v26.14.0, 48 kHz stereo Float32, 512 frames per block and a 45-minute diagnostic budget. A is JavaScript INC, B is Rust INC, C is Rust NAP-FLOW, D is retained standalone and I is corrected standalone. E and W use compiled guests from D and I. F and M use their balanced mixed graphs.

A dash or empty CSV field marks an unavailable or inapplicable value. Zero is a measurement. An observed row can still lack an individual qualified metric. A dagger (†) preserves an available partial measurement. Only complete pairs enter the summary contrasts. CSV values marked descriptive retain evidence outside those comparisons.

## All registered positions

Read the status codes left to right against each order. The planner is one position containing six internal repeats. O observed, P partial, F failed, B blocked, U unavailable, I interrupted, S explicitly unstarted, X unverified, and − missing raw record. [The full register](positions.csv) separates raw status, replay status and exclusions.

| Positions | Workload | Round | Planned order | Status |
| --- | --- | --- | --- | --- |
| 1 | Planner | 1 | `AI IA AI IA AI IA` | `X` |
| 2–7 | Pass-through | 1 | `BADIpC` | `XXXXXX` |
| 8–13 | Pass-through | 2 | `CpIDAB` | `XXXXXX` |
| 14–19 | Pass-through | 3 | `pIDBCA` | `XXXXXX` |
| 20–25 | Pass-through | 4 | `ACBDIp` | `XXXXXX` |
| 26–31 | Pass-through | 5 | `DpIBAC` | `XXXXXX` |
| 32–37 | Pass-through | 6 | `CABIpD` | `XXXXXX` |
| 38–40 | Soft clipper | 1 | `IDA` | `XXX` |
| 41–43 | Soft clipper | 2 | `ADI` | `XXX` |
| 44–46 | Soft clipper | 3 | `AID` | `XXX` |
| 47–49 | Soft clipper | 4 | `DIA` | `XXX` |
| 50–52 | Soft clipper | 5 | `DAI` | `XXX` |
| 53–55 | Soft clipper | 6 | `IAD` | `XXX` |
| 56–61 | Gain × 16 | 1 | `WDeEIw` | `XXXXXX` |
| 62–67 | Gain × 16 | 2 | `wIEeDW` | `XXXXXX` |
| 68–73 | Gain × 64 | 1 | `wWeIDE` | `XFXFFF` |
| 74–79 | Gain × 64 | 2 | `EDIeWw` | `FFFXFX` |
| 80–88 | Launch | 1 | `WCABFIMED` | `XXXXXXXXX` |
| 89–97 | Launch | 2 | `DEMIFBACW` | `XXXXXXXXX` |
| 98–112 | Profile | 1 | `BiyDpMFEAaxCqWI` | `XXXFXXXFXXXXXXX` |
| 113–127 | Profile | 2 | `IWqCxaAEFMpDyiB` | `XXXXXXXFXFXFXXX` |

Lowercase p means I-packed in pass-through. In the gain tests e and w are pinned E and W. In the profile tests a/i are A/I observed, p/q are A/I plain and x/y are A/I boundary controls.

| Child status | Reason or evidence limit | Positions |
| --- | --- | --- |
| ok | Aggregate replay issue / other archived reason | 1–68, 70, 77, 79–97, 99, 102–103, 107–109, 111–114, 116–118, 121, 123, 125 |
| failed | operation failed / Aggregate replay issue | 69, 71–76, 78, 122 |
| partial | incomplete trace / Aggregate replay issue | 98, 104, 106, 119, 127 |
| partial | Unverified diagnostic exit / unverified exit / Aggregate replay issue | 100, 110, 115, 126 |
| failed | incomplete graph evidence / Aggregate replay issue | 101, 124 |
| failed | unhealthy playback / Aggregate replay issue | 105, 120 |

## Without qualified summary measurements

The following files preserve the registered positions and any recorded failure details. [Planner repeats](planner.csv) · [Probe trials](probes.csv) · [Guest readiness](mounts.csv) · [Matched comparisons](pairs.csv) · [Restricted and pinned admission](probes.csv) · [Launch phases](launch.csv) · [Profiles and controls](profiles.csv) · [Checkpoints](checkpoints.csv) · [Trace brackets](segments.csv).

## Authoring and distribution

Source counts use gpt-tokenizer 4.1.2 with o200k_base and UTF-8 bytes. HTML is a single document. The gain document includes a slider. Compiled guests use host controls and a shared Cargo project.

| Example | Form | Inventory | Tokens | Source B | Build commands | Generated B | Artifact B | Gzip B |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| gain | iframe | verified | 630 | 2117 | 0 | 0 | 2117 | 972 |
| gain | wasm | verified | 232 | 722 | 1 | 83186 | 83186 | 32171 |
| sine | iframe | verified | 557 | 1791 | 0 | 0 | 1791 | 849 |
| sine | wasm | verified | 507 | 1706 | 1 | 95344 | 95344 | 38423 |

The shared Cargo manifest costs 133 tokens and 416 bytes. Its separate lockfile occupies 344 bytes. [Sample, lockfile, compiler and tokenizer evidence](authoring.csv).

| Web build | Inventory | Revision | Files | Bytes | Gzip bytes |
| --- | --- | --- | --- | --- | --- |
| A | verified | 7023da451376 | 184 | 13094002 | 4810839 |
| B | verified | a156c42bf006 | 217 | 14821413 | 5456290 |
| C | verified | fcdf6ae9cbc8 | 158 | 12391524 | 4966167 |
| D | verified | 622bcff337c4 | 166 | 21374232 | 8261737 |
| I | verified | acd831bfd5ab | 328 | 29276371 | 14110515 |
| A-plain | verified | 7023da451376 | 184 | 13086922 | 4808492 |
| I-plain | verified | acd831bfd5ab | 328 | 29265580 | 14106886 |

Inventory verification checks the recorded identities and sealed digests. Source counts come from the original tokenizer run. Static totals compress each file independently at gzip level nine. Launch resource transfers appear separately. [Frozen and observed build, revision and inventory digests](builds.csv).

## Reading the evidence

0 of 192 scheduled contrasts have two fully observed, comparable inputs. 0 of those have at least one unresolved timing difference. The contrast CSV preserves signed candidate-minus-control values from the operator, including unresolved values and increases. Check complete, exclusion and unresolved for each metric before using it. Profile CPU changes are percentage points. Allocator counters and heap samples are in bytes.

The replay archive contains the journal, plan and report. Each nonempty rawLine in the register locates a record in `diagnostics/diagnostics/raw.jsonl` after unpacking. Look alongside it for any captured batch and receipt samples, the child summary, and process and graph evidence. An incomplete aggregate can contain valid individual positions.

| Receipt | SHA-256 |
| --- | --- |
| Registered plan | eab9b2dcdca50bdf404fbdf54f0d243f074a8ac9ccbd88cc88bb98fa80a708e5 |
| Harness | 0f600621e5512c82760a80ff03ceb26a13b3eaaeab172ecf935168644748b24c |
| Raw diagnostic records | 1a3bdf7e3c277dfcf67cb13aae09124e9aac151581b38cba07eb2257907ad05f |
| Configuration | 7461d78176aa9af26d7885d35887decd386d14edefda8788759d8732cc5c9ca7 |
