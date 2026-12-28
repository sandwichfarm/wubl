// Collect the CLI's in-page processor checks and a second production Vite build
// driving DeviceHost directly. V8 reports separate ranges for each isolate.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'esbuild';
import { parseAstAsync } from 'vite';
import { browserCoverage, sourceCoverage, verifyEmbeddedMap } from './web-map.mjs';
import { digest } from './source-identity.mjs';
import { collectProcessor } from './web-processor.mjs';
import { collectLegacy } from './web-legacy.mjs';

function snapshots({ root, out, script, env }) {
  const directory = mkdtempSync(join(out, 'snapshots-'));
  try {
    const args = ['--import', import.meta.resolve('./web-cdp.mjs'), script];
    execFileSync(process.execPath, args, {
      cwd: root, stdio: 'inherit',
      env: { ...process.env, ...env, WUBL_V8_SNAPSHOTS: directory },
    });
    const values = readdirSync(directory).flatMap(name => JSON.parse(gunzipSync(readFileSync(join(directory, name)))));
    assert(values.length > 0, 'No browser coverage from ' + script);
    return values;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function flowProcessorCoverage({ root, out, sources, pins, directory }) {
  const samples = snapshots({
    root, out, script: 'tests/e2e/flow-processor.mjs',
    env: { WUBL_V8_REALMS: '1', WUBL_V8_PROCESSOR: '1', WUBL_ENGINES: 'chromium', WUBL_DIST: directory },
  });
  return collectProcessor({ root, out, sources, pins }, samples);
}

export async function flowHostCoverage({ root, out, sources }) {
  const directory = mkdtempSync(join(out, 'flow-host-'));
  try {
    const samples = snapshots({
      root, out, script: 'tests/e2e/flow-host.mjs',
      env: { WUBL_V8_REALMS: '1', WUBL_FLOW_HOST_BUNDLE: directory },
    });
    const assets = samples.filter(script => script.url.startsWith('http:'));
    for (const script of assets) assert(script.hash, 'Unknown host asset identity');
    const realms = Map.groupBy(assets, sample => sample.realm ?? 'page');
    const profiles = Array.from(realms, ([realm, result]) => ({ realm, result }));
    const maps = await browserCoverage({ directory, profiles, root, sources });
    const host = join(root, 'packages/host/src/');
    for (const realm of ['page', 'worker']) {
      const map = maps[realm];
      const executed = map.files().some(file => file.startsWith(host) && map.fileCoverageFor(file).toSummary().lines.covered);
      assert(executed, 'No mapped DeviceHost code ran in the ' + realm);
    }
    const legacy = await collectLegacy({ root, out, sources }, samples);
    return { maps: { flowHost: maps.page, flowWorker: maps.worker, legacyGuest: legacy.map }, identity: legacy.identity };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function* pageCallbacks(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'CallExpression' && node.callee.object?.name === 'page' && node.callee.property?.name === 'evaluate') {
    const callback = node.arguments[0];
    assert.equal(callback.type, 'ArrowFunctionExpression', 'Expected a direct page.evaluate callback');
    yield callback;
  }
  for (const child of Object.values(node)) yield* pageCallbacks(child);
}

// Playwright serializes each page.evaluate callback into its own anonymous
// Chromium script. Node counters cannot observe it. Match Chromium's digest
// to the exact stripped function, then restore its original source offsets.
export async function pageCallbackCoverage(file, samples) {
  const source = stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip' });
  const callbacks = [...pageCallbacks(await parseAstAsync(source))];
  assert(callbacks.length, 'No page.evaluate callbacks in ' + file);
  const map = createCoverageMap();
  for (const { start, end } of callbacks) {
    const code = source.slice(start, end);
    const hash = digest(code);
    const observed = samples.filter(script => script.hash === hash);
    assert(observed.length, 'Unobserved page.evaluate callback at offset ' + start);
    const prefix = source.slice(0, start).replace(/[^\r\n]/g, ' ');
    const located = structuredClone(observed);
    for (const { functions } of located) {
      for (const { ranges } of functions) {
        for (const range of ranges) {
          assert(range.startOffset >= 0 && range.endOffset <= code.length, 'Callback range outside observed script');
          range.startOffset += start;
          range.endOffset += start;
        }
      }
    }
    map.merge(await sourceCoverage(file, located, undefined, prefix + code));
  }
  return map;
}

// The conformance page is an inline IIFE without an asset URL. Rebuild with
// esbuild's external map and credit only exact matches from real Chromium.
export async function flowConformance({ root, out, sources }, nodeDirectory) {
  mkdirSync(nodeDirectory, { recursive: true });
  const samples = snapshots({
    root, out, script: 'tests/coverage/web-flow-clis.mjs',
    env: { WUBL_V8_INLINE: '1', NODE_V8_COVERAGE: nodeDirectory },
  });
  const entry = join(root, 'packages/conformance/src/flow-page.ts');
  const outfile = join(out, 'flow-page.js');
  const { outputFiles } = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'iife', target: 'es2022',
    legalComments: 'none', outfile, sourcemap: 'external',
  });
  const code = outputFiles.find(file => file.path === outfile).text;
  const sourceMap = JSON.parse(outputFiles.find(file => file.path === outfile + '.map').text);
  verifyEmbeddedMap({ root, sources }, { sourceMap, path: outfile });
  const sha256 = digest(code);
  const observed = samples.filter(script => script.hash === sha256);
  assert(observed.length, 'Chromium did not run the mapped conformance script');
  const counters = await sourceCoverage(outfile, observed, sourceMap, code);
  const map = await pageCallbackCoverage(join(root, 'packages/conformance/src/run.ts'), samples);
  for (const [file, value] of Object.entries(counters)) if (sources.has(file)) map.addFileCoverage(value);
  assert(map.fileCoverageFor(entry).toSummary().lines.covered, 'Unexecuted conformance page');
  return map;
}
