import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import { devicePolicies, processorOptions } from '@wubl/host/build';
import { builtins } from '../../scripts/device-registry.ts';
import { digest } from '../../scripts/coverage/source-identity.mjs';
import { checkPolicies, diagnosticRegistry, policyAsset } from '../../scripts/coverage/web-policy.mjs';

function documents(tag) {
  return builtins.map(id => {
    const html = tag + '-' + id;
    return { id, hash: digest(html), html, interactive: id === 'torus', role: id === 'fx-saturate' ? 'effect' : 'instrument' };
  });
}

async function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wubl-policies-')));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const devices = join(root, 'devices');
  const source = join(devices, 'fx-saturate/src/processor.ts');
  const policy = join(root, 'packages/host/src/generated/device-policies.ts');
  const generated = join(root, 'apps/studio/src/generated');
  for (const dir of [dirname(source), dirname(policy)]) mkdirSync(dir, { recursive: true });
  writeFileSync(source, 'const control = "drive"; globalThis.name = control;\n');
  const released = documents('release');
  const program = await build(processorOptions(devices));
  const content = devicePolicies(released, builtins, program.outputFiles[0]);
  writeFileSync(policy, content);
  return { root, released, policy, content, generated };
}

test('diagnostic documents, pins and dispatch are a single verified registry and cannot overwrite release bytes', async t => {
  const { root, released, generated, policy, content } = await fixture(t);
  const release = await policyAsset(root, released, true);
  const { devices, plugin, verify } = diagnosticRegistry(root, documents('diagnostic'));
  const registry = plugin.load(join(generated, 'devices.ts'));
  const pins = plugin.load(join(generated, 'device-pins.ts'));
  assert.throws(verify, /Incomplete diagnostic registry/);
  const dispatch = await plugin.load(policy);
  const identity = verify();
  assert.equal(digest(dispatch), identity.policy);
  for (const { id, hash } of devices) {
    for (const code of [registry, pins, dispatch]) assert(code.includes(hash));
    assert(dispatch.includes('"' + hash + '": "' + (id === 'torus' ? 'deferred' : 'guarded') + '"'));
    assert.equal(identity.documents[id], hash);
  }
  assert.equal(await plugin.load(policy), dispatch);
  assert.equal(readFileSync(policy, 'utf8'), content);
  const worker = { source: release.identity.processor, document: release.identity.document };
  checkPolicies(release.identity, identity, worker);
  assert.throws(() => checkPolicies(release.identity, release.identity, worker), /dispatch reused/);
  const reused = { ...identity, processor: worker.source };
  assert.throws(() => checkPolicies(release.identity, reused, worker), /processor reused/);
  const copied = { ...identity, documents: { ...identity.documents, acid: release.identity.documents.acid } };
  assert.throws(() => checkPolicies(release.identity, copied, worker), /Diagnostic reused acid/);
  assert.throws(() => checkPolicies(release.identity, identity, { ...worker, source: 'other' }), /differs/);
  assert.throws(() => checkPolicies(release.identity, identity, { ...worker, document: 'wrong' }), /different document/);
});

test('missing reviews, stale release dispatch and edited guest bytes fail closed', async t => {
  const { root, released, policy } = await fixture(t);
  const stale = diagnosticRegistry(root, released.slice(1));
  await assert.rejects(stale.plugin.load(policy), /Incomplete/);
  writeFileSync(policy, 'export const REVIEWED_DISPATCH = {};');
  await assert.rejects(policyAsset(root, released, true), /Release dispatch differs/);
  const changed = documents('edited');
  changed[0].html += ' ';
  await assert.rejects(diagnosticRegistry(root, changed).plugin.load(policy), /inconsistent/);
});
