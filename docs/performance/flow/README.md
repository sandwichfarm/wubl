# Standalone FLOW in Wubl

> The [28 December integration](integration/README.md) carries the iframe changes into the Rust draft. See the [application comparison](integration/measured.md) for its own decision, exclusions and unresolved release gates. The studies below retain their original scope and verdicts.

**The corrected iframe build passed more short 64-processor playback trials and used less CPU during the short editor workload. It missed the overall goal against original INC on both hosts.** Sustained desktop gaps, incomplete resource measurements and the missing same-placement route advantage prevent a release claim. See the [independent acceptance review](acceptance.md).

**[The first follow-up fixed a separate export regression](round1/).** In four matched pairs on the same 64-device iframe project, the median warm export fell from 4.30 s to 2.75 s. All 16 WAV files matched. Application CPU time for the warm export fell 45.33% while peak physical memory rose 3.43%. This compares the same FLOW build before and after the planner fix. Original INC took 4.18–4.21 s in earlier runs of this scene.

**[The second follow-up failed playback and was rejected](round2/).** A JavaScript Saturate change reduced whole-application CPU per second of audio by 14.20–15.46% in three usable desktop pairs. In the fourth candidate run, 13 consecutive quanta lacked the complete mix. The draft keeps the original effect. Neither follow-up establishes a routing advantage.

## Registered study before the follow-ups

| Observed outcome | Original JavaScript INC → corrected JavaScript FLOW | Qualification |
| --- | --- | --- |
| [64 processors for 15 seconds](capacity/) | 6/8 → 8/8 clean from Play across the two hosts | The previous standalone iframe implementation had zero verified clean runs. One of its traces failed observation. No consistent 96-processor iframe result. |
| [64 processors for five minutes](capacity/) | Web passed 4/4 on both builds. Median p99 dispatch fell from 13.6 to 11.7 ms. The worst observed interval fell from 21.8 to 19.8 ms. | Web p01 headroom fell by 256 frames in three pairs. Desktop passed all checks in 0/4 → 1/4. The tested timeline ends at software output. |
| [24 seconds of active editing](editor-audit/) | CPU per delivered second fell in all six steady pairs. Median paired savings were 6.37% on Web and 4.92% on desktop. Web editor main CPU fell 19.58%. | Descriptive only. Live input at Play differed. Web mean physical footprint rose 9.16% while resident memory fell 3.11%. Every pair exceeded a UI budget. |
| [64-processor application CPU](capacity/comparisons.md) | Web used 6.57% more in the only eligible pair. Desktop saved a median 1.70% in three eligible pairs. | Four eligible pairs, 5% median savings and at least three favorable directions were required on each host. At 16 processors the candidate saved 9.74% Web and 10.83% desktop against the **previous FLOW** implementation, while using more CPU than INC. |
| [Live input](editing/) | 12/12 → 8/12 successful sessions | Two [Web clock failures](web-gaps/) and two [desktop failures](native-gaps/). No physical microphone or speaker measurement. |
| [Complete WAV export](editing/) | Identical output for each available matched pair. The long desktop sessions gave 0.68% median warm throughput improvement. | Desktop playback failed independently. All long Web INC comparisons lacked a certified trace. The corrected build trailed Rust NAP-FLOW and previous standalone FLOW on warm exports. |
| [Acid](acid/) | Clean playback in every trial. Warm export cleared the secondary rate gate at one instrument. | It missed that gate at 4, 8, 16 and 32. Compiled and mixed processors have separate results. |

## Where the processing time went

The first implementation made seven full-buffer moves in an ordinary iframe round trip and ignored the graph’s last-reader decision.

[Wubl acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) uses [FLOW f40b3873](https://github.com/sandwichfarm/flow/tree/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e). A reviewed JavaScript insert with exclusive input and no exceptional peaks now makes **zero explicit sample copies** between host admission and checked completion. It still scans the input and result, and renders into a fresh 4,096-byte allocation. A compiled insert copies into and out of its private memory. The [ownership inventory](ownership.md) records the costs of shared reads, validation witnesses, recovery, sidechains, mixing and other routes.

## What the prototypes established

Six matched rounds used 32 Acid → Saturate chains in 64 opaque frames. The median of each trial’s mean wave time was 8.240 ms with original INC, 9.458 ms with the retained implementation, 8.527 ms with the specialized main-thread iframe path and 7.738 ms with four eligible JavaScript effects in supervised workers. Reintroducing two local deliveries at that placement gave 7.802 ms. The same-placement paired effect was only 0.95%. The larger improvement came from placement. No compiled guests ran in this comparison.

These experiments excluded Studio’s planner, mixer, live input and painted editor. The original process census also missed two detached helpers. See the [five-path audit](audit.md), [raw prototype trials and scripts](prototypes/), [process accounting controls](observer/) and [earlier application data](historical/).

## Application comparison

The [registration](registration/) fixes the builds, order, ceilings and outcome criteria. All 590 application and 127 diagnostic positions were attempted once in [443.88 elapsed minutes](conditions/). Of 442 launched jobs, 333 recorded and 109 failed. A job can cover many positions. Failed, partial and missing observations stay visible in the [raw records](runs/) and [tables](replay/). The [operator](../../../tests/bench/standalone/) marks the study incomplete.

The [extra relay](capacity/) adds two local deliveries at the same processor placement. Its removal saved a median 5.63% whole-application CPU in three eligible short desktop pairs. A fourth relay run dropped work. No 64-processor Web pair qualified for this comparison. The strict main-thread route result is unavailable on both hosts. **The application data cannot establish a practical advantage from removing the INC loopback alone.**

The [independent process replay](reconciliation/) checks totals and exclusions. A departing renderer invalidated many full-window main-thread comparisons. The [supplemental clocks and memory snapshots](clocks/) document the loss and use a separate denominator. The [diagnostic controls](diagnostics/) and [failure analysis](control-diagnosis/) cover isolated costs, observer distortion and security refusals. None supplies missing application pairs.

## Verification

| Question | Where to check |
| --- | --- |
| Which approved decisions reached the code? | [Decision, implementation, test and measurement table](traceability.md) · [Wubl audio profile](../../../site/dev/protocol/standalone.md) · [FLOW protocol](https://github.com/sandwichfarm/flow/tree/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/spec) |
| What changed during qualification? | [Preflight](qualification-w8/) · [Correctness and isolation](verification/) · [Interrupted sink recovery](verification/recovery/) · [Planner replay](verification/fractional-playback-w8.md) · [Torus startup](torus/) |
| Do old documents and mixed projects still play? | [Compatibility](compatibility.md) · [Reopen two example projects](interop.md) · [Download sizes and cached assets](distribution/) |
| Which binaries were tested? | [Local macOS package](desktop/w8/) · [Windows, Linux and Live](platform/) · [Browser and release coverage](coverage.md) · [Standalone coverage](https://github.com/sandwichfarm/flow/tree/feat/protocol/evidence/f40b387) |
| What failed outside the study? | [Ubuntu Web readiness, editing and Workbench](verification/ubuntu-web/) · [Worker profiling](verification/ubuntu/) · [Renderer pressure](verification/pressure/) |
| How can another reviewer check the evidence? | [Replay the tables](replay/) · [Cross-check the process totals](reconciliation/) · [Public archive handling](privacy/) |

For this draft the Mac desktop uses a simulated native output clock. Browser playback is muted. Measurements of software delivery cannot establish physical microphone-to-speaker latency. A live boot verifies the delivery path and the particular smoke scene. It does not qualify 64-module capacity.
