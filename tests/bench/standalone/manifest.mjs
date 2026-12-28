import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cpus, totalmem, release } from 'node:os';
import { artifacts } from '../sweep/artifacts.mjs';
import { artifactArm, revisions } from './plan.mjs';
import { browserIdentity, qualification, sourceProof, stageProof } from './provenance.mjs';
import { runtimeIdentity } from './stage-runtime.mjs';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function files(root, skip = []) {
  const paths = [];
  for (const entry of readdirSync(root, {withFileTypes:true})) {
    if (skip.includes(entry.name)) continue;
    const path = join(root,entry.name);
    if (entry.isFile()) paths.push(path);
    else if (entry.isDirectory()) paths.push(...files(path,skip));
  }
  return paths.sort();
}

// Cover the operator, three original scripts, shared measurement logic,
// desktop launcher and workload constants. Keep machine paths private.
export function harnessDigest() {
  const sources = ['acid-flow','flow-diagnostics','standalone','sweep']
    .flatMap(folder => files(join(repo, 'tests/bench', folder), ['target','node_modules']))
    .concat(files(join(repo,'flow-guests'), ['target','dist','tests','node_modules']))
    .filter(file => /(?:\.(mjs|cjs|js|ts|rs|py)|Cargo\.(toml|lock))$/.test(file))
    .filter(file => !file.endsWith('.test.mjs') && !/\/(target|node_modules)\//.test(file));
  for (const path of ['apps/desktop/test/session.mjs', 'apps/desktop/server.cjs',
    'apps/desktop/paths.mjs', 'packages/engine/src/mix.ts', 'pnpm-lock.yaml']) {
    sources.push(join(repo, path));
  }
  return sha(JSON.stringify(sources.map(file => [file.slice(repo.length), sha(readFileSync(file))])));
}

// Sum gzip per file. This is a static transfer estimate, separate from the
// bytes actually fetched at startup and the compiled guest byte counts.
function transfer(root) {
  const result = { files:0, bytes:0, gzipBytes:0, wasmBytes:0, wasmGzipBytes:0 };
  for (const file of files(root)) {
    const bytes = readFileSync(file);
    const gzipBytes = gzipSync(bytes, { level:9, mtime:0 }).length;
    result.files++;
    result.bytes += bytes.length;
    result.gzipBytes += gzipBytes;
    if (file.endsWith('.wasm')) {
      result.wasmBytes += bytes.length;
      result.wasmGzipBytes += gzipBytes;
    }
  }
  return result;
}

function buildEvidence({ revision, dist, desktop }) {
  const result = { revision, browser:null, desktop:null, unavailable:{} };
  try {
    assert.ok(dist, 'Missing Studio dist');
    const web = artifacts(dist, null);
    assert.ok(web.buildHash, 'Missing Studio dist');
    result.transfer = transfer(dist);
    result.browser = web;
  } catch (error) {
    result.unavailable.browser = error.message;
    result.unavailable.desktop = 'Studio build unavailable';
    return result;
  }
  try {
    assert.ok(desktop, 'No unpacked desktop build');
    const native = artifacts(dist, desktop);
    assert.equal(native.nativeBuildHash, result.browser.buildHash, 'Desktop and browser builds differ');
    for (const key of ['executableHash','runtimeSampleHash','desktopHostHash','helperHash']) {
      assert.ok(native[key], 'Missing desktop evidence for ' + key);
    }
    result.desktop = native;
  } catch (error) {
    result.unavailable.desktop = error.message;
  }
  return result;
}

export function inspectBuilds(builds) {
  assert.deepEqual(Object.keys(builds).sort(), ['A','B','C','D','I']);
  const evidence = {};
  const hashes = new Set();
  for (const arm of ['A','B','C','D','I']) {
    const build = builds[arm];
    assert.match(build.revision, /^[a-f0-9]{40}$/, 'Full revision required for ' + arm);
    if (revisions[arm]) assert.equal(build.revision, revisions[arm], 'Wrong baseline ' + arm);
    for (const path of [build.dist, build.source, build.root, build.desktop, build.plainDist]) {
      if (path !== undefined) assert.ok(isAbsolute(path));
    }
    const entry = evidence[arm] = buildEvidence(build);
    if (!entry.browser) continue;
    assert.ok(!hashes.has(entry.browser.buildHash), 'Different releases point to the same dist');
    hashes.add(entry.browser.buildHash);
    if (build.plainDist) {
      entry.plain = artifacts(build.plainDist, null);
      assert.ok(entry.plain.buildHash && entry.plain.buildHash !== entry.browser.buildHash,
        'The unobserved build must be a separate control');
    }
  }
  return evidence;
}

export function manifest(config, { identity=runtimeIdentity, proof=sourceProof, browser=browserIdentity } = {}) {
  const { builds, policy, deadlineUnixMs = null } = readJson(config);
  assert.ok(deadlineUnixMs === null || Number.isSafeInteger(deadlineUnixMs) && deadlineUnixMs > 0);
  const evidence = inspectBuilds(builds);
  let frozenRuntime;
  for (const [arm, entry] of Object.entries(evidence)) {
    if (!entry.browser) continue;
    assert.ok(builds[arm].root, 'Missing source root for ' + arm);
    entry.source = proof(arm, builds[arm]);
    entry.stage = stageProof(arm, builds[arm].root, entry);
    if (entry.desktop) {
      const observed = identity(builds[arm].desktop);
      assert.deepEqual(entry.stage.receipt.runtime, observed, 'Packaged runtime changed for ' + arm);
      frozenRuntime ??= observed;
      assert.deepEqual(observed, frozenRuntime, 'Different Electron host binaries');
    }
    if (arm === 'A' || arm === 'I') assert.ok(entry.plain, 'Missing uninstrumented control ' + arm);
  }
  const pkg = resolve(repo, 'node_modules/playwright/package.json');
  const runtime = {
    node:process.version, playwright:readJson(pkg).version,
    browser:Object.values(evidence).some(entry => entry.browser) ? browser() : null,
    os:process.platform, release:release(), arch:process.arch,
    cpu:cpus()[0]?.model, cores:cpus().length, ram:totalmem(),
  };
  return {
    configDigest:sha(readFileSync(config)), harnessDigest:harnessDigest(),
    runtime, builds:evidence, policy:qualification(policy), deadlineUnixMs,
  };
}

export function unavailable(job, evidence) {
  if (!job.arm) {
    if (job.kind === 'acid') {
      return ['A','D','I'].map(id => evidence.builds[id].unavailable.browser).find(Boolean);
    }
    return undefined; // The diagnostic controls report individual availability.
  }
  if (job.arm === 'P' && !evidence.policy.workers) return evidence.policy.reason;
  return evidence.builds[artifactArm(job.arm)].unavailable[job.target];
}

export function checkRaw(job, row, evidence) {
  assert.equal(row.arm, job.arm, 'Unexpected arm');
  assert.equal(row.trial, job.trial, 'Unexpected trial number');
  const expected = evidence.builds[artifactArm(job.arm)][job.target];
  assert.ok(expected, 'Missing build evidence');
  for (const [k,v] of Object.entries(expected)) assert.equal(row[k], v, 'Changed artifact ' + k);
  assert.equal(row.channel, job.target === 'desktop' ? 'electron-native' : 'chromium');
  assert.equal(row.driver, job.target === 'desktop' ? 'simulated' : 'muted-web');
  assert.ok(typeof row.version === 'string' && row.version);
  if (job.target === 'browser') assert.equal(row.version, evidence.runtime.browser.version, 'Chromium build changed');
  assert.equal(row.outputRate, 48000, 'Missing or mismatched output rate');
  assert.equal(row.outputChannels, 2, 'Missing or mismatched output channels');
}

export function readRows(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

export function rawDigest(dir, kind) {
  const raw = join(dir,kind === 'diagnostics' ? 'diagnostics' : '', 'raw.jsonl');
  return existsSync(raw) ? sha(readFileSync(raw)) : null;
}

export function receipts(dir) {
  const paths = files(dir).filter(path => /(?:\.jsonl?|\/web-failed\.bin\.gz)$/.test(path));
  return Object.fromEntries(paths.map(path => [relative(dir,path), sha(readFileSync(path))]));
}
