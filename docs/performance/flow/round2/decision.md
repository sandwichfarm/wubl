# Independent R2 decision

**Reject the Saturate change.** W8 (`acd831bf`) delivered four clean runs. The candidate (`2f7e697d`) delivered three. The approved rule requires four eligible, clean pairs, matched startup PCM, at least three favorable directions, at least 5% median CPU savings, a passing deadline margin, regression checks and independent review. Pair four failed playback and CPU validation. Its result stands. The four-pair CPU estimate is unavailable.

| Pair | W8 | Candidate | CPU savings | Dispatch p99 ms, W8 → candidate |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1,463.39 | 1,255.57 | 14.20% | 15.8 → 9.0 |
| 2 | 1,428.73 | 1,207.78 | 15.46% | 14.2 → 7.9 |
| 3 | 1,409.97 | 1,207.79 | 14.34% | 16.1 → 10.0 |
| 4 | 1,397.49 | Unavailable | Unavailable | 14.8 → 10.3 |

CPU is reconciled process-tree milliseconds per delivered audio second. I recomputed the seven qualified values from native ticks including reaped children and independently decoded the sink and dispatch columns. Pair four's W8 value is descriptive only. The candidate had an incomplete process sample and a regressing tree counter. Process membership changed in every steady window. None qualified for strict fixed-membership CPU, main-thread CPU or continuous memory.

All eight 64-device desktop runs used the simulated native driver, 48 kHz stereo, a 40 ms lock and the same four worker positions. All matched the 96,000-frame startup reference. In the fourth candidate run, 227 missing lane contributions affected 13 of 5,625 quanta. Every affected quantum still carried some lanes. Only 718,336 of 720,000 frames had the full mix. The dispatch and headroom percentiles improved, yet minimum headroom among 1,404 fully admitted blocks reached −128 frames. Three more blocks had rejected lanes. These observations prevent retention. They cannot establish that the DSP change caused the interruption.

## Clock and scope

The eight preserved import failures had no product measurements. The separate recovery claim links every slot exactly once with the same seal, products, plan and after/before, before/after, before/after, after/before order. On 26 December 2026 UTC, R2 opened at 23:13:16.688. The first failed driver started at 23:24:15.243. Recovery ran from 23:27:41.362 through 23:30:34.291, inside both the 23:39:15.243 recovery cutoff and the original 23:58:16.688 deadline. Native steady windows measured 14,999.00–15,002.22 ms, within 0.20 ms of both comparison clocks. This was an isolated guest experiment. The W8 results and original INC comparison remain unchanged.
