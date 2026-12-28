# Read the historical records offline

Use a trusted checkout. From this directory run `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS`. The [checksums](SHA256SUMS) cover every other file here, including the small CSV extracts. The [comparison](runs/index.json), [admission](tuning/one/runs/index.json) and [codec](tuning/two/runs/index.json) indexes and gzip parts are the original public archive bytes. The [six bus captures](headroom/index.json) have a separate index.

## Verify the records

Paste the following into Bash or Zsh with Python 3.9 or later. It checks each index against its pinned SHA-256, reads the compressed parts in index order, verifies both lengths and hashes of the reconstructed files, then checks every selected raw file against its journal receipt. It neither executes archived code nor writes files.

```sh
read_flow_archive() {
  python3 -IBS - "$@" <<'PY'
from gzip import decompress
from hashlib import sha256
from pathlib import Path
import json
import sys

indexes = {
    "runs": "abe034bdf35a225e13b24172366fb9284f8318919b9f092aa1448c694ab927c3",
    "tuning/one/runs": "7b6db112b4c2c742422015c963069beaa9e1ca1186c6243ce7bf0c915cd0442a",
    "tuning/two/runs": "04fca9b9d7cd48f5a883dc2d430baaf98ff66c2f7faf222ad0363764a472c3ac",
    "headroom": "edd27db4c333d8b1ef58648435c1f9ab56d033dee51ba9fd32b9f9b5b3536f8d",
}

def checked(path, expected):
    value = path.read_bytes()
    if sha256(value).hexdigest() != expected:
        raise SystemExit(f"Checksum mismatch for {path}")
    return value

def verify(folder, expected):
    root = Path(folder)
    index = json.loads(checked(root / "index.json", expected))
    raw = {}
    journal = {}
    parts = size = rows = 0
    for entry in index["files"]:
        name = entry["name"]
        packed = b"".join(checked(root / part, h) for part, h in entry["parts"])
        data = decompress(packed)
        if len(data) != entry["bytes"] or sha256(data).hexdigest() != entry["sha256"]:
            raise SystemExit(f"Invalid record {name}")
        parts += len(entry["parts"])
        size += len(packed)
        if name.endswith("/raw.jsonl"):
            raw[name] = entry["sha256"]
            rows += len(data.splitlines())
        if name == "journal.json":
            journal = json.loads(data)
        if f"{folder}/{name}" == requested:
            matches.append(data)
    attempts = journal.get("attempts", [])
    for job in attempts:
        extra = "/diagnostics" if job["dir"] == "diagnostics" else ""
        name = job["dir"] + extra + "/raw.jsonl"
        if raw.pop(name, None) != job["rawSha256"]:
            raise SystemExit(f"Receipt mismatch for {name}")
    if raw or size != index["bytes"]:
        raise SystemExit(f"Inconsistent inventory for {folder}")
    print(folder, parts, len(index["files"]), len(attempts), rows, file=sys.stderr)

if len(sys.argv) > 2:
    raise SystemExit("Supply at most one logical record name")
requested = sys.argv[1] if len(sys.argv) == 2 else None
matches = []
for folder, digest in indexes.items():
    verify(folder, digest)
if requested is not None:
    if len(matches) != 1:
        raise SystemExit("Unknown or ambiguous record")
    sys.stdout.buffer.write(matches[0])
PY
}
read_flow_archive
```

The verified output on standard error lists the folder, gzip parts, logical files, selected jobs and JSONL rows.

```text
runs 306 257 248 357
tuning/one/runs 10 10 8 8
tuning/two/runs 10 10 8 8
headroom 6 6 0 0
```

The six bus captures are standalone JSON documents without operator jobs. A successful integrity check includes every recorded failure.

## Inspect one record

In the same shell, supply the index directory followed by the logical name in its `files` array. The selected bytes go to standard output only after all four archives verify.

```sh
read_flow_archive runs/journal.json | python3 -m json.tool
read_flow_archive runs/capacity-desktop-64-1-D/raw.jsonl | shasum -a 256
read_flow_archive runs/acid/raw.jsonl | wc -l
read_flow_archive runs/diagnostics/diagnostics/raw.jsonl | wc -l
read_flow_archive tuning/one/runs/journal.json | python3 -m json.tool
read_flow_archive headroom/frozen-final.json | python3 -m json.tool
```

The capacity record above has SHA-256 `5092b15a1e0711acbce4a0916c0b36dd6f462d660c3df9dcfbaabc4550fdf9b0`. Acid has 60 lines and diagnostics has 51. The [trial index](trial-status.csv) supplies the remaining 246 directory names. Append `/raw.jsonl` to a directory in its `dir` column. An example is `runs/workload-browser-1-D-launch/raw.jsonl`.

## Provenance and redaction

* Each index stores `originalSha256` and `originalBytes` for the source plus `sha256` and `bytes` for the public contents. The latter fields apply to the decoded file. Each pair in `parts` gives a compressed filename and its own SHA-256. A journal's attempt-level byte count has a different scope.
* All 277 source files in the first three archives were checked against their original hashes. The public versions replace local distribution and stack paths in 36 edit and startup files. Only the matching 36 raw hashes changed in the main journal. All other comparison and follow-up files are byte-identical to their source. All six auxiliary bus captures replace the local distribution path. Three also replace local paths in error stacks. No samples, measurements or receipts were rounded or dropped.
* Historical build records identify artifacts, runtime versions and the source revisions the operator was given. The operator did not prove that every working tree was clean. The archives retain process counters, synthetic fixture data, loopback error locations, public CI job URLs and machine conditions. Console logs, personal profiles and absolute workstation paths are excluded.
* The original `report.json` in each indexed archive is preserved for audit. Its historical gates and comparisons carry the [documented limitations](README.md#limits-on-interpretation). The offline reader checks data identity. It does not rerun timed jobs, validate the original analysis or authorize a performance conclusion.
