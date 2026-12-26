import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const workspace = resolve(import.meta.dirname, '..');
const adapter = realpathSync(resolve(workspace, 'device'));
const sdk = realpathSync(resolve(workspace, '../vendor/flow/crates/flow-guest'));

function packages(directory) {
  const metadata = execFileSync('cargo', [
    'metadata', '--format-version', '1', '--frozen', '--no-deps',
  ], { cwd: directory, encoding: 'utf8' });
  return JSON.parse(metadata).packages;
}

function checkDependency(owner, dependency) {
  // Cargo reports the package identity in name even for renamed and
  // target-dependent edges. A path-only check would miss registry aliases.
  const path = dependency.path && realpathSync(dependency.path);
  if (dependency.name === 'flow-guest' || path === sdk) {
    assert.equal(realpathSync(resolve(owner.manifest_path, '..')), adapter, 'FLOW belongs in the device package');
    assert.equal(path, sdk);
  }
  if (dependency.name === 'wubl-flow-device') assert.equal(path, adapter);
}

test('only the Wubl Rust device adapter imports the FLOW SDK, including test and build edges', () => {
  const examples = resolve(workspace, '../tests/bench/flow-diagnostics/guests');
  const crates = [...packages(workspace), ...packages(examples)];
  const binding = crates.find(c => c.name === 'wubl-flow-device');
  assert.ok(binding.dependencies.some(d => d.name === 'flow-guest' && d.kind === null));
  for (const owner of crates) {
    for (const dependency of owner.dependencies) checkDependency(owner, dependency);
    if (owner !== binding) {
      assert.ok(owner.dependencies.some(d => d.name === 'wubl-flow-device' && d.kind === null), owner.name);
    }
  }
  const dsp = crates.find(c => c.name === 'wubl-flow-acid');
  const aliases = [
    { name: 'flow-guest', rename: 'a_different_name' },
    { name: 'alias', path: sdk },
  ];
  for (const alias of aliases) {
    assert.throws(() => checkDependency(dsp, alias), /FLOW belongs in the device package/);
  }
});
