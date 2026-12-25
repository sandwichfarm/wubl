import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { transform } from 'esbuild';
import { componentCoverage, digest, guestCoverage, unminifiedGuests, verifyRegistries } from '../../scripts/coverage/web-guests.mjs';
import { mergeSnapshots, torusArtifact } from '../../scripts/coverage/web-journeys.mjs';
import { sourceIdentity, verifyIdentity, verifyRevision } from '../../scripts/coverage/source-identity.mjs';
import { builtins } from '../../scripts/device-registry.ts';
import { browserCoverage, nodeCoverage } from '../../scripts/coverage/web-map.mjs';
import { pageCallbackCoverage } from '../../scripts/coverage/web-flow.mjs';
import { watchChildren } from '../../scripts/coverage/web-profile.mjs';
import { instrumentTemplate, readCounters, verifyTemplate } from '../../scripts/coverage/web-instrument.mjs';
import { changedFiles } from '../../scripts/coverage/changed-files.mjs';
import { changedLines, inventory, markdown, summary, uncoveredLines } from '../../scripts/coverage/web-report.mjs';

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'wubl report '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'build');
  mkdirSync(directory);
  return { root, directory, sources: new Set(), changes: new Map() };
}

test('line accounting includes additions but never deletion-only hunks', () => {
  const diff = ['@@ -1,2 +1,0 @@', '@@ -4 +2 @@ a function', '@@ -7,0 +6,3 @@'].join('\n');
  assert.deepEqual([...changedLines(diff)], [2, 6, 7, 8]);
});

test('QuickJS keeps exact template locations and rejects stale or incomplete records', () => {
  const file = 'apps/studio/src/agent/flow-instrument.ts';
  const text = readFileSync(file, 'utf8');
  const template = instrumentTemplate(text);
  const { identity, record, hash } = template;
  assert.equal(record.path, file);
  const first = record.statementMap[0].start;
  assert.equal(text.split('\n')[first.line - 1].slice(first.column), 'key = -1');
  assert.throws(() => instrumentTemplate(text.replace('key = -1', 'key = 1')), /exact template/);
  assert.throws(() => verifyTemplate(process.cwd(), { ...identity, source: digest('old') }), /instrument bytes/);
  const observed = { ...structuredClone(record), hash };
  assert.deepEqual(readCounters(template, observed), record);
  assert.throws(() => readCounters(template, { ...observed, hash: 'old' }), /coverage record/);
  assert.throws(() => readCounters(template, { ...observed, statementMap: {} }), /Changed QuickJS/);
  assert.throws(() => readCounters(template, { ...observed, f: {} }), /Missing or unexpected/);
  observed.s[0] = -1;
  assert.throws(() => readCounters(template, observed), /Invalid counter/);
  observed.s[0] = 0;
  observed.b[0].pop();
  assert.throws(() => readCounters(template, observed), /Missing or unexpected/);
});

test('the inventory handles modified and untracked code, generated bindings and removed files', t => {
  const { root } = fixture(t);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim();
  const folder = join(root, 'packages/example/src');
  const live = join(folder, 'active.ts');
  mkdirSync(join(folder, 'generated'), { recursive: true });
  writeFileSync(live, 'export const original = 123;\n');
  writeFileSync(join(folder, 'removed.ts'), 'export const removed = true;\n');
  git('init', '-q');
  git('add', 'packages');
  const head = git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit-tree', git('write-tree'), '-m', 'base');
  git('update-ref', 'HEAD', head);
  const original = sourceIdentity(root, [live]);
  const removed = sourceIdentity(root, [join(folder, 'removed.ts')]);
  writeFileSync(live, 'export const updated = 123;\n');
  writeFileSync(join(folder, 'generated/module.js'), 'export const generated = true;\n');
  const added = join(folder, 'screen.svelte');
  writeFileSync(added, '<p>new component</p>\n');
  rmSync(join(folder, 'removed.ts'));
  verifyRevision(root, head, [original, removed]);
  assert.throws(() => verifyRevision(root, head, [removed, sourceIdentity(root, [live])]), /Source differs/);
  assert.throws(() => verifyRevision(root, head, [sourceIdentity(root, [added])]), /Source missing/);
  const result = inventory(root, 'HEAD');
  assert.equal(result.base, head);
  assert.deepEqual(result.sources, new Set([live, added]));
  assert.equal(result.changes.get(added), 'new');
  assert.deepEqual([...result.changes.get(live)], [1]);
});

function range(url, code, count) {
  const ranges = [{ startOffset: 0, endOffset: code.length, count }];
  return { scriptId: '42', url, functions: [{ functionName: '', isBlockCoverage: true, ranges }] };
}

async function workerEvents() {
  const cdp = new EventEmitter(), profiles = [];
  function send(sessionId, message) {
    cdp.emit('Target.receivedMessageFromTarget', { sessionId, message: JSON.stringify(message) });
  }
  cdp.send = async (method, request) => {
    if (method === 'Target.sendMessageToTarget') send(request.sessionId, { id: JSON.parse(request.message).id });
  };
  const finish = await watchChildren(cdp, profiles);
  const [attach] = cdp.listeners('Target.attachedToTarget');
  for (const sessionId of ['first', 'second']) await attach({ sessionId, targetInfo: { type: 'worker' } });
  const url = 'http://127.0.0.1:8000/assets/worker.js';
  return {
    profiles, finish,
    parse: (id, hash) => send(id, { method: 'Debugger.scriptParsed', params: { scriptId: '42', url, hash } }),
    sample: (id, count) => send(id, { result: { result: [range(url, 'render()', count)] } }),
    detach: sessionId => cdp.emit('Target.detachedFromTarget', { sessionId }),
  };
}

test('a late script digest authenticates every queued delta only in its original worker', async () => {
  const { profiles, finish, parse, sample } = await workerEvents();
  sample('first', 1);
  sample('first', 2);
  parse('second', digest('other()'));
  sample('second', 3);
  await finish(false);
  assert.equal(profiles.length, 1);
  parse('first', digest('render()'));
  await finish();
  const hits = profiles.flatMap(profile => profile.result.map(item => [item.hash, item.functions[0].ranges[0].count]));
  assert.deepEqual(hits, [[digest('other()'), 3], [digest('render()'), 1], [digest('render()'), 2]]);
});

test('an unresolved worker identity fails on detach or at the last snapshot', async () => {
  for (const removed of [true, false]) {
    const { profiles, finish, detach, sample } = await workerEvents();
    sample('first', 1);
    if (removed) detach('first');
    await assert.rejects(finish(), error => {
      assert.match(error.errors[0].message, /Missing digest for worker script 42/);
      return true;
    });
    assert.deepEqual(profiles, []);
  }
});

test('Node uses the original TypeScript lines for called and uncalled CLI paths', async t => {
  const { root, directory } = fixture(t);
  const entry = join(root, 'exercise.ts');
  writeFileSync(entry, [
    'type Input = { name: string, count: number };',
    'function label(input: Input): string {',
    '  if (input.count > 0) return input.name;',
    '  return "unavailable";',
    '}',
    'label({ name: "Ångström", count: 4 });',
  ].join('\n'));
  execFileSync(process.execPath, [entry], { env: { ...process.env, NODE_V8_COVERAGE: directory } });
  const map = await nodeCoverage(directory, new Set([entry]));
  const lines = map.fileCoverageFor(entry).getLineCoverage();
  assert.equal(lines[1], undefined);
  assert.ok(lines[3] > 0);
  assert.equal(lines[4], 0);
  assert.ok(lines[6] > 0);
});

test('anonymous browser callbacks contribute only their own original lines', async t => {
  const { root } = fixture(t);
  const path = join(root, 'page.ts');
  const callback = 'value => {\n    return value * 2;\n  }';
  writeFileSync(path, [
    'const origin: string = "Å";',
    'function run(page) {',
    '  return page.evaluate(' + callback + ', 10);',
    '}',
  ].join('\n'));
  const sample = { ...range('', callback, 1), hash: digest(callback) };
  const result = await pageCallbackCoverage(path, [sample]);
  const hits = result.fileCoverageFor(path).getLineCoverage();
  assert.ok(hits[4] > 0);
  assert.equal(hits[1], undefined);
  assert.equal(hits[2], undefined);
  await assert.rejects(pageCallbackCoverage(path, [{ ...sample, hash: digest(callback + ' ') }]), /Unobserved/);
  sample.functions[0].ranges[0].endOffset++;
  await assert.rejects(pageCallbackCoverage(path, [sample]), /outside observed script/);
});

test('unimported host code counts as zero, missing sources are disclosed', async t => {
  const data = fixture(t);
  const loaded = join(data.root, 'loaded.cjs');
  const idle = join(data.root, 'idle.cjs');
  const code = 'const a = 1;\nmodule.exports = a;\n';
  for (const file of [loaded, idle]) {
    data.sources.add(file);
    writeFileSync(file, code);
  }
  writeFileSync(join(data.directory, 'run.json'), JSON.stringify({
    result: [range(pathToFileURL(loaded).href, code, 1), range('node:fs', code, 1)],
  }));
  const node = await nodeCoverage(data.directory, data.sources);
  data.sources.add(join(data.root, 'unknown.ts'));
  data.changes.set(loaded, 'new');
  data.changes.set(idle, new Set([1]));
  const report = summary(data, { node });
  assert.deepEqual(report.unmapped, ['unknown.ts']);
  assert.deepEqual(report.lines.all, { covered: 2, total: 4 });
  assert.deepEqual(report.lines.changedLines, { covered: 2, total: 3 });
  assert.deepEqual(report.files['idle.cjs'].missed, [1, 2]);
  assert.deepEqual(uncoveredLines(report, 'all'), ['idle.cjs 1, 2']);
  assert.deepEqual(uncoveredLines(report, 'all', { onlyChanges: true }), ['idle.cjs 1']);
  assert.deepEqual(report.runners.node.new.lines, { covered: 2, total: 2 });
  assert.deepEqual(report.runners.node.changed.lines, report.lines.all);
  const text = markdown({ ...report, failures: [{ name: 'node' }] });
  assert.match(text, /Test failures occurred/);
  assert.match(text, /2\/3 \(66.67%\)/);
  assert.match(text, /Unmapped files 1 of 3/);
});

test('the split jobs check every executable line exactly once, including unchanged files and CLI entry points', () => {
  const report = { files: {
    'apps/studio/src/audio.ts': { missed: [4], missedChanged: [] },
    'apps/desktop/main.cjs': { missed: [5, 12, 14], missedChanged: [12, 14] },
    'packages/cli/bin/main.mjs': { missed: [3], missedChanged: [3] },
    'devices/piano/src/device.ts': { missed: [101], missedChanged: [101] },
  } };
  const desktop = uncoveredLines(report, 'desktop');
  const web = uncoveredLines(report, 'web');
  const shared = ['packages/cli/bin/main.mjs 3', 'devices/piano/src/device.ts 101'];
  assert.deepEqual(desktop, ['apps/desktop/main.cjs 5, 12, 14']);
  assert.deepEqual(web, ['apps/studio/src/audio.ts 4', ...shared]);
  assert.deepEqual(uncoveredLines(report, 'all'), [web[0], ...desktop, ...shared]);
  assert.deepEqual(uncoveredLines(report, 'desktop', { onlyChanges: true }), ['apps/desktop/main.cjs 12, 14']);
  assert.deepEqual(uncoveredLines(report, 'web', { onlyChanges: true }), shared);
  assert.throws(() => uncoveredLines(report, 'invalid'), /Unknown coverage scope/);
});

async function emit(data, name) {
  const path = join(data.root, name + '.ts');
  const code = 'export const a: number = 1;\n';
  const built = await transform(code, { loader: 'ts', sourcefile: '../' + name + '.ts', sourcemap: 'external' });
  data.sources.add(path);
  writeFileSync(path, code);
  writeFileSync(join(data.directory, name + '.js'), built.code);
  writeFileSync(join(data.directory, name + '.js.map'), built.map);
  return built.code;
}

test('realm counters stay independent while shared source lines count once', async t => {
  const data = fixture(t);
  const code = await emit(data, 'active');
  await emit(data, 'lazy');
  const url = 'http://127.0.0.1/active.js';
  const profiles = [
    { realm: 'worker', result: [range(url, code, 0)] },
    { realm: 'page', result: [range(url, code, 1)] },
    { realm: 'page', result: [range(url, code, 2)] },
  ];
  const maps = await browserCoverage({ ...data, profiles });
  const result = summary(data, maps);
  assert.deepEqual(result.unmapped, []);
  assert.deepEqual(result.lines.all, { covered: 1, total: 2 });
  assert.deepEqual(result.runners.worker.all.lines, { covered: 0, total: 1 });
  assert.deepEqual(result.runners.page.all.lines, { covered: 1, total: 1 });
  assert.deepEqual(result.runners.browser.all.lines, result.lines.all);
  const file = maps.page.fileCoverageFor(join(data.root, 'active.ts'));
  assert.equal(file.getLineCoverage()[1], 3);
  assert.throws(() => summary(data, { unit: createCoverageMap([join(data.root, 'foreign.ts')]) }), /Unexpected coverage/);
});

test('rejects source maps from a different revision', async t => {
  const data = fixture(t);
  await emit(data, 'moved');
  writeFileSync(join(data.root, 'moved.ts'), 'export const changed = true;');
  await assert.rejects(browserCoverage({ ...data, profiles: [] }), /Stale source map/);
});

test('a different worker bundle cannot reuse the same URL or page counters', async t => {
  const data = fixture(t);
  const code = await emit(data, 'worker');
  const sample = range('http://127.0.0.1/worker.js', code, 1);
  const profiles = [{ realm: 'worker', result: [{ ...sample, hash: digest(code + ' ') }] }];
  await assert.rejects(browserCoverage({ ...data, profiles }), /differs.*worker/);
  profiles[0].result[0].hash = digest(code);
  const { page, worker } = await browserCoverage({ ...data, profiles });
  assert.equal(page.getCoverageSummary().lines.covered, 0);
  assert.equal(worker.getCoverageSummary().lines.covered, 1);
});

test('source fingerprints detect inserted files and edits between target runs', async t => {
  const data = fixture(t);
  const file = join(data.root, 'module.ts');
  writeFileSync(file, 'type Id = number;\nconst id: Id = 42;\n');
  data.sources.add(file);
  data.changes.set(file, 'new');
  data.identity = sourceIdentity(data.root, data.sources);
  const node = await nodeCoverage(data.directory, data.sources);
  const report = summary(data, { node });
  assert.deepEqual(report.files['module.ts'].unmappedChanges, [1]);
  assert.deepEqual(report.files['module.ts'].missedChanged, [2]);
  const table = changedFiles(report);
  assert.ok(table.includes('| new | 0/1 | 0/1 | 2 | 1 |'));
  assert(!table.includes(data.root));
  assert.equal(report.identity.files['module.ts'].lineCount, 2);
  verifyIdentity(data.identity, data.root, data.sources);
  await emit(data, 'extra');
  assert.throws(() => verifyIdentity(data.identity, data.root, data.sources), /extra\.ts/);
  data.identity = sourceIdentity(data.root, data.sources);
  writeFileSync(file, 'type Id = number;\nconst id: Id = 43;\n');
  assert.throws(() => verifyIdentity(data.identity, data.root, data.sources), /module\.ts/);
  data.sources.delete(file);
  assert.throws(() => verifyIdentity(data.identity, data.root, data.sources), /module\.ts/);
});

test('homepage maps use the homepage root even for paths shared with the studio', async t => {
  const data = fixture(t);
  const code = 'export const volume = 0.75;\n';
  for (const app of ['studio', 'web']) {
    const folder = join(data.root, 'apps', app, 'src');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'main.ts'), code);
    data.sources.add(join(folder, 'main.ts'));
  }
  const asset = await transform(code, { loader: 'ts', sourcefile: 'src/main.ts', sourcemap: 'external' });
  writeFileSync(join(data.directory, 'home.js'), asset.code);
  writeFileSync(join(data.directory, 'home.js.map'), asset.map);
  const profiles = [{ realm: 'page', result: [range('http://127.0.0.1/home.js', asset.code, 1)] }];
  const { browser } = await browserCoverage({ ...data, app: 'web', profiles });
  assert.deepEqual(browser.files(), [join(data.root, 'apps/web/src/main.ts')]);
  const report = summary(data, { homepage: browser });
  assert.deepEqual(report.unmapped, ['apps/studio/src/main.ts']);
  assert.deepEqual(report.areas['apps/web'].lines, { covered: 1, total: 1 });
  assert.equal(report.areas['apps/studio/src'].unmapped, 1);
  const runs = [{ name: 'site', status: 0, seconds: 17, scripts: 1 }, { name: 'agent', status: 1, seconds: 4, scripts: 0 }];
  const output = markdown({ ...report, failures: [runs[1]], journeys: { runs, measured: [], unmeasured: ['tone'] } });
  assert.match(output, /agent \| Failed \(1\)/);
  assert.match(output, /0 successful Studio journeys/);
  assert.match(output, /Missing guest traces for tone/);
});
test('only identical journey scripts share counters across preview ports', t => {
  const { root, directory } = fixture(t);
  const snapshots = join(root, 'v8');
  mkdirSync(snapshots);
  mkdirSync(join(directory, 'assets'));
  const code = 'const melody = "🎵";';
  writeFileSync(join(directory, 'assets/studio.js'), code);
  const data = { directory, snapshots, hashes: new Map(), collected: new Map(), guests: new Map() };
  const sample = port => ({ ...range('http://127.0.0.1:' + port + '/assets/studio.js', code, 1), hash: digest(code) });
  const guest = { ...range('about:srcdoc', code, 1), hash: digest(code) };
  const record = scripts => writeFileSync(join(snapshots, 'run.json.gz'), gzipSync(JSON.stringify(scripts)));
  record([sample(1001), sample(1002), guest]);
  assert.equal(mergeSnapshots(data), 1);
  assert.equal(data.collected.get('/assets/studio.js').functions[0].ranges[0].count, 2);
  assert.equal(data.guests.get(guest.hash).functions[0].ranges[0].count, 1);
  record([{ ...sample(1003), hash: digest(code + ' ') }]);
  assert.throws(() => mergeSnapshots(data), /differs from the built asset/);
});

test('a component trace must execute the named device using its own source map', async t => {
  const { root, directory, sources } = fixture(t);
  const source = join(root, 'devices/tone/src/panel.ts');
  mkdirSync(join(root, 'devices/tone/src'), { recursive: true });
  writeFileSync(source, 'export const display = true;');
  sources.add(source);
  const js = await transform('export const display = true;', {
    loader: 'ts', sourcefile: '../devices/tone/src/panel.ts', sourcemap: 'external',
  });
  const options = { root, id: 'tone', sources };
  const path = join(directory, 'panel.js');
  const trace = { path, code: js.code, sourceMap: JSON.parse(js.map), profile: range('http://localhost/panel.js', js.code, 1) };
  const result = await componentCoverage(options, trace);
  assert.deepEqual(result.files(), [source]);
  assert.equal(result.getCoverageSummary().lines.covered, 1);
  await assert.rejects(componentCoverage({ ...options, id: 'other' }, trace), /Missing source map/);
  await assert.rejects(componentCoverage(options, { ...trace, profile: null }), /No executed component code/);
  delete trace.sourceMap.sourcesContent;
  await assert.rejects(componentCoverage(options, trace), /Stale source map/);
});

test('unmounted guest source remains in the denominator and stale inline bytes fail', async t => {
  const data = fixture(t);
  const folder = join(data.root, 'devices', 'tone', 'src');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'main.ts');
  writeFileSync(file, 'globalThis.sounding = 1;\n');
  data.sources.add(file);
  const code = '(()=>{globalThis.sounding=1;})();\n';
  const device = { id: 'tone', html: '<script>' + code + '</script>' };
  const input = { ...data, devices: [device], profiles: new Map() };
  const idle = await guestCoverage(input);
  assert.deepEqual(idle.unmeasured, ['tone']);
  assert.equal(idle.map.getCoverageSummary().lines.total, 1);
  assert.equal(idle.map.getCoverageSummary().lines.covered, 0);
  input.profiles.set(digest(code), range('about:srcdoc', code, 0));
  assert.deepEqual((await guestCoverage(input)).unmeasured, ['tone']);
  input.profiles.set(digest(code), range('about:srcdoc', code, 1));
  const active = await guestCoverage(input);
  assert.deepEqual(active.measured, ['tone']);
  assert.equal(active.map.getCoverageSummary().lines.covered, 1);
  await assert.rejects(guestCoverage({ ...input, sources: new Set() }), /Missing source map/);
  device.html = '<script>other()</script>';
  await assert.rejects(guestCoverage(input), /changed device bytes/);
});

test('Torus in the sandbox matches its registry and its release bytes when published', () => {
  const html = '<script>play()</script>';
  const entry = { html, hash: digest(html) };
  assert.equal(torusArtifact(entry, Buffer.from(html)), html);
  assert.equal(torusArtifact(entry, null), html);
  assert.throws(() => torusArtifact(entry, Buffer.from('old artifact')), /differs/);
  assert.throws(() => torusArtifact({ ...entry, html: 'old bytes' }, null), /Invalid/);
});

test('diagnostic guests map their own exact samples and leave the release registry alone', async t => {
  const { root, sources } = fixture(t);
  const dir = join(root, 'devices/tone');
  const registry = join(root, 'apps/studio/src/generated/devices.ts');
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(root, 'apps/studio/src/generated'), { recursive: true });
  writeFileSync(registry, 'release');
  writeFileSync(join(dir, 'package.json'), '{}');
  const file = join(dir, 'src/main.ts');
  const source = 'const startingValue = 1;\nglobalThis.sounding = startingValue;\nglobalThis.playing = 2;\n';
  writeFileSync(file, source);
  sources.add(file);
  const { code: release } = await transform(source, { loader: 'ts', format: 'iife', minify: true });
  const binding = { protocol: 'flow', projection: 'iframe' };
  const { devices, plugin } = await unminifiedGuests(root, [{ ...binding, id: 'tone', hash: digest(release) }]);
  assert.equal(devices[0].protocol, binding.protocol);
  assert.equal(devices[0].projection, binding.projection);
  assert.equal(plugin.load(file), undefined);
  assert.equal(plugin.load(registry), 'export const BUNDLED_DEVICES = ' + JSON.stringify(devices) + ';');
  const pins = plugin.load(join(root, 'apps/studio/src/generated/device-pins.ts'));
  assert(pins.includes(devices[0].hash));
  assert(!pins.includes(digest(release)));
  assert.equal(plugin.load(join(root, 'apps/studio/src/generated/wasm-devices.ts')), undefined);
  assert.equal(readFileSync(registry, 'utf8'), 'release');
  const profiles = new Map([[digest(release), range('about:srcdoc', release, 1)]]);
  const input = { root, sources, devices, profiles, minify: false };
  assert.deepEqual((await guestCoverage(input)).unmeasured, ['tone']);
  const code = devices[0].html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.notEqual(code, release);
  profiles.set(digest(code), range('about:srcdoc', code, 1));
  const observed = await guestCoverage(input);
  assert.deepEqual(observed.measured, ['tone']);
  assert.equal(observed.map.getCoverageSummary().lines.covered, 3);
  await assert.rejects(guestCoverage({ ...input, minify: true }), /changed device bytes/);
});

test('independent pin sets and released bytes must match for both projections', t => {
  const { root } = fixture(t);
  const pins = {};
  const devices = builtins.map(id => {
    const dir = join(root, 'devices', id, 'dist');
    const html = '<title>' + id + '</title>';
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'device.html'), html);
    const hash = digest(html);
    pins[id] = hash;
    return { id, hash, html, protocol: 'flow', projection: 'iframe' };
  });
  const wasm = {}, wasmPins = {};
  const dist = join(root, 'flow-guests/dist');
  mkdirSync(dist, { recursive: true });
  for (const id of ['acid', 'fx-saturate']) {
    const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
    writeFileSync(join(dist, id + '.wasm'), bytes);
    wasmPins[id] = digest(bytes);
    wasm[id] = { hash: wasmPins[id], wasm: bytes };
  }
  const project = { root, devices, pins, wasm, wasmPins };
  assert.deepEqual(verifyRegistries(project), { iframe: pins, wasm: wasmPins });
  assert.throws(() => verifyRegistries({ ...project, devices: devices.slice(1) }), /bundled devices/);
  assert.throws(() => verifyRegistries({ ...project, pins: { ...pins, acid: wasmPins.acid } }), /iframe pin/);
  assert.throws(() => verifyRegistries({ ...project, wasmPins: { ...wasmPins, acid: pins.acid } }), /Wasm pin/);
  writeFileSync(join(dist, 'acid.wasm'), 'changed');
  assert.throws(() => verifyRegistries(project), /Wasm artifact/);
});
