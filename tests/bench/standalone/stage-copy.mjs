// Clone an already built checkout. Never put observer code in a frozen control.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { assets, digest } from '../../../apps/desktop/asset-digest.mjs';
import { revisions } from './plan.mjs';

export const marker = '.flow-stage.json';
const checkout = (cwd, ...args) => execFileSync('git', args, { cwd, encoding:'utf8' }).trim();
export const desktop = 'apps/desktop/dist/bundles.noindex/wubl-darwin-arm64';
export const resources = join(desktop, 'wubl.app/Contents/Resources');

function copy(source, root, path) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive:true });
  // APFS copy-on-write. Preserve relative workspace links within this checkout.
  execFileSync('/bin/cp', ['-cRP', join(source, path), target]);
}

function copyInputs(source, root) {
  const inputs = [
    'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'node_modules',
    'devices', 'scripts', 'packages', 'patches', 'apps/studio', desktop,
    'apps/desktop/package.json', 'apps/desktop/test', 'apps/desktop/paths.mjs',
    'apps/desktop/server.cjs', 'apps/desktop/asset-digest.mjs',
    'tsconfig.json', 'tsconfig.base.json', 'tsconfig.node.json',
  ];
  for (const dir of ['rust', 'flow-guests', 'vendor/flow']) {
    const path = join(source, dir);
    if (!existsSync(path)) continue;
    assert.ok(!lstatSync(path).isSymbolicLink(), 'Use a pinned vendor checkout');
    for (const name of readdirSync(path)) {
      if (!['.git', 'target', 'coverage', 'docs', 'test-results'].includes(name)) inputs.push(join(dir, name));
    }
  }
  for (const path of [...inputs, 'vendor/flow.json']) {
    if (existsSync(join(source, path))) copy(source, root, path);
  }
}

function cleanRevision(source) {
  const head = checkout(source, 'rev-parse', 'HEAD');
  assert.match(head, /^[a-f0-9]{40}$/);
  assert.equal(checkout(source, 'status', '--porcelain'), '', 'Uncommitted source');
  return head;
}

export function sourceIdentity(arm, source) {
  assert.match(arm, /^[ABCDI]$/);
  const revision = cleanRevision(source);
  if (arm !== 'I') assert.equal(revision, revisions[arm]);
  const pin = join(source, 'vendor/flow.json');
  const vendor = existsSync(pin) ? JSON.parse(readFileSync(pin, 'utf8')).revision : null;
  if (vendor) assert.equal(cleanRevision(join(source, 'vendor/flow')), vendor);
  const plainDist = join(source, 'apps/studio/dist');
  const original = {
    studio:assets(plainDist),
    audio:digest(join(source, resources, 'wubl-audio')),
    lock:digest(join(source, 'pnpm-lock.yaml')),
  };
  assert.equal(assets(join(source, resources, 'app/studio')), original.studio, 'Original Web and packaged assets differ');
  return { arm, revision, vendor, original };
}

export function makeCopy(arm, source, root) {
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  const identity = sourceIdentity(arm, source);
  assert.equal(realpathSync(dirname(root)), resolve(dirname(root)), 'Choose a physical parent directory');
  assert.ok(relative(realpathSync(source), resolve(root)).startsWith('..' + sep), 'Choose a separate stage directory');
  mkdirSync(root);
  copyInputs(source, root);
  assert.equal(realpathSync(root), resolve(root), 'Choose a physical stage directory');
  assert.equal(assets(join(root, 'apps/studio/dist')), identity.original.studio);
  const receipt = { ...identity, phase:'copied' };
  writeFileSync(join(root, marker), JSON.stringify(receipt, null, 2) + '\n', { flag:'wx' });
  return receipt;
}

if (import.meta.main) {
  const [arm, checkoutRoot, target] = process.argv.slice(2);
  console.log(JSON.stringify(makeCopy(arm, resolve(checkoutRoot), resolve(target))));
}
