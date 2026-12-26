# Independent review of Saturate history restoration

**Approved for the registered matched comparison.** The candidate preserves the original two-channel result for admitted PCM. The first different pair reaches two independent filters with the correct preceding history. No other module needs to change its pin. Retention still depends on the registered application, regression and release gates.

This review covers the second implementation of a single guest DSP hypothesis, before the matched runs. The [first implementation](first/dsp-review.md) changed SDK visibility and the resulting registry listed eight unrelated HTML changes in addition to Saturate. That version was set aside. The candidate below uses the unchanged public oversampler API. It spends bounded local storage to preserve the same logical filter state. Gains from this experiment could apply to other transports. It cannot establish an advantage over INC, resolve the sustained dispatch gap or demonstrate 96-module capacity.

## Reviewed inputs

The W8 baseline is `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4`. The round plan has SHA-256 `37a0b7bffa5d012dd00bf3da1cdd76936496cfaa9c1d31af90dd901a9937c7c2`. The W8 code graph had unresolved references and did not index the candidate checkout. I checked the actual source, including the complete delta and new test, against the W8 files.

| File | W8 SHA-256 | Candidate SHA-256 |
|---|---|---|
| `devices/fx-saturate/src/device.ts` | `ae1c8cfa749960a30f124f3189606498b002d6a2a5eeb8a0373520a575ad6fa7` | `f3642643c1cc0bbaf7ec5231b9b701cd9fe39ea4805157b938680ab4d0d1ff5b` |
| `packages/device/src/dsp-more.ts` | `e565af580d7ddca05dd18fce437f55ea3024997e65e2b611995151669652a11a` | `1160087efe69a99400134f6a3d6634b835c298ac4863f3dbb0454bedc8e4b82a` |
| `devices/fx-saturate/test/channel-history.test.ts` | New | `d23b0fc4d35ea69746a1518abfa7f75c51da8073e8fd8c3dbf6124e2f1605157` |

The registry receipt with SHA-256 `cd2f60808681d6b25640ac8fdb1d844a25115a3d1dc180271ed4e27149cb5f86` lists one changed iframe document and the separate processor. I also checked the actual W8 and candidate HTML hashes. The frame and worker entries import the same definition.

| Saturate asset | W8 SHA-256 | Candidate SHA-256 |
|---|---|---|
| HTML | `67b1e7b3036a5f228876fe63740fe3314ed3e1406fa3a3d29790e96e8539b7d0` | `410ba555422c3ce57ecb9700514e9155c6dc328a14c292d74b1148b519ef13b9` |
| Processor | `0c5010b79daccd1d47881555e6064bf3d587c4975d0090fc754ff5ee5f80a13d` | `23baf871a2c2bd7a83392d331b65b1a6f883d1e35ab9fa83bf1ec5581d6b9d3e` |

One contextual correction to the frozen plan is warranted. The approximate 79–88% renderer-main observation covers both hosts. The four short desktop I64 observations ranged from 79.71% to 83.62%, and the Web observations from 78.45% to 88.46%. These surviving-thread deltas motivate an experiment only. W8's strict process membership gate remains in force. The desktop selection and thresholds are unchanged.

## Agreement with the plan

I interpret the plan's transfer of filter history and cursors as preservation of the logical state needed **before either current sample**. The candidate reconstructs this state on the preallocated private right filter. Its physical circular indices can differ from W8. Reads relative to each index after the next insertion recover the same ordered values. The difference is observable in the amount of work at the split, but neither a circular index nor a discarded replay output is exposed to the processor's caller.

The first implementation would have copied 896 bytes of mirrored filter storage and two indices at the split. This candidate instead allocates 22 Float64 inputs and 88 Float32 curve values at construction, totalling 528 bytes of payload per instance plus object, view and callback overhead. While linked, every frame adds one exact comparison and 24 bytes of local history writes. The split replays at most 22 oversampler calls, or 88 saved curve values, once per interval between resets. The replay performs filter arithmetic without new nonlinear evaluations. There is no separate PCM scan, per-block allocation, cross-module state or new host transfer. A frequently reset stereo source can pay this cost repeatedly.

## Why both PCM channels are preserved

1. **Equal history.** Both filters have factor 4, 23 base taps and identical coefficients. At creation and after panic both have zero logical histories. Both channels receive the same drive gain and pure shaping function at every sample. The curve reads current crossfade weights without changing them. By induction, equal inputs from initialization or panic give the same four phase results, Float32 writes and final decimation sum. Sharing the current result introduces no additional rounding.
2. **Recorded state.** `WetPair.record` saves each original curve result at the same precision as the SDK's own decimation ring and returns the original value to the live filter. The other ring stores each driven input at JavaScript number precision, preserving the original multiply and Float32 write inside the SDK. No previous gain, shape or crossfade is recomputed under today's controls.
3. **Exact split.** `Object.is` tests the real pair and distinguishes +0 from −0. Only finite PCM is admitted in production. Before either current input is processed, `separate` starts at index zero for a partial history or at the oldest entry for a full one. It feeds the saved inputs oldest first, supplying each group of four recorded curve values in the original order. Interpolation values early in the replay can differ because older samples have expired. The replay callback ignores those values and the historical outputs are discarded.
4. **Sufficient history.** The current insertion plus 22 saved inputs covers the longest interpolation phase. The four current shaped values plus the previous 85 cover the full 89-tap decimation window. The ring stores 88 preceding values, so all required terms are available in the original order. A shorter history has implicit leading zeros. Rotation of either ring leaves that ordered sequence unchanged. All future full-stereo steps have the same recurrence as W8.
5. **Lifetime.** A negative saved count prevents relinking on later equal inputs, including silence. Panic resets both filters and the saved count and head. The phase cursor is assigned before every new record or replay. Stale storage is never read. Ramps, type weights, control-rate compensation, independent DC blockers, tone filters, dry delay, fractional alignment, MIX and output guards still execute in their previous order. Both output samples are written. No scheduler, protocol, placement, isolation, validation, admission or compiled guest change appears in this diff.

The relevant code is `devices/fx-saturate/src/device.ts` lines 108–164, 196–219 and 226–257, and `packages/device/src/dsp-more.ts` lines 179–243. The SDK change documents finite history only. The message and direct entry points use the same event ordering and DSP callback in `packages/device/src/core.ts` and `packages/device/src/block-renderer.ts`.

## Regression evidence and limits

The conformance harness configures 48 kHz, stereo Float32, 512 frames. The count test expects 512 oversampler calls for a fully equal block. A −0 opposite +0 at offset 17 after a full equal block requires 1,029 calls including 22 restored inputs. A subsequent silent block must still require 1,024. Panic at offset 43 gives 555. A later panic at 12 and differing zero at 17 require 1,012, including just five restored inputs. These observations distinguish actual work removal and bounded restoration from unchanged output alone.

Eleven split cases use offsets 0, 1, 22, 23, 88, 89, 511, 512, 513, 1057 and 4097. They compare both output streams as unsigned 32-bit words. Each reference instance is forced into independent processing at its first sample and after panic by an out-of-pattern value in the unused channel. The cases include wraparound, control changes, all curve types, reset at 512, delayed cross-block divergence, return to equal inputs and silent tails. The 511 case has its tail cut by panic. The references run the candidate code in independent mode. They protect the sharing transition, while exact baseline PCM in the application comparison remains necessary.

I inspected the operator's final focused receipt, SHA-256 `ce8aad5fc27b1dabfdfeec87ee733cd9fa0a6cd68da9a3a463b4158e0de71103`. It recorded 96 passes in six files. The reported uncovered device lines 104–105 belong to the unchanged guard. I launched no test or timing run for this review.

The main maintenance risks are a future stateful or channel-dependent shaping function and a change to the SDK's phase count, ordering, precision or history. Keep the independent-channel references when changing either. Unequal stereo streams pay restoration and receive no further sharing until reset. Their performance is unmeasured. Apply the registered four-pair deadline, eligibility, CPU and PCM requirements unchanged. Recheck reviewed asset pins after any subsequent rebuild.
