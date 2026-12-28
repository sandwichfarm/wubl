// Observe one identical Studio build on the Web and in the local silent desktop.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, cpSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { assets, digest } from '../../../apps/desktop/asset-digest.mjs';
import { runtimeIdentity } from './stage-runtime.mjs';
import { artifacts } from '../sweep/artifacts.mjs';
import { desktop, marker, resources, sourceIdentity } from './stage-copy.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const studio = 'apps/studio/dist';
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function command(cwd, binary, args) {
  const env = { ...process.env, CARGO_BUILD_JOBS:'4', CARGO_NET_OFFLINE:'true' };
  delete env.CARGO_TARGET_DIR;
  execFileSync(binary, args, { cwd, env, stdio:'inherit' });
}

export function inspectCopy(source, root) {
  assert.equal(realpathSync(root), resolve(root));
  assert.ok(!existsSync(join(root, '.git')), 'Never instrument a checkout');
  const identity = read(join(root, marker));
  assert.equal(identity.phase, 'copied');
  const expected = sourceIdentity(identity.arm, source);
  assert.deepEqual(identity, { ...expected, phase:'copied' });
  assert.equal(digest(join(root, 'pnpm-lock.yaml')), expected.original.lock);
  assert.equal(assets(join(root, studio)), expected.original.studio);
  assert.equal(digest(join(root, resources, 'wubl-audio')), expected.original.audio);
  for (const name of [resources, join(resources, 'app/studio'), studio, 'packages', marker]) {
    const path = resolve(root, name);
    assert.equal(realpathSync(path), path);
  }
  return expected;
}

function sourceFiles(root, path, entries) {
  for (const item of readdirSync(join(root, path), { withFileTypes:true })) {
    const name = join(path, item.name);
    if (item.isDirectory() && !['node_modules','target','dist','.git'].includes(item.name)) {
      sourceFiles(root, name, entries);
    } else if (item.isFile()) entries[name] = digest(join(root, name));
  }
  return entries;
}

function inventory(root) {
  const out = {};
  for (const name of ['apps/studio/src', 'packages', 'rust', 'vendor/flow/web/src']) {
    if (existsSync(join(root, name))) sourceFiles(root, name, out);
  }
  return out;
}

export function changes(before, after) {
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return paths.filter(path => before[path] !== after[path])
    .map(path => ({ path, from:before[path] ?? null, to:after[path] ?? null }));
}

async function observe(root, arm) {
  const { applyGraphOverlay } = await import('./capacity-overlay.mjs');
  const { applyWebOverlay } = await import('./web/overlay.mjs');
  const { applyRelayOverlay } = await import('./relay/overlay.mjs');
  await applyGraphOverlay(root);
  await applyWebOverlay(root);
  if (arm === 'I') await applyRelayOverlay(root);
}

export function checkHelper(native, identity) {
  const manifest = read(join(native, 'manifest.json'));
  assert.equal(manifest.revision, identity.revision);
  assert.equal(manifest.binary, 'wubl-audio');
  assert.equal(manifest.sha256, digest(join(native, 'wubl-audio')));
  for (const name of ['consumption.rs', 'overlay.mjs']) {
    const key = name.endsWith('.rs') ? 'observer' : 'overlay';
    assert.equal(manifest[key], digest(join(import.meta.dirname, 'native', name)));
  }
  return manifest;
}

function packageTrial(root, native) {
  const app = join(root, resources, 'app/studio');
  const helper = join(root, resources, 'wubl-audio');
  assert.ok(lstatSync(helper).isFile());
  const original = join(root, '.original-studio');
  assert.ok(!existsSync(original));
  renameSync(app, original);
  cpSync(join(root, studio), app, { recursive:true, errorOnExist:true, force:false });
  copyFileSync(join(native, 'wubl-audio'), helper);
  const bundle = join(root, desktop, 'wubl.app');
  command(root, 'codesign', ['--force', '--deep', '--sign', '-', bundle]);
  command(root, 'codesign', ['--verify', '--deep', '--strict', bundle]);
}

async function prepare(source, root, native) {
  const identity = inspectCopy(source, root);
  const before = inventory(root);
  assert.deepEqual(before, inventory(source), 'Staged application sources differ');
  const helper = checkHelper(native, identity);
  const build = () => command(root, 'pnpm', ['--filter', '@wubl/studio', 'build']);
  build();
  assert.equal(assets(join(root, studio)), identity.original.studio, 'Plain rebuild changed bytes');
  const plain = artifacts(join(root, studio), join(root, desktop));
  await observe(root, identity.arm);
  const overlay = changes(before, inventory(root));
  assert.ok(overlay.length, 'Instrumentation missing');
  if (identity.arm !== 'A') command(root, 'node', ['scripts/build-rust.mjs', '--only', 'worklet', '--locked']);
  build();
  packageTrial(root, native);
  const measured = artifacts(join(root, studio), join(root, desktop));
  assert.equal(measured.buildHash, measured.nativeBuildHash);
  assert.notEqual(plain.buildHash, measured.buildHash);
  assert.equal(plain.desktopHostHash, measured.desktopHostHash);
  assert.equal(plain.runtimeSampleHash, measured.runtimeSampleHash);
  assert.deepEqual(identity, sourceIdentity(identity.arm, source));
  const runtime = runtimeIdentity(join(root, desktop));
  assert.deepEqual(runtimeIdentity(join(source, desktop)), runtime);
  const receipt = { ...identity, phase:'instrumented', overlay, plain, measured, helper, runtime };
  write(join(root, marker), receipt);
  return receipt;
}

if (import.meta.main) {
  assert.equal(process.argv.length, 5, 'Pass original checkout, stage and instrumented helper folder');
  const [source, root, native] = process.argv.slice(2).map(path => resolve(path));
  console.log(JSON.stringify(await prepare(source, root, native)));
}
