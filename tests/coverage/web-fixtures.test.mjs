import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { transform } from 'esbuild';
import { fixtureTarget, fixtureMap } from '../../scripts/coverage/web-fixtures.mjs';
import { digest } from '../../scripts/coverage/web-guests.mjs';
import { mergeSnapshots } from '../../scripts/coverage/web-journeys.mjs';
import { componentSample } from './components.mjs';

function workspace(t) {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'coverage-fixture-')));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const folder = name => join(sandbox, 'apps/studio/node_modules/.e2e-dist' + name, 'assets');
  return { sandbox, folder, groups: new Map(), guests: new Map() };
}

test('component profiles wait for every source and reject changed bytes or a missing entry', async t => {
  const { sandbox } = workspace(t);
  const entry = 'http://127.0.0.1/controls.js';
  const worker = 'http://127.0.0.1/engine.wasm';
  const files = new Map([[entry, join(sandbox, 'controls.js')], [worker, join(sandbox, 'engine.wasm')]]);
  const source = 'draw("音")';
  const binary = Buffer.from([0, 97, 115, 109, 255]);
  writeFileSync(files.get(entry), source);
  writeFileSync(files.get(worker), binary);
  const result = [entry, worker, 'about:blank'].map((url, index) => ({ url, scriptId: String(index), functions: [] }));
  const cdp = {
    async send(method, params) {
      if (method === 'Profiler.takePreciseCoverage') return { result };
      assert.equal(method, 'Debugger.getScriptSource');
      await new Promise(resolve => setImmediate(resolve));
      if (params.scriptId === '0') return { scriptSource: source };
      assert.equal(params.scriptId, '1');
      return { scriptSource: '', bytecode: binary.toString('base64') };
    },
  };
  assert.deepEqual(await componentSample(cdp, files, entry), { realm: 'page', result: result.slice(0, 2) });
  await assert.rejects(componentSample(cdp, files, 'missing.js'), /Missing browser component/);
  for (const [url, file] of files) {
    writeFileSync(file, 'stale');
    await assert.rejects(componentSample(cdp, files, entry), error => error.message.endsWith(url));
    writeFileSync(file, url === entry ? source : binary);
  }
});

test('reuses counters only for identical fixture code and maps', t => {
  const data = workspace(t);
  const target = name => fixtureTarget({ ...data, name });
  for (const name of ['profile', 'feed']) {
    const dir = data.folder('-' + name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.js'), 'play()');
    assert.throws(() => target(name), /Missing fixture source maps/);
    writeFileSync(join(dir, 'index.js.map'), 'same offsets');
  }
  assert.equal(target('profile'), target('feed'));
  writeFileSync(join(data.folder('-feed'), 'index.js.map'), 'different offsets');
  assert.notEqual(target('profile'), target('feed'));
  writeFileSync(join(data.folder('-feed'), 'index.js'), 'stop()');
  target('feed');
  assert.equal(data.groups.size, 3);
});

test('viewport recordings separate the production page from the signed-in test build', async t => {
  const data = workspace(t);
  const source = join(data.sandbox, 'session.ts');
  const code = 'const active: boolean = true;\n';
  const build = await transform(code, { loader: 'ts', sourcefile: source, sourcemap: 'external' });
  writeFileSync(source, code);
  const snapshots = join(data.sandbox, 'snapshots');
  const original = join(data.sandbox, 'release');
  for (const dir of [snapshots, data.folder(''), join(original, 'assets')]) mkdirSync(dir, { recursive: true });
  const asset = 'assets/main.js';
  writeFileSync(join(original, asset), 'init()');
  writeFileSync(join(data.folder(''), 'main.js'), build.code);
  writeFileSync(join(data.folder(''), 'main.js.map'), build.map);
  const sample = (port, text) => ({
    url: 'http://127.0.0.1:' + port + '/' + asset, scriptId: '1', hash: digest(text),
    functions: [{ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: text.length, count: 1 }] }],
  });
  const scripts = [sample(7000, 'init()'), sample(7001, build.code)];
  writeFileSync(join(snapshots, 'trace.gz'), gzipSync(JSON.stringify(scripts)));
  const target = fixtureTarget({ ...data, name: 'viewport' });
  const production = { directory: original, port: '7000', hashes: new Map(), collected: new Map() };
  mergeSnapshots({ ...target, production, snapshots });
  assert.equal(production.collected.size, 1);
  assert.equal(target.collected.size, 1);
  assert.equal(production.hashes.get('/' + asset), digest('init()'));
  const map = await fixtureMap(data.sandbox, new Set([source]), data.groups);
  assert.equal(map.fileCoverageFor(source).getLineCoverage()[1], 1);
  target.collected.clear();
  await assert.rejects(fixtureMap(data.sandbox, new Set([source]), data.groups), /No mapped application lines/);
  assert.equal(await fixtureMap(data.sandbox, new Set([source]), new Map()), undefined);
});
