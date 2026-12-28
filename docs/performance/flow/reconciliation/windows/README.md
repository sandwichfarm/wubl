# W8 process and denominator reconciliation

**Supplemental result — review.** The base operator marked collection incomplete. This replay leaves every operator verdict unchanged.

Integrity conflicts — none.

Review flags — operator-incomplete (1), primary-resource-incomplete (395), operator-job-exclusion (187), unqualified-terminal (15), operator-accounting-issue (15), missing-window (19), missing-final-graph (23), incomplete-shared-phases (9), missing-runtime-identity (4), operator-subjob-exclusion (4), paired-session-caveat (9). Counts can overlap. A row flag can repeat for each member of an aggregate attempt.

## Registered positions and retained attempts

| Scope | Slots | Process required | Sealed | Replayed | Terminal OK | Prior 0 | Prior >0 | Prior unknown | Exact phases |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| application | 590 | 590 | 590 | 590 | 579 | 590 | 0 | 0 | 431/440 |
| diagnostic | 127 | 126 | 127 | 126 | 122 | 126 | 0 | 0 | 22/22 |

An incomplete main resource window is flagged for review. Cold and drain uncertainty and worker gaps remain explicit in the window counts and session refusals. An integrity pass does not imply a performance gain.

The base covers 717 positions. The planner needs no browser. The process denominator is 716. The latest allowed replacement remains in its registered slot. Retained interruptions, unbound receipts and follow-ups appear separately.

Each prior count comes from the launch census. Any nonzero value requires an exclusivity review even when the terminal receipt qualified. Missing counts remain unknown.

The four copied marks are Play, steady start, steady end and drain end. The check requires exact recorded page time and frame equality. Web uses the worklet frame and desktop uses the page frame. This check does not eliminate boundary uncertainty or align an OS sample to an individual audio frame.

| Host | Distinct known flag digests | Unavailable |
| --- | --- | --- |
| web | 2 | 0 |
| desktop | 1 | 0 |

## Process windows across the base

| Window | Expected | Missing | Caveat | T | C | S | M | D | R | W | P | H | G | V |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cold | 716 | 0 | 505 | 194 | 178 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| mount | 638 | 8 | 419 | 478 | 375 | 92 | 92 | 92 | 92 | 0 | 92 | 92 | 92 | 92 |
| startup | 470 | 8 | 401 | 462 | 440 | 381 | 381 | 381 | 381 | 163 | 378 | 378 | 378 | 378 |
| steady | 470 | 9 | 400 | 459 | 419 | 75 | 75 | 75 | 75 | 0 | 75 | 75 | 75 | 75 |
| drain | 470 | 9 | 400 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| full | 470 | 9 | 400 | 459 | 412 | 28 | 28 | 28 | 28 | 0 | 28 | 28 | 28 | 28 |
| playback | 470 | 9 | 400 | 460 | 412 | 28 | 28 | 28 | 28 | 0 | 28 | 28 | 28 | 28 |
| settled | 24 | 0 | 18 | 24 | 24 | 24 | 24 | 24 | 24 | 0 | 24 | 24 | 24 | 24 |
| export1 | 246 | 11 | 24 | 65 | 65 | 65 | 65 | 65 | 65 | 0 | 65 | 65 | 65 | 65 |
| export2 | 246 | 11 | 24 | 101 | 101 | 101 | 101 | 101 | 101 | 65 | 101 | 101 | 101 | 101 |
| batch | 150 | 0 | 0 | 40 | 40 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| live | 150 | 0 | 0 | 150 | 150 | 150 | 150 | 150 | 150 | 60 | 150 | 150 | 150 | 150 |
| profile | 30 | 0 | 30 | 30 | 26 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

T records the clock check. C and S record reconciled and strict CPU. M and D record main CPU and independent native corroboration. R and W record all renderers and worker attribution. P, H, G and V record footprint, resident memory, GPU footprint and virtual memory.

Each metric column counts available recorder values in its own scheduled population. Missing includes unwritten or unreadable windows. A caveat counts a present window with any session flag. The remainder after missing and available is present but unqualified for that metric. Per-host and per-workload details are in summary.json.

C covers the live tree, credited waits and enrolled detached handlers within the observed cut. S requires unchanged membership. M uses editor renderer ThreadTime. D adds a matched Darwin main clock. Main, workers and renderer totals overlap. A missing worker census or terminal receipt never becomes zero CPU.

P and H require strict, periodic observations. Physical footprint and resident memory sum simultaneous samples before computing the peak and trapezoidal mean. Shared pages can repeat in RSS. Peaks between scans can be missed. G covers the GPU role and V covers virtual address space. Neither substitutes for P.

Cold begins at the attached page. Driver and observer work, terminal wait4 and late detached-handler CPU have distinct coverage. A successful wait4 does not prove complete detached-handler lifetime CPU.

## Operator comparisons

Across 214 registered contrasts, 628 of 808 pair positions matched. The remaining 180 were excluded. The same launch can contribute to multiple contrasts. Counts across contrasts are descriptive only.

Operator exclusions — Missing or invalid trial (180).

| Contrast | Plan | Matched | Excluded | Clean | PCM | CPU/audio s | Main/audio s | CPU ms | Main ms | P peak | H peak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| capacity browser 16 AI | 4 | 4 | 0 | 4 | 4 | 4 | 0 | 4 | 0 | 0 | 0 |
| capacity browser 16 DI | 4 | 4 | 0 | 4 | 4 | 4 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 16 AI | 4 | 4 | 0 | 4 | 4 | 4 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 16 DI | 4 | 4 | 0 | 4 | 4 | 4 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 32 AI | 4 | 4 | 0 | 2 | 4 | 1 | 0 | 3 | 0 | 0 | 0 |
| capacity desktop 32 DI | 4 | 4 | 0 | 1 | 4 | 2 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 32 RI | 4 | 4 | 0 | 3 | 4 | 2 | 0 | 3 | 0 | 0 | 0 |
| capacity desktop 32 IP | 4 | 4 | 0 | 1 | 4 | 1 | 0 | 4 | 0 | 0 | 0 |
| capacity browser 32 AI | 4 | 4 | 0 | 4 | 4 | 2 | 0 | 2 | 0 | 0 | 0 |
| capacity browser 32 DI | 4 | 4 | 0 | 4 | 4 | 3 | 0 | 3 | 0 | 0 | 0 |
| capacity browser 32 RI | 4 | 4 | 0 | 4 | 4 | 2 | 0 | 2 | 0 | 0 | 0 |
| capacity browser 32 IP | 4 | 4 | 0 | 3 | 4 | 3 | 0 | 3 | 0 | 0 | 0 |
| capacity browser 64 AI | 4 | 4 | 0 | 3 | 3 | 1 | 0 | 1 | 0 | 0 | 0 |
| capacity browser 64 DI | 4 | 3 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| capacity browser 64 RI | 4 | 4 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 |
| capacity browser 64 PI | 4 | 4 | 0 | 3 | 3 | 1 | 0 | 1 | 0 | 0 | 0 |
| capacity desktop 64 AI | 4 | 4 | 0 | 3 | 4 | 3 | 0 | 3 | 0 | 0 | 0 |
| capacity desktop 64 DI | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 64 RI | 4 | 4 | 0 | 3 | 4 | 3 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 64 PI | 4 | 4 | 0 | 1 | 1 | 1 | 0 | 4 | 0 | 0 | 0 |
| capacity desktop 96 AI | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| capacity desktop 96 DI | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| capacity browser 96 AI | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| capacity browser 96 DI | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| workload browser 64 AI | 3 | 0 | 3 | 0 | 0 | – | – | 0 | 0 | 0 | 0 |
| workload desktop 64 AI | 3 | 3 | 0 | 0 | 3 | – | – | 2 | 0 | 0 | 0 |
| startup desktop 64 AI | 3 | 3 | 0 | 0 | 3 | – | – | 3 | 0 | 0 | 0 |
| startup browser 64 AI | 3 | 3 | 0 | 0 | 3 | – | – | 3 | 3 | 3 | 3 |
| input browser 2 lock AI | 3 | 2 | 1 | 2 | 2 | – | – | 2 | 2 | 2 | 2 |
| input desktop 2 lock AI | 3 | 2 | 1 | 2 | 2 | – | – | 2 | 2 | 2 | 2 |
| input desktop 2 adaptive AI | 3 | 2 | 1 | 2 | 2 | – | – | 2 | 2 | 2 | 2 |
| input browser 2 adaptive AI | 3 | 2 | 1 | 2 | 2 | – | – | 2 | 2 | 2 | 2 |
| sustained browser 64 AI | 4 | 4 | 0 | 4 | 4 | 1 | 0 | 1 | 0 | 0 | 0 |
| sustained browser 64 DI | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| sustained browser 64 AD | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 | 0 |
| sustained desktop 64 AI | 4 | 4 | 0 | 0 | 4 | 0 | 0 | 3 | 0 | 0 | 0 |
| sustained desktop 64 DI | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 | 0 |
| sustained desktop 64 AD | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 0 |

Numeric metric columns count pairs with finite values on both sides. A dash denotes an inapplicable audio-normalized metric. Clean playback and PCM are separate operator fields. A descriptive sample can survive a failed product gate. The supplemental check does not award speed, reliability or capacity claims.

## Aggregate controls

Acid reported 35 of 35 registered contrasts. Counts of finite paired changes across 210 positions were round (210), firstExport (210), export (210).

The diagnostics summary published 192 of 192 pair positions. It marked 160 comparable. The remaining records include 32 explicit exclusions and 0 absent comparisons.

These counts keep paired exports and diagnostic controls separate from the application CPU comparisons. See summary.json for individual Acid denominators, diagnostic exclusions and coverage by scope.

## Replay data

Source order SHA-256 `bf548b9cd40b0cfcd3e901baa8fd5025bd701c1f1e0f1778705275cd831e7fdb`. Input inventory SHA-256 `1bd9c19681c85f68c11dba05375116f7f1326afb6a4e10c7c865cbe3fe1da1bd`.

The session and comparison files are `sessions-01.jsonl`, `pairs-01.jsonl`. Each line is a separate JSON record. Integrity digests are in SHA256SUMS.

Read window masks in the metric order above. Each four-character phase string uses Y = exact, B = both absent, G = graph missing, P = process missing, F = frame mismatch, T = page time mismatch, X = both mismatched, D = wrong frame source, I = invalid value. In each comparison, n counts finite paired values. Unavailable groups metric names by missing matched trial numbers. Excluded trials appear separately.
