// Convert the actual V8 ranges, including zero-hit sources, with the same AST mapper as Vitest.
import { readFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { convert } from 'ast-v8-to-istanbul';
import { parseAstAsync } from 'vite';

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

function addSample(samples, file, sample) {
  if (!samples.has(file)) samples.set(file, []);
  samples.get(file).push(sample);
}

export async function sourceCoverage(file, samples, sourceMap, code = readFileSync(file, 'utf8')) {
  const ast = await parseAstAsync(code);
  const functions = mergeScriptCovs(samples)?.functions ?? [];
  const coverage = { url: pathToFileURL(file).href, functions };
  return convert({ ast, code, coverage, sourceMap });
}

export async function nodeCoverage(directory, sources, packaged = new Map()) {
  const samples = new Map();
  for (const json of readdirSync(directory).filter(name => name.endsWith('.json'))) {
    for (const sample of readJson(join(directory, json)).result) {
      if (!sample.url.startsWith('file:')) continue;
      const path = fileURLToPath(sample.url);
      const file = packaged.get(path) ?? path;
      if (sources.has(file)) addSample(samples, file, sample);
    }
  }
  const map = createCoverageMap();
  for (const file of sources) {
    // The CLIs run TypeScript directly in Node. Its strip mode preserves V8
    // offsets by replacing types with whitespace, without a transpiler map.
    const raw = readFileSync(file, 'utf8');
    const code = file.endsWith('.ts') ? stripTypeScriptTypes(raw, { mode: 'strip' }) : raw;
    map.merge(await sourceCoverage(file, samples.get(file) ?? [], undefined, code));
  }
  return map;
}

// Vite writes chunk maps relative to the output, and worker maps during its nested build.
// Match only the current repository's own source paths and verify the bytes before crediting them.
function resolveSources(asset, root, sources, app) {
  const map = readJson(asset + '.map');
  const bases = [dirname(asset), join(root, 'apps', app), root];
  map.sources = map.sources.map((path, i) => {
    const file = bases.map(base => resolve(base, path)).find(candidate => sources.has(candidate));
    if (!file) return path;
    if (map.sourcesContent?.[i] != null && map.sourcesContent[i] !== readFileSync(file, 'utf8')) {
      throw Error('Stale source map for ' + relative(root, file));
    }
    return file;
  });
  return map.sources.some(file => sources.has(file)) ? map : null;
}

function assetSamples(profiles, directory) {
  const samples = new Map();
  for (const { realm, result } of profiles) {
    for (const sample of result) {
      if (!sample.url.startsWith('http:')) continue;
      const path = new URL(sample.url).pathname;
      if (!path.endsWith('.js')) continue;
      const file = join(directory, path);
      if (!samples.has(file)) samples.set(file, new Map());
      addSample(samples.get(file), realm, sample);
    }
  }
  return samples;
}

function mergeSources(coverage, sources, targets) {
  for (const [file, data] of Object.entries(coverage)) {
    if (!sources.has(file)) continue;
    // Istanbul mutates a file's counters when merging another instance. Keep the
    // per-realm reports independent of the all-browser map.
    targets.forEach((map, i) => map.addFileCoverage(i ? structuredClone(data) : data));
  }
}

export async function browserCoverage({ directory, profiles, root, sources, app = 'studio' }) {
  const maps = { browser: createCoverageMap(), page: createCoverageMap(),
    worker: createCoverageMap(), worklet: createCoverageMap() };
  const samples = assetSamples(profiles, directory);
  const assets = readdirSync(directory, { recursive: true }).filter(name => name.endsWith('.js.map'));
  for (const name of assets) {
    const file = join(directory, name.slice(0, -4));
    const map = resolveSources(file, root, sources, app);
    if (!map) continue;
    const realms = samples.get(file);
    if (!realms) mergeSources(await sourceCoverage(file, [], map), sources, [maps.browser]);
    else for (const [realm, ranges] of realms) {
      mergeSources(await sourceCoverage(file, ranges, map), sources, [maps.browser, maps[realm]]);
    }
  }
  return maps;
}
