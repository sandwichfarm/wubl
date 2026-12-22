// Check the code that runs with the native target and the additional browser-only bindings.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wasmEnvironment } from './environment.mjs';

const cwd = fileURLToPath(new URL('../../rust/', import.meta.url));
const options = { cwd, env: wasmEnvironment(), stdio: 'inherit' };
const cargo = (...args) => execFileSync('cargo', args, options);
cargo('fmt', '--all', '--check');
cargo('clippy', '--locked', '--workspace', '--all-targets', '--', '-D', 'warnings');
cargo('clippy', '--locked', '--workspace', '--lib', '--target', 'wasm32-unknown-unknown', '--', '-D', 'warnings');
cargo('test', '--locked', '--workspace');
