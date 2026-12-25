import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cpus, totalmem, release } from 'node:os';
import { artifacts } from '../sweep/artifacts.mjs';
import { artifactArm, revisions } from './plan.mjs';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function files(root) {
  return readdirSync(root, {recursive:true, withFileTypes:true})
    .filter(x => x.isFile()).map(x => join(x.parentPath, x.name)).sort();
}

// Cover the operator, three original scripts, shared measurement logic,
// desktop launcher and workload constants. Keep machine paths private.
export function harnessDigest() {
  const sources = ['acid-flow','flow-diagnostics','standalone','sweep']
    .flatMap(folder => files(join(repo, 'tests/bench', folder)))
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
  assert.deepEqual(Object.keys(builds).sort(), ['A','B','C','D']);
  const evidence = {};
  const hashes = new Set();
  for (const arm of ['A','B','C','D']) {
    const build = builds[arm];
    assert.match(build.revision, /^[a-f0-9]{40}$/, 'Full revision required for ' + arm);
    if (revisions[arm]) assert.equal(build.revision, revisions[arm], 'Wrong baseline ' + arm);
    for (const path of [build.dist, build.root ?? repo, build.desktop ?? repo]) assert.ok(isAbsolute(path));
    const entry = evidence[arm] = buildEvidence(build);
    if (!entry.browser) continue;
    assert.ok(!hashes.has(entry.browser.buildHash), 'Different releases point to the same dist');
    hashes.add(entry.browser.buildHash);
  }
  return evidence;
}

export function manifest(config) {
  const { builds } = readJson(config);
  const pkg = resolve(repo, 'node_modules/playwright/package.json');
  const runtime = {
    node:process.version, playwright:readJson(pkg).version,
    os:process.platform, release:release(), arch:process.arch,
    cpu:cpus()[0]?.model, cores:cpus().length, ram:totalmem(),
  };
  return {
    configDigest:sha(readFileSync(config)), harnessDigest:harnessDigest(),
    runtime, builds:inspectBuilds(builds),
  };
}

export function unavailable(job, evidence) {
  if (!job.arm) {
    if (job.kind === 'acid') return evidence.builds.D.unavailable.browser;
    return undefined; // The diagnostic controls report individual availability.
  }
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
  assert.ok(!row.failed, 'Sweep marked trial failed');
}

export function readRows(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

export function rawDigest(dir, kind) {
  const raw = join(dir,kind === 'diagnostics' ? 'diagnostics' : '', 'raw.jsonl');
  return existsSync(raw) ? sha(readFileSync(raw)) : null;
}
