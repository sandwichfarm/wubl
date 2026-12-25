// Build the comparison outside Studio. Only the private INC factory is
// replaced, in memory. Refuse unchecked runtime versions and existing outputs.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { artifacts } from '../sweep/artifacts.mjs';

const here = import.meta.dirname;
const runtime = '11572740670af0ff9ee838f801f1620252633c48581c5249ca6854ae26c03eae';
const main = '581a991d41675413edbcf483930d6d20530d71779f1f2f81e2a662bf466a2d92';
const preload = '732cd0185f232e0e0ba9cfa8c64a7b8620a664b637e528c2656c0d7810c34f0d';
const mac = process.platform === 'darwin';
const suffix = process.platform === 'win32' ? '.exe' : '';
const [base, out, desktop] = process.argv.slice(2).map(p => resolve(p));
if (!base || !out) throw Error('Usage: node build.mjs <built reference root> <new directory> [reference bundle]');
const studio = join(base, 'apps/studio');
const generated = join(out, 'generated');
const timing = process.env.ROUTER_TIMING === '1';
const alternate = process.env.ROUTER_ALTERNATE;
const target = process.env.CARGO_TARGET_DIR ?? join(out, 'target');
const source = artifacts(join(studio, 'dist'), desktop);
if (!source.buildHash || (desktop && (!source.helperHash || source.nativeBuildHash !== source.buildHash))) {
  throw Error('Missing built reference or mismatched desktop package');
}

function replaceOnce(code, hash, before, after) {
  if (createHash('sha256').update(code).digest('hex') !== hash || code.split(before).length !== 2) {
    throw Error('Reference source changed. Check the router integration point.');
  }
  return code.replace(before, after);
}

// Exercise the exact incumbent factory with the same port fixtures as Rust.
// The pinned package ships this contiguous section without external imports.
function referenceFactory() {
  const file = join(base, 'packages/host/node_modules/@kehto/runtime/dist/index.js');
  const code = readFileSync(file, 'utf8');
  const start = code.indexOf('// src/inc-endpoints.ts');
  const end = code.indexOf('// src/state-handler.ts');
  if (createHash('sha256').update(code).digest('hex') !== runtime || start < 0 || end <= start) {
    throw Error('Unknown reference router');
  }
  writeFileSync(join(generated, 'reference.mjs'), code.slice(start, end) + 'export { createIncRuntime };');
}

function buildRust() {
  const cargo = (...args) => execFileSync('cargo', args, {
    cwd: join(here, 'fixture'), encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: target },
  });
  const metadata = JSON.parse(cargo('metadata', '--locked', '--format-version', '1'));
  const dependency = metadata.packages.find(pkg => pkg.name === 'kehto-runtime');
  const inc = resolve(dirname(dependency.manifest_path), '../shell/src/projection/inc.js');
  copyFileSync(inc, join(generated, 'inc.mjs'));
  cargo('build', '--locked', '--release', '--lib', '--target', 'wasm32-unknown-unknown');
  const input = join(target, 'wasm32-unknown-unknown/release/router_trial.wasm');
  execFileSync('wasm-bindgen', ['--target', 'web', '--out-dir', generated, '--out-name', 'router', input]);
  if (desktop && !timing) cargo('build', '--locked', '--release', '--bin', 'router-trial');
  return dependency.source;
}

function factory(arm) {
  const module = arm === 'direct' ? 'alternate' : 'router';
  const provider = arm === 'native' ? "import { NativeRouter as Router } from './native.mjs';"
    : `import init, { WebRouter as Router } from './${module}.js'; await init();`;
  const entry = join(generated, arm + '-factory.mjs');
  writeFileSync(entry, [
    provider,
    "import { createRouter } from './adapter.mjs';",
    "import { prepareIncMessage as prepare } from './inc.mjs';",
    'export function trial(hooks, registry, authorize, timePreparation) {',
    '  const instance = createRouter({ Router, hooks, registry, authorize, prepare: ' +
      (timing ? 'timePreparation(prepare)' : 'prepare') + ' });',
    '  globalThis.__routerPlacement = ' + JSON.stringify(arm) + ';',
    '  return instance;',
    '}',
  ].join('\n'));
  return entry.replaceAll('\\', '/');
}

async function buildArm(arm) {
  const { build } = await import(pathToFileURL(createRequire(join(studio, 'package.json')).resolve('vite')));
  const handler = arm === 'web' ? 'createIncRuntime' : 'trial';
  const inject = timing ? 'meter(' + handler + ')' : handler;
  const imports = [
    arm !== 'web' && 'import { trial } from ' + JSON.stringify(factory(arm)) + ';',
    timing && 'import { meter } from ' + JSON.stringify(join(here, 'meter.mjs').replaceAll('\\', '/')) + ';',
  ].filter(Boolean);
  let patched = 0;
  const plugin = {
    name: 'kehto-trial', enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/@kehto/runtime/dist/index.js')) return;
      const body = replaceOnce(code, runtime, 'incRuntime = createIncRuntime(', 'incRuntime = ' + inject + '(');
      patched++;
      return [...imports, body].join('\n');
    },
  };
  const dist = join(out, arm, 'studio');
  await build({ root: studio, plugins: [plugin], build: { outDir: dist, emptyOutDir: false } });
  if (patched !== 1) throw Error('Expected exactly one INC factory substitution');
  const bundle = desktop && packageArm(arm, dist);
  const proof = artifacts(dist, bundle);
  if (desktop && (proof.nativeBuildHash !== proof.buildHash || proof.helperHash !== source.helperHash)) {
    throw Error('The desktop package did not preserve the audio helper or Studio');
  }
  return proof;
}

function addNativeHost(app) {
  copyFileSync(join(here, 'desktop.cjs'), join(app, 'trial.cjs'));
  const binary = 'router-trial' + suffix;
  copyFileSync(join(target, 'release', binary), join(app, binary));
  const patch = (file, hash, marker, extra) => {
    const path = join(app, file);
    const code = replaceOnce(readFileSync(path, 'utf8'), hash, marker, marker + '\n' + extra);
    writeFileSync(path, code);
  };
  patch('main.cjs', main, '  installAudioHandlers({ contents, url, trusted });',
    "  require('./trial.cjs')({ipcMain,contents,trusted});");
  patch('preload.cjs', preload, 'if (process.isMainFrame) {',
    "  contextBridge.exposeInMainWorld('__trialExchange', (id, line) => ipcRenderer.sendSync('trial:inc', id, line));");
}

function packageArm(arm, dist) {
  const bundle = join(out, arm, 'bundle');
  const app = mac ? 'wubl.app/Contents/Resources/app' : 'resources/app';
  const skip = join(desktop, app, 'studio');
  cpSync(desktop, bundle, {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
    filter: path => path !== skip,
  });
  cpSync(dist, join(bundle, app, 'studio'), { recursive: true });
  if (arm === 'native') addNativeHost(join(bundle, app));
  if (mac) {
    const path = join(bundle, 'wubl.app');
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', path]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', path]);
  }
  return bundle;
}

mkdirSync(out);
mkdirSync(generated);
referenceFactory();
for (const file of ['adapter.mjs', 'native.mjs']) copyFileSync(join(here, file), join(generated, file));
const kehto = buildRust();
const wasm = await buildArm('wasm');
const native = desktop && !timing ? await buildArm('native') : undefined;
const web = timing ? await buildArm('web') : undefined;
if (alternate) {
  for (const file of ['alternate.js', 'alternate_bg.wasm']) copyFileSync(join(alternate, file), join(generated, file));
}
const direct = alternate ? await buildArm('direct') : undefined;
writeFileSync(join(out, 'artifacts.json'), JSON.stringify({ kehto, source, wasm, native, web, direct }, null, 2));
