# Cross-checking the process totals

This check starts from the unpacked [application study](../). It independently enumerates the [registered positions](../registration/), associates recorded process lifetimes with each attempt, and checks every pair's numerator, denominator and reason for exclusion. The original operator's verdict stands even where some counters are usable.

## Reproduce the check

Set `W8` to an absolute path to a checkout of [acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4). Use the stock operator's verified extraction for `UNPACKED`. From this folder, run with Node 24 or later.

```sh
set -eu
shasum -a 256 -c SHA256SUMS
tool=$(mktemp -d)
cat reconciliation-*.part | tar -C "$tool" -xzf -
(cd "$tool" && shasum -a 256 -c SHA256SUMS)
node "$tool/check.mjs" --wubl "$W8" --scratch "$tool"
status=0
node "$tool/verify.mjs" --study "$UNPACKED" --wubl "$W8" --out "$tool/result" || status=$?
test "$status" -le 1
(cd "$tool/result" && shasum -a 256 -c SHA256SUMS)
printf 'Verifier exited %s\n' "$status"
```

The inner SHA256SUMS digest is `4e50354d6bb35d10cd5a9e98719aa9085fbc1fb92b39111d2c99a0c3f35ccc73`. The archive contains only the ten files listed there and the manifest. The program opens no browsers.

| Exit | Meaning |
| ---: | --- |
| 0 | All supplemental checks reconciled. A particular metric can still be unavailable. |
| 1 | Review the recorded omissions, denominators, interrupted attempts or incomplete observations in the output. |
| 2 | Evidence conflicts or unsupported input. Do not rely on partial tables. |

The checker reuses the release's process parser and independently reconstructs the schedule, coverage and arithmetic. It cannot detect events missed by every counter, certify that the machine was idle or establish a performance gain.
