import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { digest } from '../../scripts/coverage/source-identity.mjs';
import { guestScript, pageScripts } from '../../scripts/coverage/web-frame-targets.mjs';
import { mergeSnapshots } from '../../scripts/coverage/web-journeys.mjs';

const parent = {
  scriptId: '23', url: 'about:srcdoc', hash: digest('prelude()'),
  executionContextId: 7, executionContextAuxData: { isDefault: true, frameId: 'A' },
};
const child = {
  ...parent, scriptId: '24', url: '', hash: digest('device()'),
  stackTrace: { callFrames: [{ scriptId: parent.scriptId, url: parent.url }] },
};

function fixture() {
  const cdp = new EventEmitter();
  const describe = pageScripts(cdp);
  function record(script) {
    cdp.emit('Debugger.scriptParsed', script);
    const { scriptId, url } = script;
    return describe({ scriptId, url, functions: [] });
  }
  return { describe, record };
}

test('anonymous inline coverage retains both the script digest and its immediate iframe caller', t => {
  const { record, describe } = fixture();
  const wrapper = record(parent);
  const inner = record(child);
  assert.ok(guestScript(wrapper));
  assert.ok(guestScript(inner));
  assert.equal(inner.url, '');
  assert.equal(inner.hash, child.hash);
  assert.equal(inner.srcdocParent, parent.hash);
  assert.deepEqual(describe({ scriptId: '24', url: '', functions: [] }), inner);

  const directory = mkdtempSync(join(tmpdir(), 'wubl-frame-map-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const snapshots = join(directory, 'snapshots');
  mkdirSync(snapshots);
  mkdirSync(join(directory, 'assets'));
  writeFileSync(join(directory, 'assets/main.js'), 'main()');
  const asset = { url: 'http://localhost:5000/assets/main.js', hash: digest('main()'), functions: [] };
  writeFileSync(join(snapshots, 'trace.gz'), gzipSync(JSON.stringify([wrapper, inner, asset])));
  const guests = new Map();
  const count = mergeSnapshots({ directory, snapshots, guests, collected: new Map(), hashes: new Map() });
  assert.equal(count, 1);
  assert.deepEqual([...guests.keys()], [parent.hash, child.hash]);
  assert.equal(guests.get(child.hash).url, '');
});

test('unknown, foreign and indirect callers cannot supply anonymous guest coverage', () => {
  const { record } = fixture();
  assert.equal(guestScript(record(child)), false);
  record(parent);
  for (const fields of [
    { executionContextId: 8 }, { executionContextId: undefined }, { hasSourceURL: true },
    { executionContextAuxData: { isDefault: false, frameId: 'A' } },
    { executionContextAuxData: { isDefault: true, frameId: 'B' } },
    { executionContextAuxData: undefined }, { hash: undefined }, { hash: 'unverified' },
    { stackTrace: undefined }, { stackTrace: { callFrames: [] } }, { url: 'about:blank' },
    { stackTrace: { callFrames: [{ url: parent.url, scriptId: '25' }] } },
    { stackTrace: { callFrames: [{ url: '', scriptId: parent.scriptId }, ...child.stackTrace.callFrames] } },
  ]) assert.equal(guestScript(record({ ...child, ...fields })), false, JSON.stringify(fields));
});

test('the same script id on a different target or after reuse cannot resurrect the caller', () => {
  const first = fixture(), second = fixture();
  first.record(parent);
  assert.ok(guestScript(first.record(child)));
  assert.equal(guestScript(second.record(child)), false);
  for (const fields of [{ url: '' }, { hasSourceURL: true }, { hash: '' }]) {
    first.record(parent);
    first.record({ ...parent, ...fields });
    assert.equal(guestScript(first.record(child)), false);
  }
});
