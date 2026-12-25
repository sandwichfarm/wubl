import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guest } from './guest.mjs';
import { root } from './output.mjs';

export const here = fileURLToPath(new URL('.', import.meta.url));
function fromEnv(name) {
  assert(process.env[name], 'set ' + name + ' to an existing local directory');
  return realpathSync(process.env[name]);
}
const web = fromEnv('KEHTO_WEB');
const rust = fromEnv('KEHTO_RUST');
const release = fromEnv('KEHTO_FLOW_RELEASE');
const client = resolve(process.env.PLAYWRIGHT_ROOT || join(here, '../../..'));
const packageAt = root => createRequire(join(root, 'package.json'));
export const { chromium } = packageAt(client)('playwright');
const { finalizeEvent, generateSecretKey, verifyEvent } = packageAt(web)('nostr-tools/pure');
const dist = {
  'packages/shell/dist/index.js': 'a022779dc88c66bd7fbb03668bd915002c350b815cec67c5a75dce5439b17b40',
  'packages/runtime/dist/index.js': '39236629a605be55efbebb835b4297229d0c7539f5d020c8aeb6b359bf8fea22',
  'packages/nip/dist/5d/index.js': 'a0bb054a79ad64dd67de36ab6d12204f8ee385c04a70857d41f339893a35b32f',
};
const staticAssets = {
  'host.js': '86ff8d631afab6d89e5d57fb9046d456bf12ea4e4f9d0257f0d81ba910c0347b',
  'kehto_flow_web.js': 'fa63d044f57cf1b5bf48fc334944faf0ba4256a8e5aa83eb79b9de435e6fddb5',
  'kehto_flow_web_bg.wasm': process.env.KEHTO_FLOW_WASM_SHA256 || '88c445c9b04d7b27acf1ad6d1499f176d1b067920865e13ab6d63cafff3fc25b',
};
assert(/^[a-f0-9]{64}$/.test(staticAssets['kehto_flow_web_bg.wasm']), 'invalid release SHA-256');
const pins = {
  web: '2c51137c137fd9fff0124160fe7c755e4ce8dcdd',
  rust: 'b05f31eb67641a06eac37c14af18dbc4289cf251',
  guest: '08cd0ade620126edac8a1ea089c4583a261d2100',
};

export function sha(value) {
  return createHash('sha256').update(value).digest('hex');
}
function pin(dir, head) {
  const cmd = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  assert.equal(cmd('rev-parse', 'HEAD'), head);
  cmd('diff', '--quiet', head, '--');
}
function publication() {
  const html = '<!doctype html><meta charset="utf-8"><script>(' + guest.toString() + ')()</script>';
  const path = join(root, 'publication-' + sha(html).slice(0, 12) + '.json');
  const fields = { kind: 35129, created_at: 1760000000, tags: [
    ['d', 'paired-host'], ['x', sha(html)], ['R', 'flow'],
  ], content: 'Local stereo processor' };
  if (!existsSync(path)) {
    const key = generateSecretKey();
    const event = finalizeEvent(fields, key);
    key.fill(0);
    writeFileSync(path, JSON.stringify({ html, event }, null, 2), { flag: 'wx', mode: 0o600 });
  }
  const doc = JSON.parse(readFileSync(path));
  assert.equal(doc.html, html, 'changed guest requires a new signed example');
  for (const [k, v] of Object.entries(fields)) assert.deepEqual(doc.event[k], v);
  assert(verifyEvent(structuredClone(doc.event)));
  return doc;
}

function readStatic(dir, checksums) {
  return Object.fromEntries(Object.entries(checksums).map(([name, hash]) => {
    const bytes = readFileSync(join(dir, name));
    assert.equal(sha(bytes), hash, name);
    return [name, bytes];
  }));
}

async function bundle() {
  const { build, version, stop } = createRequire(realpathSync(join(web, 'packages/shell/node_modules/tsup/package.json')))('esbuild');
  try {
    const result = await build({
      absWorkingDir: web,
      stdin: { contents: readFileSync(join(here, 'web-host.mjs'), 'utf8'), resolveDir: web, loader: 'js' },
      bundle: true, minify: true, write: false, metafile: true, target: 'es2022', format: 'esm', platform: 'browser',
    });
    const files = Object.keys(result.metafile.inputs).filter(k => k !== '<stdin>');
    const inputs = Object.fromEntries(files.map(name => [name, sha(readFileSync(join(web, name)))]));
    for (const name of Object.keys(dist)) assert.equal(inputs[name], dist[name]);
    return { version, inputs, code: Buffer.from(result.outputFiles[0].contents) };
  } finally { stop(); }
}

function inspectBinding(wasm) {
  const root = join(rust, 'crates/shell/src/projection/vendor');
  const lock = JSON.parse(readFileSync(join(root, 'flow.lock.json')));
  const binding = readFileSync(join(root, 'flow.js'));
  const source = readFileSync(join(web, 'packages/shell/src/flow-binding.ts'), 'utf8');
  assert.equal(lock.commit, pins.guest);
  assert.equal(sha(binding), lock.assets['flow.js']);
  assert.equal(sha(JSON.parse(source.match(/export const FLOW_BINDING_SOURCE = (.*);/)[1])), sha(binding));
  assert(wasm.includes(binding), 'release must include locked guest');
  return sha(binding);
}

export async function prepare() {
  pin(web, pins.web);
  pin(rust, pins.rust);
  const bytes = readStatic(release, staticAssets);
  assert.equal(sha(readFileSync(join(rust, 'examples/flow-web/host.js'))), staticAssets['host.js']);
  const binding = inspectBinding(bytes['kehto_flow_web_bg.wasm']);
  readStatic(web, dist);
  const { version, inputs, code } = await bundle();
  const doc = publication();
  const common = {
    '': Buffer.from('<!doctype html><meta name="referrer" content="no-referrer"><main hidden></main>'),
    'fixture.js': readFileSync(join(here, 'fixture.mjs')),
    'workload.js': readFileSync(join(here, 'workload.mjs')),
  };
  const assets = { web: { ...common, 'host.js': code }, rust: { ...common, ...bytes } };
  const metadata = {
    pins, binding, esbuild: version, playwright: packageAt(client)('playwright/package.json').version,
    node: process.version, inputs,
    webLock: sha(readFileSync(join(web, 'pnpm-lock.yaml'))),
    rustLock: sha(readFileSync(join(rust, 'Cargo.lock'))),
    digests: Object.fromEntries(Object.entries(assets).map(([variant, content]) => [
      variant, Object.fromEntries(Object.entries(content).map(([key, value]) => [key, { sha256: sha(value), bytes: value.length }])),
    ])),
  };
  return { doc, assets, metadata };
}
