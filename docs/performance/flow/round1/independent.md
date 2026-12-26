# Independent decision on the offline refill

**Retain R1 for the tested Web export.** All four scheduled pairs were eligible without replacement. All four beat W8 on second-export frame rate, clearing the required three. The median gain was **56.60%**, above the registered 5%. The evidence shows a memory cost. This decision covers one immediate-start, muted Chromium 159.0.8154.6 scene with 64 iframe devices and no processor workers.

## Independent readback

I used the frozen source, existing regression records and raw trial files. I did not rerun Studio. Each session completed 24 seconds of editing and returned two WAVs. All 16 records agree on 839,225 stereo frames at 48 kHz, the complete WAV and PCM digests, and no clipping. The archive retains the digests and checks. It omits the audio itself. All 24 application checks passed in each session. No observed XRUN, lost output or skipped block increased. Independent graph coverage was clean from start. The application startup field remained masked, and every session had one editor switch above 8 ms.

For equal frame counts I computed `100 × (beforeMs / afterMs − 1)` per warm pair. Gains were 57.18%, 59.14%, 56.02% and 54.49%. I independently reconstructed process CPU from native tick differences, editor main CPU from thread marks and simultaneous memory peaks from full and delta samples across all 16 export windows. Resource windows include checks and extend 9.22–12.08 ms beyond the measured product duration.

| Warm metric | Median paired difference | Median paired change |
| --- | ---: | ---: |
| WAV return | −1,554.05 ms | −36.14% |
| Process-tree CPU | −3,920.41 ms | −45.33% |
| Editor main CPU | −1,281.45 ms | −55.97% |
| Peak physical footprint | +52.80 MiB | +3.43% |
| Peak RSS | +76.34 MiB | +3.91% |

RSS rose in every pair. Peak minus opening RSS also increased in all four, by a median 44.72 MiB. The samples cannot establish a leak or identify an allocation site.

## Source and release checks

The [R1 change](https://github.com/sandwichfarm/wubl/commit/b5cc1af4ec6341ad7f51b3a151f5e18c24f3d7b0) uses the existing eight-block limit only for the refill wait. At pressure Studio waits until at most 25 actual positions remain, preserving the 33-position peak. Planner advancement, span eligibility, ownership, cancellation and final drain remain intact. The separated-reply regression fails on W8 and passes on R1. The focused record reports 230 passing tests. Independent width sums confirm 104,960 logical blocks in each probe and 91,510 → 23,540 sends. Those probes give no layer timings. Ungroupable graphs and partial terminal stalls still warrant separate qualification.

I verified the archive manifest and all 43 trial payloads. Redactions affect eight distribution paths, launcher identifiers and dependent hashes. Replacing only the affected digest references reproduces the public summary. Earlier original INC warm returns of 4,178.2–4,205.8 ms come from a different cohort. The unchanged W8 candidate itself changed ranges across cohorts. A matched INC gain, live performance and release eligibility remain separate questions.
