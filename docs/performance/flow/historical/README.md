# Historical FLOW measurements

This archive preserves the first Wubl study and its failed trials. **The measurements describe the implementations tested in December 2026. They cannot establish which protocol is intrinsically faster or how the redesigned application performs.** The original direct iframe build missed deadlines despite eliminating INC’s loopback.

[Verify and read the records](evidence.md) · [Failure evidence](limitations.md) · [Diagnostic controls](control-observations.md) · [Earlier Rust and Wasm trials](references.md)

## Builds in the first comparison

The [main archive](runs/index.json) uses the following letters. Historical D, E and F correspond to D0, E0 and F0 in the later review. The journal's `manifest.builds` stores full revisions, Studio digests, packaged executable hashes, helper and desktop host hashes, and runtime sample hashes. Guest pins are in the raw rows.

| Arm | Engine and processing path | Wubl | Studio SHA-256 |
| --- | --- | --- | --- |
| A | JavaScript, NAP-INC with loopback | [7023da45](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) | `47efaee617bebc7f2ac59feff09db788fc05490c960f434a722f3c089c414900` |
| B | Rust pilot, NAP-INC with loopback | [a156c42b](https://github.com/sandwichfarm/wubl/commit/a156c42bf0063e6f0444003263940ca2ffe05460) | `6534f10f7f1e05c63e630e8ef8202d2ac181570895690df26204a6c22345da9b` |
| C | Rust, NAP-FLOW | [fcdf6ae9](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2) | `f253cb76922bb1c44a74ffb1ae3464dfd18917083a033c0611908d1b6e1b23ef` |
| D, E, F | Rust, standalone FLOW. D uses iframes, E uses Wasm and F uses equal shares of all four source and effect placements | [73fd8bb5](https://github.com/sandwichfarm/wubl/commit/73fd8bb55fecdb7022f3adad8d08d6338d8a3704) | `42460c9e55036a68ca54fc1994322353f9dae4f2d30093317f3bf3bdaebc5cdf` |

**Two standalone baselines have different identities.** Historical D/E/F here used [FLOW 0d125fb](https://github.com/sandwichfarm/flow/commit/0d125fb742f6549a13f739204c9c1024bd5c2527). The later [architecture audit](../audit.md) and [prototype observations](../prototype-evidence.json) used Wubl `622bcff337c4a3961cfdd46c9473301751502d6d` with [FLOW 7187499](https://github.com/sandwichfarm/flow/commit/71874992069f69f76759d7f5665f0b3f2ef11838). That control includes changes to summed inputs, refusal handling and Wasm admission. Neither follow-up round reran the full comparison on that revision.

## What was recorded

The first comparison ran on 25 December from 13:57:36 to 17:22:23 UTC on an Apple M4 Max, 16 logical CPUs, 48 GiB, Darwin 24.6.0 arm64, Node 26.14.0 and Playwright 1.65.1. The [power record](power.tsv) and all 496 job-boundary observations show AC power. No boundary reported a thermal warning. Background load varied.

Muted Chromium 159.0.8154.6 and packaged macOS Electron 45.7.0 with Chromium 156.0.8078.129 and a simulated native mixer are separate hosts. Both used 48 kHz stereo Float32, 512 frames per processing block and no imposed CPU throttle. Neither measured physical audio latency.

| Workload | Jobs | Raw rows | Scope |
| --- | ---: | ---: | --- |
| Playback capacity | 192 | 192 | 16, 32, 64 or 96 processors in Acid → Saturate chains, four orders per host and arm, fixed 40 ms lead, 15 s steady interval |
| Editing | 18 | 18 | 64 processors, adaptive lead, 300 s with edits, capture and two planned WAV exports |
| Immediate Play | 18 | 18 | Same scene for 24 s. Both modes waited for devices. This mode skipped the later wait for open counters |
| Input | 18 | 18 | [12 synthetic notes per session](input-counts.csv). Engine onset preceded the master. Output time was an estimate |
| Acid | 1 | 60 | Six iframe/Wasm pairs at each of 1, 4, 8, 16 and 32 instruments. A separate in-memory render excludes WAV extraction |
| [Diagnostics](control-observations.md) | 1 | 51 | Includes partial profiles and both timeouts |
| Total | 248 | 357 | [187 jobs](summary.json) passed the historical evidence checks. Audio failures are retained |

For the [individual trials](trial-status.csv), match by workload, host, module count and trial number. Editing, immediate Play and input used A, C and D only. Acid pairs use instrument count and `pair`. Preserve the journal order and exclusions. Several historical comparisons reused the same D observation.

[The launch correction](workload-correction.diff) addressed [#214](https://github.com/sandwichfarm/wubl/issues/214). A duplicate declaration rejected 36 editing and startup commands before any application launched. Their receipts remain in `journal.json` under `unlaunched.unstarted`. Only these commands ran again. The [original operator](https://github.com/sandwichfarm/wubl/tree/73fd8bb55fecdb7022f3adad8d08d6338d8a3704/tests/bench) digest is `2b708f5c9becfb3f43a4a9037d24ca4630ec5453c2c42ba86a4325ea26ab1e57`. The [corrected operator](https://github.com/sandwichfarm/wubl/commit/14ee2ba6124a4440569c0bac91ce29778b3517fe) digest is `814a03b301d136d51f0680b3582c433e49463c3e0e9d4c30989f54a14534c392`. Each selected attempt names its harness.

## Limits on interpretation

* The builds changed multiple variables, including engine, guest, SDK, scheduling and validation. A graph receipt can arrive before a mixer deadline is missed. Mixed and Wasm graphs cannot settle iframe performance. The [phase counters](phase-counters.csv) and [trial statuses](trial-status.csv) use the old observer definitions. Missing and masked observations remain unknown.
* All 144 usable capacity windows lost one renderer between process samples. The four stable windows among 168 that reached Play were silent. Endpoint PID matching missed transient children and lacked birth identities. Surviving CPU, final RSS and main-page thread time cannot recover whole-application CPU or paired memory. RSS can count shared pages more than once. The measurement clocks also covered different intervals. See [#218](https://github.com/sandwichfarm/wubl/issues/218).
* A later check of the pinned Web browser found two Crashpad helpers that reparented to launchd. Parent-only enumeration could miss both. Their historical cost is unknown. This also limits the earlier prototype resource figures to the eight observed processes in the selected runs. No adjustment can recover the missing CPU or memory.
* A failed process can still leave usable observations. A successful process can still miss a deadline. Verify identities, signal, work completed, phase coverage and placement before interpreting any raw field. Read the [exclusions and independent reproductions](limitations.md) alongside the stored data.
