// Compare identical simulated inputs, including irregular callback lengths.
// node tests/bench/sweep/native-mixer.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { revision, verifyReference } from '../../parity/reference.mjs';
import { copyAudioSource } from './audio-source.mjs';

const scratch = mkdtempSync(join(tmpdir(),'wubl-mixer-'));
const fixture = readFileSync(new URL('./native-mixer.rs',import.meta.url),'utf8');
const golden = new URL('../../parity/native-7023da4.json',import.meta.url);

function build(root, arm) {
  const source = resolve(root,'apps/desktop/audio');
  const cwd = copyAudioSource(source, join(scratch,arm));
  const path = join(cwd,'src/mixer.rs'), code = readFileSync(path,'utf8').trimEnd();
  assert.ok(code.endsWith('}') && code.includes('mod tests {') && code.includes('fn setup() -> Mixer'));
  writeFileSync(path,code.slice(0,-1)+fixture+'}\n');
  const args = ['test','--release','--locked','--no-run','--message-format=json-render-diagnostics'];
  const output = execFileSync('cargo',args,{cwd,encoding:'utf8',env:{...process.env,CARGO_TARGET_DIR:join(cwd,'target')}});
  const rows = output.trim().split('\n').map(line=>JSON.parse(line));
  const sharedMixer = rows.some(row=>row.reason === 'compiler-artifact' && row.target.name === 'wubl_mixer');
  assert.equal(sharedMixer, existsSync(resolve(cwd,'../../../rust/mixer/Cargo.toml')), 'Unexpected mixer crate');
  const binary = rows.find(row=>row.profile?.test && row.executable)?.executable;
  assert.ok(binary,'Mixer test binary missing');
  return { binary, sharedMixer };
}

function run({ binary, sharedMixer }) {
  const output = execFileSync(binary,['paired_mixer_fixture','--nocapture'],{encoding:'utf8'});
  const results = output.split('\n').filter(line=>line.startsWith('MIXFIXTURE ')).map(line=>{
    const [,rate,tracks,checksum,samples,callbacks,ns,p50,p99] = line.split(' ');
    return {rate:+rate,tracks:+tracks,checksum,samples:+samples,callbacks:+callbacks,sharedMixer,ns:+ns,p50Ns:+p50,p99Ns:+p99};
  });
  assert.equal(results.length,15);
  return results;
}

// Compare all sample bits and clock progress. Elapsed time is intentionally
// excluded from the reference and recorded only in paired measurements.
function output({ rate, tracks, checksum, samples, callbacks }) {
  return { rate, tracks, checksum, samples, callbacks };
}

function check(root) {
  const expected = JSON.parse(readFileSync(golden, 'utf8'));
  assert.equal(expected.revision, revision);
  const compiled = build(root, 'feature');
  assert.ok(compiled.sharedMixer, 'Expected the packaged mixer crate');
  const rows = run(compiled).map(output);
  assert.deepEqual(rows, expected.rows, 'Output or progress changed');
  console.log(JSON.stringify({ revision, cases: rows.length, sharedMixer: compiled.sharedMixer }));
}

function compare(before, after) {
  const baseline = build(before,'baseline'), feature = build(after,'feature');
  const trials = Number(process.env.TRIALS ?? 7);
  assert.ok(Number.isSafeInteger(trials) && trials>0);
  for(let trial=1;trial<=trials;trial++) {
    const pair = trial%2 ? [run(baseline),run(feature)] : [run(feature),run(baseline)].reverse();
    pair[0].forEach((a,i)=>{
      const b=pair[1][i];
      assert.deepEqual(output(b),output(a),'Output or progress changed');
      console.log(JSON.stringify({trial,baseline:a,feature:b}));
    });
  }
}

try {
  const [mode, root] = process.argv.slice(2);
  if (mode === '--check') check(root ?? '.');
  else if (mode === '--record' && root) {
    verifyReference(root);
    const rows = run(build(root, 'baseline')).map(output);
    console.log(JSON.stringify({ revision, rows }, null, 2));
  } else if (mode && !mode.startsWith('--')) compare(mode, root ?? '.');
  else throw Error('Supply --check or a baseline checkout');
} finally {
  rmSync(scratch,{recursive:true,force:true});
}
