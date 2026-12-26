# R2 release readback review

**The original prelaunch release assertion failed because file-only export omitted eight empty receipt directories.** Independent readback reproduced the error and the directory-only repair. The actual eight replacement sessions replayed without any repair. The candidate's fourth product failure remains in both copies.

## Why the first assertion failed

The private `trials` journal lists eight failures with `files: {}`, null raw digests and an existing directory per attempt. Each contains only the private `operator.log`. W8's `manifest.mjs` collects JSON and explicit failure sidecars, excluding that log. The frozen `release.mjs` copies the files named by the journal and makes directories only when writing a file. Copying the approved three payload files therefore leaves the eight directories absent. The release receipt verifies the file inventory independently of directory presence.

W8 `evidence.mjs` line 114 tests the receipt map. An empty object is truthy. In private, the empty inventory matches and `readRows` returns an empty list. The line 125 assertion then reports `Expected one raw record\n\n0 !== 1\n`. With no directory in the release tree, `manifest.mjs` line 19 instead raises `ENOENT: no such file or directory, scandir '<trial>'` after path normalization. `claims.mjs` line 120 fingerprints that diagnostic using the SHA-256 of its JSON string. `release.mjs` rejects the altered replay text.

The only JSON differences are `/rows/0/issueSha256` through `/rows/7/issueSha256`. They changed from `f8dd7d13bc783451c27dd4159126c2b3b653d0727c7cc8b19e551d663027b99c` to `65279c244ef7b859602d4a8547a13bfa6de92783a5075e1e57f526e8f1bcc89c`. The empty `failed-launches.json` is stdout from the aborted assertion. It contains no JSON. Preserve the failed assertion and its separate replay. Neither version has any eligible product measurement.

## Direct readbacks

| Tree | Release verification | Replayed summary SHA-256 |
| --- | --- | --- |
| `trials` | Original private | `c8d5997d81c3a19b4a7bdc4894df9db9a5a6a30e70a2a556bf61e1b71588ca44` |
| `failed-launches` | File receipts verified, eight diagnostic differences | `337381929bc6efe0363cdea904d757205e44abc5e083034ba097dbd6fb2dbeff` |
| `launch-readback` | Identical file receipts, exact replay | `c8d5997d81c3a19b4a7bdc4894df9db9a5a6a30e70a2a556bf61e1b71588ca44` |
| `instrument-replacement` | Original private | `d5a26c4d854e1fb8e29875e133ee6d0583841f162b9aae1ebc79a8a5f3673809` |
| `export-2` | File receipts verified, exact replay | `d5a26c4d854e1fb8e29875e133ee6d0583841f162b9aae1ebc79a8a5f3673809` |

I verified that all four files in `launch-readback` match `failed-launches` byte-for-byte, including the release receipt. Each additional directory is empty and named exactly by a sealed attempt. A file-only distribution loses those directories again. Include the restoration step for a fresh readback copy. Verify the journal and file manifest first. Only the eight exact failed prelaunch records with `files: {}`, null raw hash and a directory matching `^round-2-[1-4]-(before|after)$` may supply an empty directory. Never create marker files, synthesize measurements or rewrite the stored archive. Publish the instrument error and hash separately with local paths redacted. Raw logs remain private.

## Replacement and publication checks

I reran the frozen verifier and replay from the supplied local data. A separate Python reader checked the private and released inventories, original and released byte lengths and SHA-256 values, release receipts, native process subreceipts and the complete journal transformations. The original prelaunch export lists three payload files, 165,701 bytes. The replacement export lists 43 payload files, 2,679,649 bytes. Each excludes its own receipt. Every payload except the two journals is byte-identical to its respective private original. Replacing eight child PIDs with the nonnumeric label in each journal reproduced its released JSON exactly. Neither export matched the local path, email or numeric PID patterns checked.

The recovery ticket matches the preserved failure journal, all eight identical ESM errors and the recovery wrapper. Both runs use the same seal, plan, treatment manifests, eight recipes and job order. Each original maps to one replacement. Replacement jobs ran from 23:27:41.362 through 23:30:34.291 UTC on 2026-12-26. Elapsed time since the first failed launcher was 379.048 s, below the 900 s reserve and the absolute R2 deadline. Each attempt completed within its own 90 s limit. Preserve the recovery claim, wrapper and original failure record alongside the export because the new journal alone lacks this cross-run context.

`measurement.json`, `export-2.json`, `export-2-replay.json` and both direct measurement replays match exactly at 296,451 bytes. Independent readback confirmed the fourth candidate session reported 718,336 consumed steady frames, dirty startup and steady playback, and no eligible CPU-per-useful-second value. Both summaries retain three eligible pairs, null qualified median and a numerical verdict of `not-met`. No replacement of that product failure is permitted. This checks the recorded publication and replay, without a new launch or a separate source-code performance judgment.
