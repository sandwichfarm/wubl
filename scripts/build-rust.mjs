// Build the same Rust libraries used by the desktop and expose their portable code to the browser.
import { execFileSync } from 'node:child_process';
import { wasmEnvironment } from './rust/environment.mjs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { emitBindings } from './rust/bindings.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = join(root, 'rust', 'Cargo.toml');
const target = 'wasm32-unknown-unknown';
const { values } = parseArgs({ options: { only: { type: 'string' }, locked: { type: 'boolean' } } });
const targetDir = resolve(process.env.CARGO_TARGET_DIR ?? join(root, 'rust', 'target'));

const env = wasmEnvironment();
const keepNames = env.WUBL_WASM_NAMES === '1';
const locked = values.locked || !values.only || process.env.CI ? ['--locked'] : [];
const metadata = JSON.parse(execFileSync('cargo', [
  'metadata', '--format-version', '1', '--manifest-path', manifest, '--no-deps', ...locked,
], { cwd: root, encoding: 'utf8' }));
const candidates = metadata.packages.filter(pkg =>
  pkg.targets.some(t => t.crate_types.includes('cdylib')) && pkg.name !== 'wubl-mixer');
const packages = candidates.filter(pkg => !values.only || pkg.name === 'wubl-' + values.only);
if (!packages.length) throw Error('Unknown web library ' + values.only);

// Cargo unifies features of every selected package within an invocation. A library
// used as a dependency must not carry its public JS interface into its consumers.
for (const pkg of packages) {
  execFileSync('cargo', [
    'build', '--manifest-path', manifest, '--lib', '--target', target, '--release', ...locked,
    '-p', pkg.name,
  ], { cwd: root, env, stdio: 'inherit' });
  const name = pkg.name.slice('wubl-'.length);
  const input = join(targetDir, target, 'release', pkg.name.replaceAll('-', '_') + '.wasm');
  emitBindings({ root, name, input, keepNames });
}
