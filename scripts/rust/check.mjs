// Check the code that runs with the native target and the additional browser-only bindings.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wasmEnvironment } from './environment.mjs';

const cwd = fileURLToPath(new URL('../../rust/', import.meta.url));
const options = { cwd, env: wasmEnvironment(), stdio: 'inherit' };
options.env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER ??= 'wasm-bindgen-test-runner';
const cargo = (...args) => execFileSync('cargo', args, options);
cargo('fmt', '--all', '--check');
cargo('clippy', '--locked', '--workspace', '--all-targets', '--', '-D', 'warnings');
cargo('clippy', '--locked', '--workspace', '--lib', '--target', 'wasm32-unknown-unknown', '--', '-D', 'warnings');
cargo('test', '--locked', '--workspace');
// Run both mixer precision paths in Wasm too. The shipping browser worklet
// intentionally uses the f64 path and does not call the desktop entry points.
cargo('test', '--locked', '-p', 'wubl-mixer', '--test', 'mix', '--target', 'wasm32-unknown-unknown');
