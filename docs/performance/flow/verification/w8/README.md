# Release checks for the measured build

**All 73 local commands passed on [acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4).** The [Ubuntu browser incidents](../ubuntu-web/) are separate failures. The [command ledger](ledger.md) includes six failures in the 168 earlier commands so that the reader can follow each correction.

| Git revision | Local commands | Failures | What these checks establish |
| --- | ---: | ---: | --- |
| a92266a6 | 32 | 1 | Rust coverage harness loaded a second engine |
| 38d48ff0 | 58 | 3 | Active instrumentation worked. Two playback comparisons and the release declaration check failed |
| 839b9a04 | 58 | 1 | Original traces matched, five executable Rust lines remained unhit |
| 480db1fc | 20 | 1 | Native plus Wasm union complete, one Wasm line missed |
| acd831bf | 73 | 0 | Build, local desktop, Rust, Studio, browser journeys, declarations, comparisons and recovery checks completed |

See the [revision history](../) and [independent planner checks](../planner-review.md) for additional probes outside these command groups. The [earlier ledger](../w4/) covers the first two registered builds and standalone FLOW. Each source inventory was matched to the Git tree. The [gate report](../../coverage.md) separates lines by target.

## Verify the archive

Run these commands from this directory. The four pieces form one stream with SHA-256 `4e8e4842c9b9a0bf860e4c609bf1e499a703dab008a8c6eaedbf708e02a0d4ca`.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
cat verification-*.part | shasum -a 256
CHECKS=$(mktemp -d)
cat verification-*.part | tar -C "$CHECKS" -xzf -
(cd "$CHECKS" && shasum -a 256 -c SHA256SUMS)
cmp ledger.md "$CHECKS/ledger.md"
cmp ../../receipts.jsonl "$CHECKS/controls/project.jsonl"
```

The inner manifest covers 73 members. `commands.jsonl` records timestamps, commands, exit codes and original log hashes. `source/` binds the files to the recorded revisions. `previous/` preserves earlier audits and partial results. `controls/` records exact guest identities, graph and project replay and parity receipts. `faults/` retains the [forced recovery inputs and results](../recovery/). Build and test durations in the ledger are wall times, outside the application budget.

## Read the line counts

- `coverage/` contains the target summaries. `audit/` keeps independent checks on source ranges, added lines, generated wrappers, compressed assets and browser scripts.
- Across 783 paths the combined Studio and desktop collection reached 62,366 of 62,366 executable lines, including 3,977 of 3,977 added lines. Web owned 61,338 lines and the desktop adapter tests owned 1,028. Two shared launcher lines also appear in the separate desktop report.
- The Rust union reached 10,386 lines, including 728 added lines. Native reached 9,607 and the combined Wasm target reached 8,182. Both compiled guest targets covered 1,064 lines each. The asset generators covered 148 lines, including 98 additions. These scopes overlap.
- This is line coverage. The separate processor-worker observation reached all 16 Saturate DSP lines in each of four workers and 368 of 713 lines in the complete worker script. A worker alone does not execute every shared SDK path. Some conditional alternatives remained unobserved, including branches in `sidechain-order.ts` and `sidechain.ts`. See `audit/web-physical-w8.json` for the precise ranges.

The [Linux and Windows packages and Live boots](../../platform/) have their own receipts. The [local macOS package](../../desktop/w8/) used a simulated audio clock. None of these checks determines the paired CPU, throughput or latency outcomes.
