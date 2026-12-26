# Corrected functional checks

These checks are excluded from the timed matrix. The fixed-score probe has one second of steady output. The marker replay changes each source’s attack position independently. An interval crossing a phase boundary counts in both incident phases. The full span counts it only once.

Late counts include every observed write with a negative signed margin. Headroom is the minimum over all accepted lanes per complete interval. The last column also includes unaccepted writes. A missing lane disqualifies a comparison.

| Job | Result | Startup | Steady | Drain | Full span | Lowest observed |
| --- | --- | --- | --- | --- | --- | --- |
| smoke-I-browser-64 | pass | 0 / 1280 / 1024 | 0 / 2048 / 2048 | 0 / 1792 / 1792 | 0 / 1280 / 1024 | 1024 |
| smoke-I-desktop-64 | pass | 0 / 768 / 640 | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 0 / 768 / 640 | 640 |
| smoke-W-browser-64 | pass | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 2304 |
| smoke-W-desktop-64 | pass | 0 / 1792 / 1792 | 0 / 1920 / 1920 | 0 / 1920 / 1920 | 0 / 1920 / 1792 | 1792 |
| smoke-M-browser-64 | pass | 0 / 1792 / 1536 | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 0 / 1792 / 1536 | 1536 |
| smoke-M-desktop-64 | pass | 0 / 1664 / 1536 | 0 / 1664 / 1664 | 0 / 1792 / 1792 | 0 / 1792 / 1536 | 1536 |
| smoke-R-browser-64 | pass | 0 / 1024 / 1024 | 0 / 2048 / 2048 | 0 / 2048 / 2048 | 0 / 1024 / 1024 | 1024 |
| smoke-R-desktop-64 | pass | 0 / 768 / 640 | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 0 / 768 / 640 | 640 |
| smoke-P-browser-64 | pass | 0 / 1024 / 1024 | 0 / 1792 / 1792 | 0 / 2048 / 2048 | 0 / 1024 / 1024 | 1024 |
| smoke-P-desktop-64 | withheld | 9 / 0 / -384 | 0 / 640 / 640 | 0 / 1024 / 1024 | 9 / 0 / -384 | -384 |
| marker-I-browser-64 | pass | 0 / 2048 / 2048 | 0 / 2048 / 1792 | 0 / 2048 / 2048 | 0 / 2048 / 1792 | 1792 |
| marker-I-desktop-64 | pass | 0 / 1536 / 1536 | 0 / 1664 / 1664 | 0 / 1664 / 1664 | 0 / 1536 / 1536 | 1536 |
| marker-W-browser-64 | pass | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 2304 |
| marker-W-desktop-64 | pass | 0 / 1920 / 1920 | 0 / 1920 / 1920 | 0 / 1920 / 1920 | 0 / 1920 / 1920 | 1920 |
| marker-M-browser-64 | pass | 0 / 2048 / 2048 | 0 / 2304 / 2048 | 0 / 2304 / 2304 | 0 / 2048 / 2048 | 2048 |
| marker-M-desktop-64 | pass | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 1792 |
| marker-R-browser-64 | pass | 0 / 2048 / 2048 | 0 / 2048 / 2048 | 0 / 2048 / 2048 | 0 / 2048 / 2048 | 2048 |
| marker-R-desktop-64 | pass | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 1536 |
| marker-P-browser-64 | pass | 0 / 1792 / 1792 | 0 / 2048 / 2048 | 0 / 2048 / 2048 | 0 / 1792 / 1792 | 1792 |
| marker-P-desktop-64 | pass | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 0 / 1536 / 1536 | 1536 |
| smoke-I-browser-32 | pass | 0 / 2048 / 1792 | 0 / 2048 / 2048 | 0 / 2304 / 2304 | 0 / 2048 / 1792 | 1792 |
| smoke-I-desktop-32 | pass | 0 / 1664 / 1536 | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 0 / 1792 / 1536 | 1536 |
| smoke-P-browser-32 | pass | 0 / 2048 / 1792 | 0 / 2304 / 2304 | 0 / 2304 / 2304 | 0 / 2304 / 1792 | 1792 |
| smoke-P-desktop-32 | pass | 0 / 1664 / 1536 | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 0 / 1792 / 1536 | 1536 |
| smoke-R-browser-32 | pass | 0 / 2048 / 1792 | 0 / 2048 / 2048 | 0 / 2048 / 2048 | 0 / 2048 / 1792 | 1792 |
| smoke-R-desktop-32 | pass | 0 / 1536 / 1408 | 0 / 1792 / 1792 | 0 / 1792 / 1792 | 0 / 1792 / 1408 | 1408 |

Each phase lists late lane writes, p01 headroom and minimum headroom, measured in frames for the latter two values. The last column is in frames.

| Job | Full rows | Late rows | Expired | Absent | p50 ms | p95 ms | p99 ms | max ms | Workers | PCM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| smoke-I-browser-64 | 301 | 0 | 0 | 0 | 8.8 | 10.9 | 19.6 | 28.1 | 4 | exact |
| smoke-I-desktop-64 | 302 | 0 | 0 | 0 | 9.1 | 10.9 | 20.5 | 28.9 | 4 | exact |
| smoke-W-browser-64 | 301 | 0 | 0 | 0 | 1.6 | 2 | 2.5 | 2.6 | 0 | exact |
| smoke-W-desktop-64 | 303 | 0 | 0 | 0 | 1.7 | 2.2 | 2.8 | 5.2 | 0 | exact |
| smoke-M-browser-64 | 301 | 0 | 0 | 0 | 4.8 | 5.3 | 6.3 | 11.6 | 0 | exact |
| smoke-M-desktop-64 | 304 | 0 | 0 | 0 | 4.9 | 5.5 | 6.2 | 11.5 | 0 | exact |
| smoke-R-browser-64 | 301 | 0 | 0 | 0 | 9 | 11.8 | 20 | 30.9 | 4 | exact |
| smoke-R-desktop-64 | 303 | 0 | 0 | 0 | 9.3 | 14 | 20.9 | 28.7 | 4 | exact |
| smoke-P-browser-64 | 300 | 0 | 0 | 0 | 9.7 | 21.3 | 26.9 | 31.8 | 0 | exact |
| smoke-P-desktop-64 | 304 | 1 | 0 | 0 | 10.1 | 32 | 40.4 | 43.6 | 0 | diverged |
| marker-I-browser-64 | 220 | 0 | 0 | 0 | 7.8 | 9 | 9.6 | 10.4 | 4 | exact |
| marker-I-desktop-64 | 221 | 0 | 0 | 0 | 8.4 | 9.3 | 10.6 | 11.1 | 4 | exact |
| marker-W-browser-64 | 220 | 0 | 0 | 0 | 1.5 | 1.8 | 2.4 | 2.4 | 0 | exact |
| marker-W-desktop-64 | 221 | 0 | 0 | 0 | 1.6 | 2 | 2.5 | 3.1 | 0 | exact |
| marker-M-browser-64 | 221 | 0 | 0 | 0 | 4.4 | 4.9 | 5.2 | 6.1 | 0 | exact |
| marker-M-desktop-64 | 221 | 0 | 0 | 0 | 4.5 | 5.1 | 5.5 | 6 | 0 | exact |
| marker-R-browser-64 | 220 | 0 | 0 | 0 | 8.1 | 8.8 | 9.4 | 9.9 | 4 | exact |
| marker-R-desktop-64 | 221 | 0 | 0 | 0 | 8.5 | 9.7 | 11 | 12 | 4 | exact |
| marker-P-browser-64 | 220 | 0 | 0 | 0 | 8.9 | 9.9 | 11 | 11.1 | 0 | exact |
| marker-P-desktop-64 | 221 | 0 | 0 | 0 | 9.2 | 10.5 | 11.5 | 11.9 | 0 | exact |
| smoke-I-browser-32 | 301 | 0 | 0 | 0 | 4.6 | 5 | 5.9 | 10.9 | 0 | exact |
| smoke-I-desktop-32 | 303 | 0 | 0 | 0 | 4.7 | 5.4 | 5.8 | 11.3 | 0 | exact |
| smoke-P-browser-32 | 301 | 0 | 0 | 0 | 3.8 | 4.2 | 4.8 | 10.7 | 4 | exact |
| smoke-P-desktop-32 | 304 | 0 | 0 | 0 | 3.9 | 4.4 | 4.9 | 9.7 | 4 | exact |
| smoke-R-browser-32 | 301 | 0 | 0 | 0 | 4.7 | 5.3 | 5.9 | 11 | 0 | exact |
| smoke-R-desktop-32 | 303 | 0 | 0 | 0 | 4.8 | 5.4 | 5.9 | 11.4 | 0 | exact |

## Unqualified evidence

- smoke-P-desktop-64 Legacy startup or release failed, scheduler, startup-pcm, startup-mix, startup-failure
- smoke-P-desktop-64 interval 12 has 9 negative writes. The first consumer quantum was 26.462 ms ahead at dispatch. The signed lead at last commit was -5.038 ms, with 1.501 ms uncertainty. Signed margins by lane are 23 (-128), 24 (-128), 25 (-128), 26 (-128), 27 (-256), 28 (-256), 29 (-256), 30 (-384), 31 (-384).

## Resource qualification by window

These figures concern attribution of measured process resources only. A complete graph can still have unqualified process windows. Conversely, a process window can qualify even when the audio is incomplete.

| Scope | Windows | Time | Strict | Reconciled | Memory | Main | Skew range as % of window | Reasons for withholding |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cold | 26 | 8 | 0 | 5 | 0 | 0 | 0.932 – 3.72 | clock or interval mismatch, membership changed, continuous memory unavailable, page clock or renderer attribution unavailable, thread membership unavailable, native helper mismatch, process CPU disagreement, inclusive CPU disagreement |
| mount | 26 | 25 | 3 | 24 | 3 | 3 | 0.251 – 1.145 | membership changed, continuous memory unavailable, page clock or renderer attribution unavailable, thread membership unavailable, clock or interval mismatch, process CPU disagreement, inclusive CPU disagreement |
| startup | 26 | 26 | 26 | 26 | 26 | 26 | 0.187 – 0.489 | none |
| steady | 26 | 26 | 26 | 26 | 26 | 26 | 0.359 – 0.779 | none |
| drain | 26 | 0 | 0 | 0 | 0 | 0 | 1.419 – 2.631 | clock or interval mismatch, continuous memory unavailable, page clock or renderer attribution unavailable, thread membership unavailable |
| full | 26 | 26 | 26 | 26 | 26 | 26 | 0.146 – 0.252 | none |
| playback | 26 | 26 | 26 | 26 | 26 | 26 | 0.125 – 0.211 | none |

Each marked diagnostic run uses the distinct lane score. The fixed-score failure at 64 involved forced frame-main execution on desktop. All nine writes were accepted after the first samples had already been consumed. The nine partial spans account exactly for 16 missing lane-quanta and 16 reported XRUNs. The launch still produced 48,000 steady frames. Its initial 96,000-frame digest differs from the direct DSP expectation. No replacement was attempted.

The resource clock guard requires summed boundary uncertainty no greater than 1% of the observed window. The short drain never met this guard. The complete Play-through-drain window qualified independently. The companion JSON retains each phase distribution, all unqualified resource windows and the exact causes. Full graph, startup, process and mixed-placement evidence remains in the per-attempt directories.
