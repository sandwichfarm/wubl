// The production build and the unminified diagnostic build each need a
// complete, internally consistent registry. Otherwise current documents can
// silently select the archived transport during the diagnostic run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { normalizePath } from 'vite';
import { builtins, devicePins } from '../device-registry.ts';
import { digest } from './source-identity.mjs';

const hostPolicy = root => normalizePath(join(root, 'packages/host/src/generated/device-policies.ts'));

export async function policyAsset(root, devices, minify) {
  const { devicePolicies, processorOptions } = await import('@wubl/host/build');
  const { outputFiles } = await build(processorOptions(join(root, 'devices'), minify));
  const script = outputFiles[0];
  const source = devicePolicies(devices, builtins, script);
  const documents = Object.fromEntries(devices.map(({ id, hash }) => [id, hash]));
  const identity = {
    policy: digest(source), processor: digest(script.contents), documents,
    document: documents['fx-saturate'],
  };
  if (minify) {
    assert.equal(digest(readFileSync(hostPolicy(root))), identity.policy, 'Release dispatch differs from registry');
  }
  return { source, identity };
}

export function diagnosticRegistry(root, devices) {
  const generated = normalizePath(join(root, 'apps/studio/src/generated'));
  const loaded = new Set();
  let policy;
  let identity;
  const plugin = {
    name: 'unminified-guests', enforce: 'pre',
    load(id) {
      const path = normalizePath(id);
      if (path === generated + '/devices.ts') {
        loaded.add('documents');
        return 'export const BUNDLED_DEVICES = ' + JSON.stringify(devices) + ';';
      }
      if (path === generated + '/device-pins.ts') {
        loaded.add('pins');
        return devicePins(devices);
      }
      if (path === hostPolicy(root)) {
        policy ??= policyAsset(root, devices, false);
        return policy.then(asset => {
          identity = asset.identity;
          loaded.add('policy');
          return asset.source;
        });
      }
    },
  };
  function verify() {
    assert.deepEqual([...loaded].sort(), ['documents', 'pins', 'policy'], 'Incomplete diagnostic registry');
    return identity;
  }
  return { devices, plugin, verify };
}

export function checkPolicies(release, diagnostic, worker) {
  assert.equal(release.processor, worker.source, 'Observed worker differs from release policy');
  assert.equal(release.document, worker.document, 'Observed worker belongs to a different document');
  assert.notEqual(release.policy, diagnostic.policy, 'Diagnostic dispatch reused the release');
  assert.notEqual(release.processor, diagnostic.processor, 'Diagnostic processor reused the release');
  for (const id of builtins) {
    assert.notEqual(diagnostic.documents[id], release.documents[id], 'Diagnostic reused ' + id);
  }
}
