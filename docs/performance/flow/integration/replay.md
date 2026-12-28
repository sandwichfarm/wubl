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
