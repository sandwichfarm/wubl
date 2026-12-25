import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { wasmSources } from '../rust/modules.mjs';

export const root = resolve(import.meta.dirname, '../..');
export const toolchain = 'nightly-2026-12-18';

export function output(command, args, { cwd = root, env = {}, inherit = false } = {}) {
  const result = spawnSync(command, args, {
    cwd, env: { ...process.env, ...env }, encoding: 'utf8',
    stdio: ['ignore', inherit ? 'inherit' : 'pipe', 'inherit'], maxBuffer: 128 << 20,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(command + ' ' + args[0] + ' failed (' + (result.signal ?? result.status) + ')');
  return result.stdout;
}

export function cargo(args, options) {
  return output('cargo', ['+' + toolchain, ...args], options);
}

export function inventory(directory) {
  const cwd = join(root, directory);
  const info = cargo(['metadata', '--format-version', '1', '--no-deps', '--locked'], { cwd });
  return JSON.parse(info).packages.map(pkg => ({
    name: pkg.name,
    directory: dirname(pkg.manifest_path),
    wasm: wasmSources(pkg),
  }));
}
