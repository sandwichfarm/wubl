// Optional, offline source compatibility check. Run from the repository root.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const root = process.cwd();
const { build } = createRequire(join(root, 'package.json'))('esbuild');
const { values } = parseArgs({ options: { check: { type: 'boolean' } } });
const sources = [
  ['v0.3.0', '3c2847597875efaa5ffbd32789a94430515ab2c7'],
  ['v0.17.0', '3a6cbe55cc7d7487c8fc91d037925683a5de5385'],
  ['v0.21.0', '9d3219e796d0c1e4608891b090c991056ae66ee3'],
  ['v0.30.0', '22de69a443de83721ebba88257f9e494699c144c'],
  ['main-7023da4', '7023da45137667b2fc06129a4b33eb51a95f6f21'],
];

function git(...args) {
  return execFileSync('git', ['-c', 'protocol.allow=never', ...args], {
    encoding: 'utf8', env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' },
  });
}

// Resolve historical source imports even if a file no longer exists on disk.
// Only third-party dependencies come from the installed workspace lockfile.
function historicalSource(revision) {
  return {
    name: 'historical-source',
    setup(builder) {
      builder.onResolve({ filter: /^@wubl\// }, ({ path }) => {
        assert.match(path, /^@wubl\/(device|sdk|protocol)$/);
        return { path: resolve('packages', path.slice('@wubl/'.length), 'src/index.ts') };
      });
      builder.onResolve({ filter: /^\.\.?\/.*\.ts$/ }, args => ({ path: resolve(args.resolveDir, args.path) }));
      builder.onLoad({ filter: /\.ts$/ }, args => {
        const file = relative(root, args.path).split(sep).join('/');
        assert.match(file, /^(packages\/(device|sdk|protocol)|devices\/(keys|fx-delay))\/src\//);
        return { contents: git('cat-file', 'blob', revision + ':' + file), loader: 'ts' };
      });
    },
  };
}

async function guest(revision) {
  const contents = [
    "export { runDevice } from './packages/device/src/runtime.ts';",
    "export { definition as keys } from './devices/keys/src/device.ts';",
    "export { definition as fx } from './devices/fx-delay/src/device.ts';",
  ].join('\n');
  const result = await build({
    stdin: { contents, resolveDir: root }, plugins: [historicalSource(revision)], bundle: true,
    write: false, minify: true, platform: 'node', target: 'es2022', format: 'iife', globalName: 'wubl',
  });
  return result.outputFiles[0].text;
}

async function harness() {
  const contents = [
    "import { run } from './tests/parity/devices/session.mjs';",
    "import { runInThisContext } from 'node:vm';",
    'globalThis.measureGuest = source => {',
    "  const old = runInThisContext(source + '\\nwubl');",
    "  run(source, [['keys', old.keys], ['fx-delay', old.fx]]);",
    '};',
  ].join('\n');
  const result = await build({
    stdin: { contents, resolveDir: root }, bundle: true, write: false, platform: 'node', format: 'esm', minify: true,
  });
  return result.outputFiles[0].text;
}

async function measure([label, revision], runner) {
  assert.equal(git('rev-parse', '--verify', revision + '^{commit}').trim(), revision);
  const api = git('cat-file', 'blob', revision + ':packages/protocol/src/index.ts');
  const protocol = /export const PROTOCOL_VERSION = '([^']+)'/.exec(api)?.[1];
  assert.ok(protocol, 'No protocol version at ' + revision);
  const input = runner + '\nglobalThis.measureGuest(' + JSON.stringify(await guest(revision)) + ');';
  const output = execFileSync(process.execPath, ['--input-type=module', '-', 'legacy'], {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'],
  });
  const result = JSON.parse(output);
  assert.equal(result.transfers, 0);
  assert.equal(result.rows.length, 6);
  const rows = result.rows.map(({ id, encoding, offline, pulls, frames, pcm, controls }) =>
    ({ id, encoding, offline, pulls, frames, pcm, controls }));
  return { label, revision, protocol, bundle: result.referenceSDK, rows };
}

const runner = await harness();
const observations = [];
for (const source of sources) observations.push(await measure(source, runner));
if (values.check) {
  const expected = readFileSync(new URL('./historical.json', import.meta.url), 'utf8');
  assert.deepEqual(observations, JSON.parse(expected), 'Historical guest results changed');
}
console.log(JSON.stringify(observations, null, 2));
