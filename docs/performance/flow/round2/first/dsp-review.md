# Independent review of the second playback experiment

**Approved for the registered matched comparison, subject to the remaining build and qualification checks.** I found no defect in the equal-history calculation, the first divergent sample, the handling of signed zero or the transfer of filter state. This approval concerns the source and regression below. Retention depends on the registered application results.

The comparison tests a Saturate DSP optimization within the corrected iframe application. The same calculation could benefit another transport. This experiment cannot establish an advantage over INC, resolve the sustained dispatch gap or demonstrate 96-module capacity.

## Reviewed inputs

Baseline W8 is `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4`. The round plan has SHA-256 `37a0b7bffa5d012dd00bf3da1cdd76936496cfaa9c1d31af90dd901a9937c7c2`. The W8 code graph had unresolved references and did not index the candidate checkout. I checked the actual source, including the complete delta and the new test, against the W8 files.

| File | W8 SHA-256 | Candidate SHA-256 |
|---|---|---|
| `devices/fx-saturate/src/device.ts` | `ae1c8cfa749960a30f124f3189606498b002d6a2a5eeb8a0373520a575ad6fa7` | `d7241fcac6492f3d1de1aa1043ea989388392023c0c5e31f11157016fe280d0e` |
| `packages/device/src/dsp-more.ts` | `e565af580d7ddca05dd18fce437f55ea3024997e65e2b611995151669652a11a` | `11eb4658be59f6d6e15f0a4b1628dd6a40ddfb6992b7b11307c0e800677b6d87` |
| `devices/fx-saturate/test/channel-history.test.ts` | New | `4755628b5da1b08af944db0c2d1fbf084809ac81bd71f53be09607d0ea2d311c` |

One contextual correction to the frozen plan is warranted. The approximate 79–88% renderer-main observation covers both hosts. The four short desktop I64 observations ranged from 79.71% to 83.62%, and the Web observations from 78.45% to 88.46%. These surviving-thread deltas motivate an experiment only. W8's strict process membership gate remains in force. The desktop selection and thresholds are unchanged.

## Why both PCM channels are preserved

1. **Equal history.** Both filters are instances of the same local `WetChannel` with factor 4 and 23 base taps. The only time-dependent oversampler state consists of the interpolation and decimation rings and their cursors. Creation gives each channel zero histories. After panic the rings are cleared. A cleared circular buffer has the same logical history at every cursor. Both channels receive the same drive gain and pure shaping function at every sample. The curve reads current crossfade weights without changing them. By induction, equal inputs from initialization or panic give the same four phase results, Float32 writes and final decimation sum on both channels. Reusing the left result introduces no additional rounding.
2. **Exact split.** The comparison precedes both `process` calls and uses `Object.is` on actual samples. It distinguishes +0 from −0. Only finite PCM is admitted in the production path. The effect makes no assumption about the input source, project, pitch or preceding block. The first distinction seeds the right channel from the left state before either has consumed the differing sample. Both channels then run independently until panic, even if later samples agree. A missing input produces zeros and continues to process filter tails.
3. **Bounded movement.** The 89-tap kernel uses a mirrored 23-element input history and a mirrored 89-element shaped history. The first split copies `(46 + 178) × 4 = 896` bytes via two typed-array writes into preallocated independent storage, plus both cursors. The physical rings retain the exact values, positions and wraparound order of the reference. No per-block scan, additional PCM backing, transferred ownership or cross-instance state is introduced. This cost can recur after each panic.
4. **DSP boundary.** Ramps, type weights, control-rate compensation, independent DC blockers, tone filters, dry delay, fractional alignment, MIX and output guards still execute in their previous order. Both output samples are still written. The direct and message paths use the same device definition and render callback. Event offsets, panic dispatch, latency, worker assignment, transport, validation, admission and host scheduling are unchanged in the diff. The new class is local to Saturate. The shared SDK delta changes four TypeScript access modifiers from private to protected. Other oversampler consumers still invoke their callbacks in the original order, including stateful curves.

The key boundaries are in `devices/fx-saturate/src/device.ts` lines 108–119, 132–160 and 172–216, `packages/device/src/dsp-more.ts` lines 184–240, `packages/device/src/core.ts` lines 215–228 and 238–266, and `packages/device/src/block-renderer.ts` lines 43–105. The frame and worker entries import the same definition.

## Regression evidence and limits

The conformance harness configures 48 kHz, stereo Float32, 512 frames. The count test expects 512 oversampler calls for a fully equal block. A −0 in the right channel opposite +0 at offset 17 requires 1,007 calls. A subsequent silent block must still require 1,024. Panic at offset 43 returns the next count to 555. These checks distinguish actual work removal from identical output alone.

The eleven split cases use offsets 0, 1, 22, 23, 88, 89, 511, 512, 513, 1057 and 4097. They compare both output streams as unsigned 32-bit words. Each reference instance is forced into independent processing at its first sample by an out-of-pattern value in the unused channel. This gives independent filter histories under the same events. The cases include wraparound, control changes, cross-block splits, return to equal inputs and silent tails. The references run the candidate code in its independent mode. They protect the sharing transition, while exact baseline PCM in the application comparison remains necessary.

I inspected the operator's two focused test receipts. The baseline recorded 11 passing output cases and one expected failure, with 1,024 calls instead of 512. The candidate recorded all 12 passing. The log digests are `f5275b1f61acdd758b8ed7b73843903d9bb81b8939bee0557864552608119273` and `50c56a8f934334bb5b5b69914f71c87ddf2322909ee6e57e1a8cc481556ab580`. I launched no test or timing run for this review.

The main maintenance risk is a future stateful or channel-dependent shaping function, or additional mutable oversampler state missing from the copy. Preserve the independent-channel reference tests when changing either. Unequal stereo streams pay the one-time split and receive no further sharing until reset. The benefit on those streams is unmeasured. Keep the four-pair deadline, eligibility, CPU and PCM requirements unchanged. Recheck both reviewed asset pins after rebuilding.
