# Recheck the public application evidence

Each row preserves one position in the registered order. Only the attempted prefix represents launches. Any unstarted positions retain a missing-observation exclusion and cannot contribute values. `candidate` means K. `holdout` names *Where the River Widens*, the project originally withheld from the implementation team. There is one diagnostic input set per host and four scheduled sets per project and host. Match by project, host and trial against each control independently. Never borrow a missing pair from the other control, host, project or an earlier build.

From this directory choose an evidence folder for `D`. The following checks verify the ledger checksums, application CPU denominator, editor switch count, public pair eligibility flags and unrounded median percentages. They read saved numbers without launching a browser, a player or the trial operator.

```sh
D=prior
(cd "$D" && shasum -a 256 -c SHA256SUMS) &&
node --input-type=module - "$D" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const load = name => readFileSync(process.argv[2] + '/' + name, 'utf8')
const rows = name => load(name + '.jsonl').trim().split('\n').map(line => JSON.parse(line))
const id = JSON.parse(load('identity.json'))
const records = rows('observations')
const byId = new Map(records.map(row => [row.id, row]))
assert.equal(byId.size, records.length)
assert.equal(records.length, id.scheduled)
assert.ok(id.scheduled === 54 && Number.isInteger(id.attempted))
assert.ok(id.attempted >= 0 && id.attempted <= id.scheduled)
for (const row of records.slice(id.attempted)) {
  assert.equal(row.status, 'invalid')
  assert.match(row.exclusion, /^Missing scheduled observation/)
  assert.equal(row.values, null)
}
const median = xs => {
  xs.sort((a, b) => a - b)
  const n = xs.length
  return n ? (xs[Math.floor((n - 1) / 2)] + xs[Math.floor(n / 2)]) / 2 : null
}
for (const row of records) {
  if (row.editor && row.editorJsMs) {
    assert.equal(row.editorJsMs.length, row.editor.observed)
    assert.equal(row.editorJsMs.filter(x => x > 8).length, row.editor.jsOverBudget)
  }
  if (!row.values) continue
  assert.ok(row.accounting.reconciled && row.accounting.terminal && row.playbackVerified)
  assert.ok(row.status === 'valid' || row.status === 'application-failure' &&
    row.failures.length > 0 && row.failures.every(v => ['editor exceeded 8 ms', 'missed switches'].includes(v)))
  assert.equal(row.consumedFrames, row.scheduled)
  if (row.project !== 'input') {
    assert.equal(row.consumedFrames, 720000)
    assert.ok(row.exports.every(x => x.sha === row.wav && x.pcmSha256 === row.exportPcm))
  }
  assert.equal(row.values.totalCpuMs / (row.consumedFrames / 48000), row.values.cpuPerAudioSec)
}
for (const c of rows('pairs')) {
  for (const [key, subset] of [['matched', 'eligible'], ['measurementMatched', 'descriptive']]) {
    const delta = c.pairs.filter(p => p[key]).map(p => {
      const [old, next] = [p.before, p.after].map(id => byId.get(id))
      assert.equal(old.arm, c.control)
      assert.equal(next.arm, 'candidate')
      for (const row of [old, next]) {
        assert.deepEqual([row.target, row.project, row.trial], [c.target, c.project, p.trial])
        if (key === 'matched') assert.equal(row.status, 'valid')
      }
      assert.equal(old.wav, next.wav)
      const [a, b] = [old, next].map(r => r.values.cpuPerAudioSec)
      return 100 * (a - b) / a
    })
    assert.equal(delta.length, c[subset].n)
    assert.equal(delta.filter(x => x > 0).length, c[subset].favorable)
    assert.equal(median(delta), c[subset].gainPct)
    console.log(c.project, c.target, c.control, subset, c[subset])
  }
}
JS
```

## Interpretation

- `values` is absent or null for a run without a verified denominator. The CPU numerator covers the reconciled application process tree. Dividing by the delivered seconds retains worker cost. Strict, main-thread, footprint and resident values require their own complete observations. Unavailable data stay null.
- `matched` is the recorded qualified decision. `measurementMatched` also admits pairs whose sole failure was UI and whose playback and accounting were verified. The latter can describe an effect but cannot qualify the product. A single input set is diagnostic. A positive gain means the paired control consumed more CPU than K.
- The full operator also checks provenance, process intervals and clocks, native and browser output, graph counters, semantic layout, sample windows, hashes and error attribution. A successful ledger check cannot certify these underlying observations. The independent raw replay is separate.
- Compare dispatch p99 and the lower first percentile of headroom using each pair’s observed clock step. A full set requires a median gain of at least −1 tick and strictly fewer than half of pairs adverse. Missing pairs cannot pass. The 8 ms switch gate includes the first MIX. Use the full precision stored in the ledger.
- `identity.json` records SHA-256 digests of the original plan, freeze, seal and report. Each row includes the raw measurement digest where available. These public files intentionally omit local paths, private projects, executable bundles, process traces, credentials, audio data and identifying metadata. A full custody check needs the original private artifacts.

## Reconstruct the observer source

Use `D=integrated` instead of `D=prior` above for [the new pass](measured.md). The [registration](registration.md) and [machine-readable schedule](registration.json) identify the exact source, fixture, application builds, native helper, runtime samples and 54 positions. The independent measurement review compared the input and both controls to their original versions. The [operator series](operator-series.mbox) carries only the four observer commits. Nothing in that file ships with Studio.

The following source check runs from this directory in a Git clone containing Wubl #208 and its history. It uses a temporary index and scratch object directory. It does not check out either application, modify the working index or launch a measurement.

```sh
set -eu
source_tree=$(git rev-parse --path-format=absolute --git-common-dir)
series="$PWD/operator-series.mbox"
scratch=$(mktemp -d)
(
  git init --quiet --bare "$scratch/source.git"
  export GIT_DIR="$scratch/source.git"
  export GIT_INDEX_FILE="$scratch/temporary.index"
  export GIT_ALTERNATE_OBJECT_DIRECTORIES="$source_tree/objects"
  git show cac64895c5c5715786f154df98d1b1eedc503c88:docs/performance/flow/registration/freeze.json |
    shasum -a 256
  shasum -a 256 "$series"
  mkdir "$scratch/mail"
  git mailsplit --mboxrd -o"$scratch/mail" "$series"
  git read-tree 81748594207bc90dd94021ddac05911f2245bc6f
  for patch in "$scratch"/mail/*; do
    git apply --cached --whitespace=error-all "$patch"
    git write-tree
  done
  test "$(git write-tree)" = 4c898e09213752d53d930a5769491ee145c7db2a
)
```

The two SHA-256 values are `b044dac22186e2a9677a758d78ea33d24b9b22009729f913bc790f4d76aa96d2` and `7003fc419699aa00f395efb17ab5c63de32d0bcbbec53a854ef4aa594d67355d`. These identify the original application registration and the published patch series. Each row below gives the Git tree after one patch. The scratch directory contains the resulting objects for inspection.

| Observer commit | Reconstructed Git tree |
|---|---|
| `b088abeed3cb5cf6c2ffa34ac93706ecc4722ffd` | `56b83d602d3753c87fa2e5a9c0d9e1876ef1da6c` |
| `82e3734ed746c4d8d53acbb03ab4bf809bde8c67` | `3f34275a4f9eb7265e5daadc8bb079f8d993cb10` |
| `c83bd35427e63ddba21f8ad059a513de393f6830` | `0dbf4f33ac99b479d2123db836dbf783bf74a786` |
| `b77dae8a1fa111a5cab4be27c96337991637faf3` | `4c898e09213752d53d930a5769491ee145c7db2a` |

For each matched export pair, compute `100 × (K − control) / control` from the first and second product durations separately. A positive change means the export took longer. For dispatch, divide control p99 minus K p99 by the larger observed clock step. For headroom, divide K p01 minus control p01 by the mixer step of 128 frames. The unrounded pair samples, observed steps, adverse flags and medians are in [the paired ledger](integrated/pairs.jsonl). The [launch ledger](integrated/observations.jsonl) also preserves the two WAV and PCM identities, the raw editor times in slot order and the capture counters where supported.
