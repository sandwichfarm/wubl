import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { bounded, processLink } from './process-link.mjs';
import { inclusive, parseNative } from './process-read.mjs';
import { terminal } from './process-lifetime.mjs';

const file = name => join(import.meta.dirname,name);

async function synthetic(dir) {
  const link = await processLink({dir, mode:'full', binary:'/usr/bin/python3'});
  const helper = spawn(file('process-launch.py'), ['-ISB',file('process-child.test.py')], {
    stdio:['ignore','ignore','inherit','pipe','pipe'], env:{...process.env,...link.env},
  });
  const result = once(helper,'exit');
  const input = createInterface({input:helper.stdio[3]})[Symbol.asyncIterator]();
  const ledger = [];
  try {
    const {pid,args} = await link.connect();
    assert.deepEqual(args,['-ISB',file('process-child.test.py')]);
    for (const name of ['opening','closing']) {
      const row = await bounded(input.next());
      ledger.push(JSON.parse(row.value));
      assert.deepEqual([...(await link.sample(name))],[[pid,1]]);
      helper.stdio[4].write('+');
    }
    assert.deepEqual(await bounded(result),[0,null]);
    assert.ok(await link.close());
  } catch (error) {
    await link.close();
    throw error;
  }
  return ledger;
}

function compare(data, ledger) {
  const [a,b] = ledger;
  assert.ok(b.nestedNs >= 20e6 && b.waitedNs >= b.nestedNs+5e6);
  const x = data.cuts.get('opening'), y = data.cuts.get('closing');
  const selfMs = (b.selfNs-a.selfNs)/1e6;
  const independentMs = selfMs + b.waitedNs/1e6;
  const observedMs = data.ms*(inclusive(y.rows)-inclusive(x.rows));
  const observedTicks = [2,3].map(i => y.rows.get(1)[i]-x.rows.get(1)[i]);
  const reportedTicks = b.waitedTicks.map((n,i) => n-a.waitedTicks[i]);
  const waitedMs = data.ms*(observedTicks[0]+observedTicks[1]);
  // A wait4 receipt and a libproc roll-up use different interfaces. Check each
  // exactly before testing the predeclared cross-clock bound.
  const rollupResidualMs = waitedMs-b.waitedNs/1e6;
  const inclusiveResidualMs = observedMs-independentMs;
  const taskMs = data.ms*(y.rows.get(1)[7]-x.rows.get(1)[7]);
  const thread = name => data.threads.get(name).rows[0];
  const threadMs = (thread('closing')[3]-thread('opening')[3])/1e6;
  const receipt = terminal({...data,outcome:{clean:true,linked:true}});
  assert.deepEqual(observedTicks,reportedTicks);
  assert.equal(b.childrenNs-a.childrenNs,b.waitedNs);
  assert.ok(Math.abs(inclusiveResidualMs) <= 2);
  assert.ok(Math.abs(rollupResidualMs) <= 2);
  assert.ok(observedMs-selfMs >= 24);
  assert.ok(receipt.ok, JSON.stringify(receipt));
  assert.ok(receipt.forks >= 1);
  assert.deepEqual(thread('opening').slice(0,3),[1,1,'main']);
  assert.deepEqual(thread('closing').slice(0,3),[1,1,'main']);
  assert.ok(Math.abs(threadMs-selfMs)<=2 && Math.abs(taskMs-selfMs)<=2);
  return {ledger,selfMs,taskMs,threadMs,independentMs,observedMs,waitedMs,
    observedTicks,reportedTicks,rollupResidualMs,inclusiveResidualMs,receipt};
}

if (process.platform === 'darwin') {
  test('Darwin ABI, event stream, error paths and line census', () => {
    execFileSync('/usr/bin/python3',['-ISB',file('process-darwin.test.py')]);
  });

  test('Darwin waits account for a short-lived child and grandchild missed by live endpoints', async () => {
    const dir = process.env.FLOW_CALIBRATION_DIR || mkdtempSync(join(tmpdir(),'wpr-proof-'));
    try {
      const ledger = await synthetic(dir);
      writeFileSync(join(dir,'ledger.json'),JSON.stringify(ledger)+'\n',{flag:'wx'});
      const raw = readFileSync(join(dir,'process/native.jsonl'),'utf8');
      const proof = compare(parseNative(raw.trim().split('\n').map(line => JSON.parse(line))), ledger);
      writeFileSync(join(dir,'comparison.json'),JSON.stringify(proof)+'\n',{flag:'wx'});
    } finally {
      if (!process.env.FLOW_CALIBRATION_DIR) rmSync(dir,{recursive:true,force:true});
    }
  });
}
