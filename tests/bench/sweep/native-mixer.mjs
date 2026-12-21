// Compare identical simulated inputs, including irregular callback lengths.
// node tests/bench/sweep/native-mixer.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(),'wubl-mixer-'));
const fixture = readFileSync(new URL('./native-mixer.rs',import.meta.url),'utf8');

function build(root, arm) {
  const source = resolve(root,'apps/desktop/audio');
  const cwd = join(scratch,arm);
  for (const relative of ['src','Cargo.toml','Cargo.lock']) cpSync(join(source,relative),join(cwd,relative),{recursive:true});
  const path = join(cwd,'src/mixer.rs'), code = readFileSync(path,'utf8').trimEnd();
  assert.ok(code.endsWith('}') && code.includes('mod tests {') && code.includes('fn setup() -> Mixer'));
  writeFileSync(path,code.slice(0,-1)+fixture+'}\n');
  const args = ['test','--release','--locked','--no-run','--message-format=json-render-diagnostics'];
  const output = execFileSync('cargo',args,{cwd,encoding:'utf8',env:{...process.env,CARGO_TARGET_DIR:join(cwd,'target')}});
  const rows = output.trim().split('\n').map(line=>JSON.parse(line));
  const binary = rows.find(row=>row.profile?.test && row.executable)?.executable;
  assert.ok(binary,'Mixer test binary missing');
  return binary;
}

function run(binary) {
  const output = execFileSync(binary,['paired_mixer_fixture','--nocapture'],{encoding:'utf8'});
  const results = output.split('\n').filter(line=>line.startsWith('MIXFIXTURE ')).map(line=>{
    const [,rate,tracks,checksum,samples,callbacks,ns,p50,p99] = line.split(' ');
    return {rate:+rate,tracks:+tracks,checksum,samples:+samples,callbacks:+callbacks,ns:+ns,p50Ns:+p50,p99Ns:+p99};
  });
  assert.equal(results.length,15);
  return results;
}

try {
  assert.ok(process.argv[2],'Supply the baseline checkout');
  const baseline = build(process.argv[2],'baseline'), feature = build(process.argv[3] ?? '.','feature');
  const trials = Number(process.env.TRIALS ?? 7);
  assert.ok(Number.isSafeInteger(trials) && trials>0);
  for(let trial=1;trial<=trials;trial++) {
    const pair = trial%2 ? [run(baseline),run(feature)] : [run(feature),run(baseline)].reverse();
    pair[0].forEach((a,i)=>{
      const b=pair[1][i];
      const id=r=>[r.rate,r.tracks,r.checksum,r.samples,r.callbacks];
      assert.deepEqual(id(b),id(a),'Output or progress changed');
      console.log(JSON.stringify({trial,baseline:a,feature:b}));
    });
  }
} finally {
  rmSync(scratch,{recursive:true,force:true});
}
