// Run from the repository root after pnpm devices, pnpm build:rust and pnpm build:native.
// pnpm coverage:web --journeys --base=origin/main includes the composed site,
// Studio journeys and bundled devices. --extended-journeys includes additional
// static and e2e-mode fixtures. Add --desktop for a matching packaged app.
// The timed Vitest project runs separately. The Vite output and Chromium profile are private.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { build } from 'vite';
import { desktopCoverage } from './web-desktop.mjs';
import { componentCoverage, guestCoverage, unminifiedGuests, verifyRegistries } from './web-guests.mjs';
import { collectJourneys, flowJourneys } from './web-journeys.mjs';
import { flowConformance, flowHostCoverage, flowProcessorCoverage } from './web-flow.mjs';
import { instrumentCoverage } from './web-instrument.mjs';
import { browserCoverage, nodeCoverage } from './web-map.mjs';
import { collectProfiles } from './web-profile.mjs';
import { checkPolicies, policyAsset } from './web-policy.mjs';
import { inventory, markdown, summary, uncoveredLines } from './web-report.mjs';
import { sourceIdentity, verifyIdentity } from './source-identity.mjs';
import { changedFiles } from './changed-files.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { values } = parseArgs({ options: {
  base: { type: 'string' }, flow: { type: 'boolean' },
  desktop: { type: 'boolean' }, 'desktop-only': { type: 'boolean' }, unpacked: { type: 'boolean' },
  journeys: { type: 'boolean' }, 'extended-journeys': { type: 'boolean' },
  'require-changes': { type: 'boolean' }, 'require-full': { type: 'boolean' },
} });
const desktopOnly = values['desktop-only'];
const extended = values['extended-journeys'] ?? false;
const flow = values.flow ?? false;
const journeys = extended || flow || values.journeys;
assert(!flow || !(extended || values.journeys || values['require-full']), 'Use --extended-journeys for full coverage');
assert(!(desktopOnly && journeys), 'Use --desktop to combine Chromium and Electron coverage');
const suite = flow ? 'flow' : extended ? 'extended' : journeys ? 'journeys' : desktopOnly ? 'desktop' : 'web';
const out = resolve(root, 'test-results/coverage', suite);
const base = values.base ?? process.env.SLOP_BASE ?? (flow ? 'origin/feat/rust-port' : 'origin/main');
const sources = inventory(root, base);
const host = new Set([...sources.sources].filter(file => /\.[cm]js$/.test(file)));
if (desktopOnly) sources.sources = host;
sources.identity = sourceIdentity(root, sources.sources);
const failures = [];

// Complete independent measurements even if a test failed. The report records the
// failed stage, and the final assertion keeps the command red.
function run(name, args, env = {}) {
  try {
    execFileSync(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: 'inherit' });
  } catch (error) {
    if (!Number.isInteger(error.status)) throw error;
    failures.push({ name, status: error.status });
  }
}

function unitTests() {
  const vitest = fileURLToPath(new URL('vitest.mjs', import.meta.resolve('vitest/package.json')));
  const directory = join(out, 'vitest');
  run('unit and features', [vitest, 'run', '--project=unit', '--project=features', '--maxWorkers=2', '--testTimeout=30000',
    '--no-fsModuleCache', '--coverage.enabled', '--coverage.provider=v8', '--coverage.reportOnFailure',
    '--coverage.include={packages,devices}/*/src/**/*.{ts,tsx}',
    '--coverage.include=apps/{studio,web}/src/**/*.{ts,tsx}',
    '--coverage.exclude=**/src/generated/**', '--coverage.reporter=json',
    '--coverage.reportsDirectory=' + directory]);
  return createCoverageMap(JSON.parse(readFileSync(join(directory, 'coverage-final.json'), 'utf8')));
}

async function nodeTests() {
  const directory = join(out, 'node-v8');
  const env = { NODE_V8_COVERAGE: directory, WUBL_TEST_CLOCK: '1', WUBL_TEST_HIDDEN: '1' };
  run('desktop', ['--test', '--test-concurrency=1', 'apps/desktop/test/*.test.*'], env);
  for (const file of host) if (file.endsWith('.mjs')) run(file, [file, '--help'], env);
  const files = new Set(host);
  if (!desktopOnly) {
    run('offline package CLIs', ['tests/coverage/web-clis.mjs'], env);
    for (const file of sources.sources) {
      const path = relative(root, file).split(sep).join('/');
      if (/^packages\/(cli|conformance|cvm|sdk)\/src\/.*\.ts$/.test(path)) files.add(file);
    }
  }
  const measured = {};
  if (extended || flow) measured.flowConformance = await flowConformance({ ...sources, out }, directory);
  measured.node = await nodeCoverage(directory, files);
  rmSync(directory, { recursive: true, force: true });
  return measured;
}

async function buildBrowser(app, directory, plugins = []) {
  await build({
    root: join(root, 'apps', app),
    configLoader: 'native', plugins,
    build: { outDir: directory, emptyOutDir: true, sourcemap: 'hidden', minify: false },
  });
}

async function measureUnminified(released) {
  const { devices, plugin, verify } = await unminifiedGuests(root, released);
  const directory = join(out, 'guest-bundle');
  await buildBrowser('studio', directory, [plugin]);
  const policy = verify();
  const traces = await collectJourneys({
    root, directory, devices, sources: sources.sources, out: join(out, 'guest-logs'),
    diagnostic: true, names: ['web-modules', 'torus', 'controls-torus'],
  });
  const { map, measured, unmeasured } = await guestCoverage({
    root, devices, sources: sources.sources, profiles: traces.guests, minify: false,
  });
  rmSync(directory, { recursive: true, force: true });
  const runs = traces.results.map(run => {
    if (run.status !== 0) failures.push({ name: run.name, status: run.status, log: 'guest-logs/' + run.name + '.log' });
    return { ...run, name: 'unminified ' + run.name };
  });
  return { map, measured, unmeasured, runs, policy };
}

async function viewTests() {
  const { componentProfiles } = await import('../../tests/coverage/components.mjs');
  const directory = join(out, 'view-bundle');
  try {
    const profiles = await componentProfiles(root, directory);
    const maps = await browserCoverage({ directory, profiles, root, sources: sources.sources });
    return maps.browser;
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

async function journeyTests(directory) {
  const { BUNDLED_DEVICES: devices } = await import('../../apps/studio/src/generated/devices.ts');
  const { BUNDLED_DEVICE_PINS: pins } = await import('../../apps/studio/src/generated/device-pins.ts');
  const { BUNDLED_WASM: wasm, BUNDLED_WASM_PINS: wasmPins } = await import('../../apps/studio/src/generated/wasm-devices.ts');
  const artifacts = verifyRegistries({ devices, pins, wasm, wasmPins, root });
  const home = join(out, 'home-bundle');
  await buildBrowser('web', home);
  const traces = await collectJourneys({
    root, directory, home, out: join(out, 'logs'), devices, extended, sources: sources.sources,
    names: flow ? flowJourneys : undefined,
  });
  for (const { name, status } of traces.results) {
    if (status !== 0) failures.push({ name, status, log: 'logs/' + name + '.log' });
  }
  const guests = await guestCoverage({ root, devices, sources: sources.sources, profiles: traces.guests });
  const site = await browserCoverage({ directory: home, app: 'web', profiles: [traces.site], root, sources: sources.sources });
  rmSync(home, { recursive: true, force: true });
  const evidence = { artifacts, runs: traces.results, measured: guests.measured, unmeasured: guests.unmeasured };
  const maps = { guest: guests.map, homepage: site.browser };
  if (traces.fixtures) maps.fixtures = traces.fixtures;
  if (extended) maps.views = await viewTests();
  if (extended || flow) {
    const example = await instrumentCoverage(root);
    maps.quickjs = example.map;
    evidence.instrument = example.instrument;
    const { checkTorusLifecycle } = await import('../../tests/coverage/torus-lifecycle/check.mjs');
    const trace = await checkTorusLifecycle(root);
    maps.torusLifecycle = await componentCoverage({ root, sources: sources.sources, id: 'torus' }, trace);
    const host = await flowHostCoverage({ ...sources, out });
    Object.assign(maps, host.maps);
    evidence.legacy = host.identity;
    const processor = await flowProcessorCoverage({ ...sources, out, pins, directory });
    maps.processorWorker = processor.map;
    evidence.processor = processor.identity;
    const release = await policyAsset(root, devices, true);
    const { map, measured, unmeasured, runs, policy } = await measureUnminified(devices);
    checkPolicies(release.identity, policy, processor.identity);
    evidence.policy = release.identity;
    maps.unminifiedGuest = map;
    evidence.runs.push(...runs);
    evidence.unminified = { measured, unmeasured, policy };
  }
  return { profile: traces.profile, maps, evidence };
}

async function browserTests() {
  const directory = join(out, 'bundle');
  await buildBrowser('studio', directory);
  const { profiles, recording, chromium } = await collectProfiles(directory);
  const extra = journeys ? await journeyTests(directory) : null;
  if (extra) profiles.push(extra.profile);
  // An opt-in local replay can retain the Studio assets and profiles before
  // the temporary build goes away. Subscribers cannot edit the runner input.
  const diagnostics = channel('wubl.coverage.studio');
  if (diagnostics.hasSubscribers) diagnostics.publish({ directory, profiles: structuredClone(profiles) });
  const maps = await browserCoverage({ directory, profiles, root, sources: sources.sources });
  if (extra) Object.assign(maps, extra.maps);
  rmSync(directory, { recursive: true, force: true });
  return { maps, recording, chromium, journeys: extra?.evidence };
}

function typescript(unit) {
  // Match the pre-port TS inventory separately from the expanded TSX and component inventory.
  const map = createCoverageMap();
  for (const file of unit.files()) if (file.endsWith('.ts')) map.addFileCoverage(unit.fileCoverageFor(file));
  return { files: map.files().length, ...map.getCoverageSummary().toJSON() };
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
run('report accounting', ['--test', 'tests/coverage/web.test.mjs']);
const measured = await nodeTests();
const versions = { node: process.version };
if (desktopOnly || values.desktop) {
  const { map, version } = await desktopCoverage(out, host);
  measured.electron = map;
  versions.electron = version;
}
if (!desktopOnly) {
  measured.unit = unitTests();
  const { maps, chromium, recording, journeys } = await browserTests();
  Object.assign(measured, maps);
  Object.assign(versions, { chromium, recording, journeys, typescript: typescript(measured.unit) });
}
const current = inventory(root, sources.base);
const files = desktopOnly ? [...current.sources].filter(file => /\.[cm]js$/.test(file)) : current.sources;
verifyIdentity(sources.identity, root, files);
const report = summary(sources, measured);
const evidence = { ...versions, failures, ...report };
for (const [name, map] of Object.entries(measured)) {
  if (name === 'unit') continue; // Vitest already wrote coverage-final.json.
  writeFileSync(join(out, name + '.json'), JSON.stringify(map));
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(evidence, null, 2) + '\n');
writeFileSync(join(out, 'summary.md'), markdown(evidence));
writeFileSync(join(out, 'changed-files.md'), changedFiles(evidence));
console.table(report.lines);
console.table(Object.fromEntries(Object.entries(report.runners).map(([name, lane]) => [name, lane.all.lines])));
assert.deepEqual(failures, [], 'Tests failed during coverage collection');
assert.deepEqual(report.unmapped, [], 'Sources missing from coverage');
if (values['require-full'] || values['require-changes']) {
  const scope = desktopOnly ? 'desktop' : values.desktop ? 'all' : 'web';
  const onlyChanges = !values['require-full'];
  assert.deepEqual(uncoveredLines(report, scope, { onlyChanges }), [], 'Executable lines without coverage');
}
if (versions.journeys) assert.deepEqual(versions.journeys.unmeasured, [], 'Missing bundled guest traces');
if (versions.journeys?.unminified) assert.deepEqual(versions.journeys.unminified.unmeasured, [], 'Missing unminified guest traces');
for (const [name, lane] of Object.entries(report.runners)) {
  assert(lane.all.lines.covered > 0, 'No mapped executable lines for ' + name);
}
