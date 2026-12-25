import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const owners = new Map([
  ['community', 'nostr'],
  ['verification', 'host'],
  ['worklet', 'worklet'],
]);

// The real studio loads a separate hashed Wasm file asynchronously. Node's direct .ts
// imports and the esbuild benchmark bundles use the exact same bytes synchronously.
// A single ES module instance holds the bindings for each realm in either build.
function entries(dir, name) {
  const source = './bindings/' + name + '.js';
  const expose = 'export * from ' + JSON.stringify(source) + ';\n';
  const bytes = readFileSync(join(dir, 'bindings', name + '_bg.wasm')).toString('base64');
  const sync = [
    'import { initSync } from ' + JSON.stringify(source) + ';',
    'const data = ' + JSON.stringify(bytes) + ';',
    'const moduleBytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), c => c.charCodeAt(0));',
    'initSync({ module: moduleBytes });',
    expose,
  ];
  writeFileSync(join(dir, name + '.js'), sync.join('\n'));
  writeFileSync(join(dir, name + '.d.ts'), expose);
}

// Instrumented builds keep names for symbolization. Only the release builder
// opts out, after wasm-bindgen has resolved the bindings.
export function emitBindings({ root, name, input, keepNames = true }) {
  const dir = join(root, 'packages', owners.get(name) ?? 'engine', 'src', 'generated');
  if (name === 'worklet') {
    mkdirSync(dir, { recursive: true });
    copyFileSync(input, join(dir, 'mixer.wasm'));
    return;
  }
  const bindings = join(dir, 'bindings');
  mkdirSync(bindings, { recursive: true });
  execFileSync('wasm-bindgen', [
    '--target', 'web', '--out-dir', bindings, '--out-name', name,
    ...keepNames ? [] : ['--remove-name-section'], input,
  ], { cwd: root, stdio: 'inherit' });
  entries(dir, name);
}
