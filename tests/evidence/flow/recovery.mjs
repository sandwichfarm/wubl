// Functional fault checks run on an ordinary distribution. The timed matrix
// imports this same fixture with a separate graph observer in a staged build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const fixture = pathToFileURL(resolve('tests/bench/sweep/sink.mjs'));
const reference = 'a2aaafc53bdc99994d61428c369b7337bc111eb565cbe39fcef946fd10e1ff65';

function replaceOnce(source, from, to) {
  assert.equal(source.split(from).length, 2, 'Expected exactly one fixture site');
  return source.replace(from, to);
}

// Do not edit the registered operator or activate its staged observation hooks.
// Only select the two current project pins and require matching real handles.
// The measured onsets, fault injection, gap limit and all assertions stay intact.
function withCurrentPins(source) {
  assert.equal(createHash('sha256').update(source).digest('hex'), reference);
  const pinned = replaceOnce(source, "pin:standalone && ['D','I'].includes(row.arm)", 'pin:true');
  const bound = replaceOnce(pinned,
    "if (standalone) Object.assign(row, await layoutProof(page, { arm:row.arm, fixture:'input', count:2 }));",
    "row.initialBinding = await layoutProof(page, { arm:'I', fixture:'input', count:2 });");
  return replaceOnce(bound, '    row.offline = [await markedExport(session,1,exportScene)];', [
    "    row.recoveredBinding = await layoutProof(page, { arm:'I', fixture:'input', count:2 });",
    '    assert.deepEqual(row.recoveredBinding.placements, row.initialBinding.placements);',
    '    row.offline = [await markedExport(session,1,exportScene)];',
  ].join('\n'));
}

assert.equal(process.env.MODE, 'sink');
assert.equal(process.env.RECOVERY_MAX_GAP_MS, '250');
assert.notEqual(process.env.FLOW_MATRIX, '1');
assert.equal(process.env.SLOT, undefined);
const source = withCurrentPins(readFileSync(fixture, 'utf8'));
if (process.argv.includes('--check')) {
  console.log('Verified the frozen fault fixture and both pin checkpoints');
} else {
  let loaded = false;
  const hook = registerHooks({
    load(url, context, next) {
      if (url !== fixture.href) return next(url, context);
      assert.equal(loaded, false);
      loaded = true;
      return { shortCircuit:true, format:'module', source };
    },
  });
  try {
    await import(fixture.href);
    assert.ok(loaded);
  } finally { hook.deregister(); }
}
