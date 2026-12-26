import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { chromium } from 'playwright';
import { digest as fileDigest } from '../../../apps/desktop/asset-digest.mjs';
import { marker } from './stage-copy.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const ignored = new Set(['node_modules','.git','target','dist','.svelte-kit','.vite','coverage','test-results']);
const sourceRoots = [
  'pnpm-lock.yaml','pnpm-workspace.yaml','package.json','apps/studio/src','apps/desktop/src',
  'packages','devices','scripts','rust','flow-guests','vendor/flow.json','vendor/flow/web','vendor/flow/crates',
];

// Keep the default browser location and process topology. Crashpad may be
// reparented during startup, so the exact helper must also be identifiable.
export function browserIdentity(executable = chromium.executablePath()) {
  const contents = dirname(dirname(executable));
  const name = 'Google Chrome for Testing Framework';
  const versions = join(contents,'Frameworks',name+'.framework','Versions');
  const releases = readdirSync(versions).filter(id => /^\d+(?:\.\d+){3}$/.test(id));
  assert.equal(releases.length,1,'Expected one installed Chromium version');
  const version = releases[0], root = join(versions,version);
  const crashpad = join(root,'Helpers/chrome_crashpad_handler');
  for (const file of [executable,crashpad]) {
    assert.equal(realpathSync(file),file,'Unexpected executable alias');
    accessSync(file,constants.X_OK);
  }
  return {
    selection:'playwright-default', version, pathHash:digest(executable), helperPathHash:digest(crashpad),
    program:fileDigest(executable), framework:fileDigest(join(root,name)), crashpad:fileDigest(crashpad),
  };
}

function git(dir, args) {
  return execFileSync('git', ['--no-optional-locks','-C',dir,...args], {
    maxBuffer:128 * 1024 ** 2, stdio:['ignore','pipe','pipe'],
  });
}

// Hash the actual staged inputs as well as the checkout identity. Overlay
// builds intentionally lack .git, and generated files may be untracked.
function sourceTree(root) {
  const hash = createHash('sha256');
  let files = 0;
  function collect(name) {
    const path = join(root, name);
    const entries = readdirSync(path, {withFileTypes:true});
    for (const entry of entries.sort((a,b) => a.name < b.name ? -1 : 1)) {
      if (ignored.has(entry.name)) continue;
      const child = name + '/' + entry.name;
      if (entry.isDirectory()) collect(child);
      else if (entry.isFile()) add(child);
    }
  }
  function add(name) {
    hash.update(name).update('\0').update(digest(readFileSync(join(root, name))));
    files++;
  }
  for (const name of sourceRoots) {
    if (!existsSync(join(root, name))) continue;
    if (statSync(join(root, name)).isFile()) add(name);
    else collect(name);
  }
  return { files, sha256:hash.digest('hex') };
}

export function sourceProof(arm, build, run = git) {
  const { root, source = root, revision } = build;
  const commit = run(source, ['rev-parse','HEAD']).toString().trim();
  assert.equal(commit, revision, 'Checkout changed for ' + arm);
  const patch = run(source, ['diff','--no-ext-diff','--binary','HEAD','--']);
  const lock = path => digest(readFileSync(join(path, 'pnpm-lock.yaml')));
  const lockSha256 = lock(source);
  assert.equal(lock(root), lockSha256, 'Staged dependency lock changed for ' + arm);
  const staged = sourceTree(root);
  const pin = join(root,'vendor/flow.json');
  const vendor = existsSync(pin) ? JSON.parse(readFileSync(pin, 'utf8')).revision : null;
  if (arm === 'D') assert.equal(vendor, '71874992069f69f76759d7f5665f0b3f2ef11838', 'Retained FLOW pin changed');
  if (arm === 'I') assert.match(vendor, /^[a-f0-9]{40}$/, 'Missing selected FLOW pin');
  return { commit, vendor, lockSha256, staged, patchSha256:digest(patch), patchBytes:patch.length };
}

export function qualification(policy) {
  assert.equal(typeof policy?.workers, 'boolean', 'Record placement qualification explicitly');
  assert.ok(Array.isArray(policy.pins) && policy.pins.every(p => /^[a-f0-9]{64}$/.test(p)), 'Invalid worker pins');
  assert.equal(policy.pins.length, new Set(policy.pins).size, 'Duplicate worker pin');
  assert.equal(policy.pins.length > 0, policy.workers, 'Qualification and admitted pin list disagree');
  assert.ok(typeof policy.reason === 'string' && policy.reason.trim(), 'Missing qualification reason');
  return { workers:policy.workers, pins:policy.pins, reason:policy.reason };
}

// Keep the full overlay inventory in the public evidence. Hashes of the
// measured package are after local code signing, including the native helper.
export function stageProof(arm, root, entry) {
  const raw = readFileSync(join(root, marker));
  const stage = JSON.parse(raw);
  assert.equal(stage.phase, 'instrumented');
  assert.equal(stage.arm, arm);
  assert.equal(stage.revision, entry.revision);
  assert.equal(stage.vendor, entry.source.vendor);
  assert.equal(stage.original.lock, entry.source.lockSha256);
  assert.equal(stage.measured.buildHash, entry.browser.buildHash);
  if (entry.desktop) assert.deepEqual(stage.measured, entry.desktop);
  if (entry.plain) assert.equal(stage.plain.buildHash, entry.plain.buildHash);
  assert.equal(stage.helper.revision, entry.revision);
  assert.equal(stage.helper.signature, digest(JSON.stringify(stage.helper.patched)), 'Native observer signature changed');
  assert.match(stage.helper.sha256, /^[a-f0-9]{64}$/);
  assert.equal(stage.measured.helperHash, stage.helper.sha256, 'Signed helper differs from measured observer');
  assert.equal(stage.plain.helperHash, stage.original.audio, 'Plain helper changed');
  assert.equal(stage.plain.desktopHostHash, stage.measured.desktopHostHash, 'Desktop shell changed');
  assert.equal(stage.plain.runtimeSampleHash, stage.measured.runtimeSampleHash, 'Runtime changed on signing');
  assert.match(stage.runtime.program, /^[a-f0-9]{64}$/);
  assert.match(stage.runtime.framework, /^[a-f0-9]{64}$/);
  assert.ok(stage.overlay.length, 'Missing measured overlays');
  for (const { path, to } of stage.overlay) {
    assert.ok(normalize(path) === path && !/^(?:\.\.|\/)/.test(path));
    const file = join(root, path);
    assert.equal(existsSync(file) ? digest(readFileSync(file)) : null, to, 'Overlay changed at ' + path);
  }
  return { sha256:digest(raw), receipt:stage };
}
