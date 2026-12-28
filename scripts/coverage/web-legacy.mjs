// The archived document is still signed over its own bytes. V8 sees a host
// wrapper that installs the adapter first, then writes that original document.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'esbuild';
import { digest } from './source-identity.mjs';
import { sourceCoverage, verifyEmbeddedMap } from './web-map.mjs';
import { checkProgram, embeddedSample } from './web-processor.mjs';

const guest = 'packages/device/src/legacy-guest.ts';
const guard = 'packages/device/src/legacy-supervision-guard.ts';
const adapter = [guest, guard, 'packages/device/src/legacy-binding.ts', 'packages/device/src/legacy-render.ts'];
const trace = 'legacy-v8.json.gz';

export function legacyEntry(document, script) {
  assert(document?.html && digest(document.html) === document.hash, 'Historical document hash changed');
  assert.doesNotMatch(script, /<\/script/i, 'Escaping changed mapped legacy bytes');
  const prefix = '(()=>{const enter=Document.prototype.write.bind(document);\n';
  const suffix = '\n;enter(' + JSON.stringify(document.html).replaceAll('<', '\\u003c') + ')})()';
  const program = checkProgram(script, { code: prefix + script + suffix, offset: prefix.length });
  return { ...program, id: document.id, document: document.hash };
}

function matches(entry, sample) {
  return sample.url === 'about:srcdoc' && !sample.realm && !sample.activation && sample.hash === entry.hash;
}

export function legacySample(entry, samples) {
  const matching = samples.filter(sample => matches(entry, sample));
  assert(matching.length, 'Missing exact legacy iframe program for ' + entry.id);
  return embeddedSample(entry, matching);
}

export function verifyLegacyMap({ root, sources }, artifact) {
  const { path, sourceMap } = artifact;
  assert.equal(sourceMap.version, 3, 'Expected legacy source map v3');
  assert(!sourceMap.sourceRoot, 'Unexpected legacy source root');
  assert(sourceMap.mappings.length, 'Empty legacy source map');
  assert.equal(sourceMap.sources.length, sourceMap.sourcesContent?.length, 'Missing legacy sources');
  const files = new Set(sourceMap.sources.map(source => resolve(dirname(path), source)));
  assert.equal(files.size, sourceMap.sources.length, 'Repeated legacy source');
  for (const required of adapter) {
    const file = join(root, required);
    assert(sources.has(file) && files.has(file), 'Missing legacy source ' + required);
  }
  verifyEmbeddedMap({ root, sources }, artifact);
}

async function artifact(root) {
  const { legacyGuestOptions } = await import('../flow/legacy-guest.mjs');
  const { LEGACY_GUEST } = await import('../../packages/host/src/generated/legacy-guest.ts');
  const { LEGACY_DEVICES } = await import('../../apps/studio/src/generated/legacy-devices.ts');
  const options = legacyGuestOptions(root);
  const { outputFiles } = await build({ ...options, write: false, sourcemap: 'external' });
  const script = outputFiles.find(file => file.path.endsWith('.js'));
  const sourceMap = JSON.parse(outputFiles.find(file => file.path.endsWith('.js.map')).text);
  assert.equal(digest(script.contents), digest(LEGACY_GUEST), 'Regenerated legacy adapter differs from installed bytes');
  const { devices } = JSON.parse(readFileSync(join(root, 'apps/studio/legacy/manifest.json'), 'utf8'));
  const entries = ['acid', 'fx-saturate', 'torus'].map(id => {
    const entry = legacyEntry(LEGACY_DEVICES.find(device => device.id === id), script.text);
    assert.equal(entry.document, devices.find(device => device.id === id)?.hash, 'Unexpected archive entry ' + id);
    return entry;
  });
  return { path: script.path, code: script.text, sourceMap, entries };
}

function mappedDigest(root, map) {
  const rows = map.files().sort().map(file => {
    const { statementMap, fnMap, branchMap, s, f, b } = map.fileCoverageFor(file);
    return [relative(root, file), statementMap, fnMap, branchMap, s, f, b];
  });
  return digest(JSON.stringify(rows));
}

async function legacyCoverage({ root, sources, out }, samples, retain) {
  const program = await artifact(root);
  verifyLegacyMap({ root, sources }, program);
  const { code, path, sourceMap, entries } = program;
  const observed = samples.filter(sample => entries.some(entry => matches(entry, sample)));
  if (!retain) assert.equal(observed.length, samples.length, 'Unexpected program in legacy trace');
  const ranges = entries.map(entry => legacySample(entry, observed));
  const locations = await sourceCoverage(path, ranges, sourceMap, code);
  const map = createCoverageMap();
  for (const [file, data] of Object.entries(locations)) if (sources.has(file)) map.addFileCoverage(data);
  for (const required of adapter) {
    assert(map.fileCoverageFor(join(root, required)).toSummary().lines.covered, 'Unexecuted legacy code in ' + required);
  }
  const raw = JSON.stringify(observed);
  if (retain) writeFileSync(join(out, trace), gzipSync(raw));
  return { map, identity: {
    source: digest(code), records: observed.length, trace: digest(raw), entries, counters: mappedDigest(root, map),
  } };
}

export function collectLegacy(options, samples) {
  return legacyCoverage(options, samples, true);
}

export async function verifyLegacy(options, expected, recorded) {
  const raw = gunzipSync(readFileSync(join(options.out, trace)));
  const { identity } = await legacyCoverage(options, JSON.parse(raw), false);
  assert.deepEqual(identity, expected, 'Legacy coverage differs from recorded identity');
  assert.equal(mappedDigest(options.root, recorded), identity.counters, 'Legacy counters differ from browser trace');
}
