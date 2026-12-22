import { existsSync, globSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';
import { emitBindings } from '../rust/bindings.mjs';
import { wasmEnvironment } from '../rust/environment.mjs';
import { cargo, output, root, toolchain } from './rust-tools.mjs';

const target = 'wasm32-unknown-unknown';
const args = ['build', '--locked', '--lib', '--target', target, '--message-format=json-render-diagnostics'];

function runtime(env) {
  const built = cargo([...args, '--manifest-path', 'tests/coverage/rust-runtime/Cargo.toml'], { env });
  const crates = built.trim().split('\n').map(line => JSON.parse(line));
  const library = name => crates.find(t => t.target?.name === name).filenames.find(file => file.endsWith('.rlib'));
  return {
    ...env,
    RUSTC_WORKSPACE_WRAPPER: join(import.meta.dirname, 'rust-instrument.sh'),
    WUBL_RUNTIME: library('coverage_runtime').slice(0, -5),
    WUBL_MINICOV: dirname(library('minicov')),
  };
}

function buildModules({ crates, temp, env }) {
  // minicov's build script invokes clang by name, including on macOS.
  const tools = { ...wasmEnvironment(), ...env };
  const compiler = tools.CC_wasm32_unknown_unknown;
  if (compiler && existsSync(compiler)) tools.PATH = dirname(compiler) + delimiter + tools.PATH;
  const flags = runtime(tools);
  return crates.map(crate => {
    const name = crate.name.slice('wubl-'.length);
    // Keep Cargo's feature selection identical to the separate production builds.
    const build = cargo([...args, '-p', crate.name], { cwd: join(root, 'rust'), env: flags });
    const output = build.trim().split('\n').map(line => JSON.parse(line));
    const library = output.find(t => t.target?.name === crate.name.replaceAll('-', '_'));
    const input = library.filenames.find(f => f.endsWith('.wasm'));
    emitBindings({ root: temp, name, input });
    return input;
  });
}

function collect({ temp, tests, env }) {
  const profiles = join(temp, 'profiles');
  mkdirSync(profiles);
  const files = globSync('packages/*/src/generated/*.js', { cwd: temp });
  const bindings = Object.fromEntries(files.map(f => [join(root, f), join(temp, f)]));
  const worklet = join(temp, 'packages/worklet/src/generated/mixer.wasm');
  const extra = existsSync(worklet) ? { WUBL_COVERAGE_WORKLET: worklet } : {};
  // Imports resolve to this run’s private bindings. Persistent transform caches
  // could otherwise replay a different Wasm object with the same import path.
  let failure;
  try {
    output('pnpm', ['exec', 'vitest', 'run', '--config', 'tests/coverage/rust-vitest.mjs',
      '--no-fsModuleCache', '--no-cache', '--maxWorkers=2', '--testTimeout=30000', ...tests], {
      inherit: true,
      env: { ...env, ...extra, WUBL_PROFILES: profiles, WUBL_BINDINGS: JSON.stringify(bindings) },
    });
  } catch (error) {
    // Keep diagnostic profiles from completed suites and fail the run after reporting.
    failure = error;
  }
  const snapshots = globSync('*.profraw', { cwd: profiles }).length;
  if (!snapshots) throw failure ?? Error('No instrumented Wasm instance reported counters');
  return { profiles, snapshots, failure };
}

export function wasmReport(options) {
  const { temp, out } = options;
  const modules = buildModules(options);
  const { profiles, snapshots, failure } = collect(options);
  const directory = output('rustc', ['+' + toolchain, '--print', 'target-libdir']).trim();
  const llvm = name => join(directory, '..', 'bin', 'llvm-' + name);
  const merged = join(temp, 'wasm.profdata');
  output(llvm('profdata'), ['merge', '-sparse', profiles, '-o', merged]);
  // Use the pre-bindgen objects, which still contain rustc's coverage map.
  const inputs = modules.flatMap(f => ['--object', f]);
  const data = output(llvm('cov'), ['export', '-instr-profile', merged, ...inputs]);
  writeFileSync(join(out, 'wasm.json'), data);
  return { mode: 'wasm', failure, snapshots, modules: modules.map(f => relative(temp, f)), data: JSON.parse(data).data[0] };
}
