# Public record safeguards

The standard [exporter](../../../../tests/bench/standalone/archive.mjs) replaces local paths and records each original and public size and SHA-256. A driver process ID supports recovery during collection. That local identifier remains in the stock attempt journal after a process exits. It has no role in the public analysis.

The additional offline tool removes only the `pid` field of closed attempts. It preserves all process aliases, lifetimes, timings, outcomes, missing positions, original sizes and original hashes. It recalculates affected public part hashes, file sizes and index receipts. Independent readback reconstructs each transformation from the unmodified stock archive. The private stock archive stays separate from the [public runs](../runs/).

## Inspect the transformation

The [checksums](SHA256SUMS) cover a gzip stream with SHA-256 `a9681938b802c84ddc5391f6e2ecb6c34e688bfb83b5ca97cfe42ce824bac6c8`. Extract into an empty directory with Node 26 available. Inspect the sources and read the enclosed README. The synthetic checks use example identifiers and no live processes.

```sh
set -eu
d=$(mktemp -d)
cd docs/performance/flow/privacy
shasum -a 256 -c SHA256SUMS
cat privacy-*.part | tar -xz -C "$d"
cd "$d"
shasum -a 256 -c SHA256SUMS
node check.mjs
```

The scanner checks the literal public bytes before the operator regenerates reports. Its pattern checks supplement manual review. The [table replay](../replay/) uses a separate fresh directory.

## Review of the released archive

The [receipt](receipt.json) covers the removal of one driver identifier from each of 442 settled attempts. The other 3,091 files match the stock export exactly. The public index SHA-256 is `fd013b1441c3ff103c7ce725dd777ff92c942e9a61b8ff9b91d21d7e4cfb1dd6`. The two inner index parts and 3,306 payload parts reconstruct 3,092 files. The archive occupies 163,180,385 bytes including indexes.

The automated scan requested **24 manual checks**. All were reviewed.

| Flags | Disposition |
| ---: | --- |
| 13 | [Worklet binary captures](../web-gaps/) contain numeric observations and synthetic test audio. The replay verifies their layout and digests. |
| 4 | Apparent directory names were substrings of long base64 numeric columns. |
| 4 | The credential pattern matched single-letter arm tokens in the order, report and diagnostic records. The values were checked against the registered arms. |
| 2 | Network references were limited to locally bound test endpoints and the loopback exclusion. |
| 1 | Acid recorded the browser rule `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`. It blocks lookup outside the local fixture. |
