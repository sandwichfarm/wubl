import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../../../apps/desktop/asset-digest.mjs';
import { marker, sourceIdentity } from './stage-copy.mjs';
import { changes, checkHelper, inspectCopy } from './stage.mjs';

function scratch(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'stage-'));
  t.after(() => rmSync(root, { force:true, recursive:true }));
  return root;
}

test('the overlay inventory includes every add, change and deletion exactly once', () => {
  const before = { same:'x', old:'x', file:'a' };
  const after = { same:'x', added:'y', file:'b' };
  assert.deepEqual(changes(before, after), [
    { path:'added', from:null, to:'y' }, { path:'file', from:'a', to:'b' }, { path:'old', from:'x', to:null },
  ]);
});

test('reject unknown arms, instrumentation on a checkout and repeated application', t => {
  const root = scratch(t);
  assert.throws(() => sourceIdentity('E', root), { code:'ERR_ASSERTION' });
  writeFileSync(join(root, marker), JSON.stringify({ phase:'instrumented' }));
  assert.throws(() => inspectCopy(root, root), /copied/);
  mkdirSync(join(root, '.git'));
  assert.throws(() => inspectCopy(root, root), /checkout/);
});

test('native observer binds revision, actual helper, collector and instrumentation code', t => {
  const dir = scratch(t);
  const bytes = join(dir, 'wubl-audio');
  writeFileSync(bytes, 'helper fixture');
  const native = filename => digest(join(import.meta.dirname, 'native', filename));
  const evidence = {
    binary:'wubl-audio', sha256:digest(bytes), revision:'f'.repeat(40),
    observer:native('consumption.rs'), overlay:native('overlay.mjs'),
  };
  const save = obj => writeFileSync(join(dir, 'manifest.json'), JSON.stringify(obj));
  save(evidence);
  const identity = { revision:evidence.revision };
  assert.deepEqual(checkHelper(dir, identity), evidence);
  for (const field of Object.keys(evidence)) {
    save({ ...evidence, [field]:'altered' });
    assert.throws(() => checkHelper(dir, identity), /strictly equal/);
  }
  save(evidence);
  writeFileSync(bytes, 'another helper');
  assert.throws(() => checkHelper(dir, identity), /strictly equal/);
});
