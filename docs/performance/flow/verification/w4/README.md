# Qualification before the clock and routing corrections

[3b59dea8](https://github.com/sandwichfarm/wubl/commit/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571) is the second registered candidate. All **70 local commands** for this revision passed. The [Linux package](../../platform/w4-linux-headroom.json) then failed the adaptive scene on GitHub. Additional pressure controls exposed the [clock and ordering faults](https://github.com/sandwichfarm/wubl/issues/227) locally. This candidate consumed no positions in the matched matrix.

See the [command ledger](ledger.md) and [coverage by unique line](../../coverage-w4.md). The archive includes earlier attempts, both standalone SDK revisions, the initial observer and Torus failures, and two test-only supplements. Its 167 command records carry exit codes, wall times, source identifiers and raw log hashes. Test times do not measure transport or application speed. Machine-local build logs stay private.

## Verify the evidence

Run in this directory with an empty output directory. The combined gzip stream has SHA-256 `539d9646c1791c5b8c5e1985cb95beb157f3411c4fed17e9a867572643d92757`.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
cat verification-*.part | shasum -a 256
out=$(mktemp -d)
cat verification-*.part | tar -C "$out" -xzf -
(cd "$out" && shasum -a 256 -c SHA256SUMS)
cmp ledger.md "$out/ledger.md"
```

- `source/` contains full per-file SHA-256 inventories. Each recorded group had identical inventories before and after the commands. The packer compared every recorded blob to the indicated Git revision. `links/` records the test-only differences.
- `coverage/` contains the instrumented summaries, with per-file and target information. `audit/` holds physical line and artifact checks. Both Rust collections ran on 81748594. The W4 audit verifies their input identities remained unchanged. The Web collection counts two CLI launchers also exercised on desktop. The unique-line table removes this overlap.
- `controls/` includes parity against the previous engine and devices, asset and placement checks, worker coverage and routing counters. `faults/` retains JSONL from each of the 12 induced sink-failure controls, with absolute checkout prefixes replaced by `$WUBL_ROOT`. The [test adapter](../../../../../tests/evidence/flow/recovery.mjs) pins the two active module identities and checks them before and after recovery. Keep the unpinned legacy controls separate.

## Injected worker failure

One forced fault per row and event. These checks use the optional sink path and a muted output clock. They exercise reconnect behavior separately from the four JavaScript processor workers. The held-note check measures consecutive quiet 256-frame bins at 48 kHz with the existing 250 ms maximum. Each of the four recovered, and all eight separate note-on and note-off cases passed. The audio is interrupted during the forced fault.

| Host and selection | Longest quiet gap with held note | XRUN counter increase | Lost blocks |
| --- | ---: | ---: | ---: |
| Chromium, unpinned | 106.67 ms | 40 | 10 |
| Chromium, FLOW pins | 53.33 ms | 20 | 5 |
| Desktop, unpinned | 53.33 ms | 20 | 1 |
| Desktop, FLOW pins | 53.33 ms | 20 | 1 |

The earlier interrupted Web collection stopped after an unrelated desktop sign-in fallback timeout. The next collection lost the original Torus frame and ended without a complete summary. Both unsuccessful collections and both failed summary commands remain in the ledger. The [graphics investigation](../../torus/) retains the traces and distinguishes a later observer error from the original failure.
