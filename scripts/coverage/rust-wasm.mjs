import { existsSync, globSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';
import { emitBindings } from '../rust/bindings.mjs';
import { wasmEnvironment } from '../rust/environment.mjs';
import { cargo, output, root, toolchain } from './rust-tools.mjs';

const target = 'wasm32-unknown-unknown';
const targetFlags = ['--locked', '--target', target, '--message-format=json-render-diagnostics'];
const args = ['build', '--lib', ...targetFlags];

function artifacts(args, options) {
  const built = cargo(args, options);
  return built.trim().split('\n').map(line => JSON.parse(line));
}

export function runtime(env) {
  // minicov's build script invokes clang by name, including on macOS.
  const tools = { ...wasmEnvironment(), ...env };
  const compiler = tools.CC_wasm32_unknown_unknown;
  if (compiler && existsSync(compiler)) tools.PATH = dirname(compiler) + delimiter + tools.PATH;
  const crates = artifacts([...args, '--manifest-path', 'tests/coverage/rust-runtime/Cargo.toml'], { env: tools });
  const library = name => crates.find(t => t.target?.name === name).filenames.find(file => file.endsWith('.rlib'));
  return {
    ...tools,
    RUSTC_WORKSPACE_WRAPPER: join(import.meta.dirname, 'rust-instrument.sh'),
    WUBL_RUNTIME: library('coverage_runtime').slice(0, -5),
    WUBL_MINICOV: dirname(library('minicov')),
  };
}

function buildModules({ crates, temp, env }) {
  const flags = runtime(env);
  return crates.map(crate => {
    const name = crate.name.slice('wubl-'.length);
    // Keep Cargo's feature selection identical to the separate production builds.
    const built = artifacts([...args, '-p', crate.name], { cwd: join(root, 'rust'), env: flags });
    const library = built.find(t => t.target?.name === crate.name.replaceAll('-', '_'));
    const input = library.filenames.find(f => f.endsWith('.wasm'));
    emitBindings({ root: temp, name, input });
    return input;
  });
}

function collect({ temp, tests, env }) {
  const profiles = join(temp, 'profiles');
  mkdirSync(profiles);
  // The graph copy census inspects the binding loaded by the wrapper. Resolve
  // both imports to this build, so the census sees the instrumented instance.
  const files = globSync('packages/*/src/generated/**/*.js', { cwd: temp });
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

export function exportProfiles({ temp, out }, mode, modules, profiles) {
  const directory = output('rustc', ['+' + toolchain, '--print', 'target-libdir']).trim();
  const llvm = name => join(directory, '..', 'bin', 'llvm-' + name);
  const merged = join(temp, 'wasm.profdata');
  output(llvm('profdata'), ['merge', '-sparse', profiles, '-o', merged]);
  // Use the pre-bindgen objects, which still contain rustc's coverage map.
  const inputs = modules.flatMap(f => ['--object', f]);
  const data = output(llvm('cov'), ['export', '-instr-profile', merged, ...inputs]);
  writeFileSync(join(out, mode + '.json'), data);
  return { mode, modules: modules.map(f => relative(temp, f)), data: JSON.parse(data).data[0] };
}

export function wasmReport(options) {
  const modules = buildModules(options);
  const { profiles, snapshots, failure } = collect(options);
  return { ...exportProfiles(options, 'wasm', modules, profiles), snapshots, failure };
}

export function standaloneReport(options, { crate, test, mode }) {
  const flags = [...targetFlags, '-p', crate, '--test', test, '--no-run'];
  const env = { ...runtime(options.env), WUBL_WASM_TEST: test };
  const built = artifacts(['test', ...flags], { cwd: join(root, 'rust'), env });
  const binary = built.find(row => row.target?.name === test && row.executable)?.executable;
  if (!binary) throw Error('Missing ' + mode + ' test binary');
  const profiles = join(options.temp, 'profiles');
  mkdirSync(profiles);
  // Use the ordinary wasm-bindgen runner with the same LLVM 23 profiler as
  // the studio. Its optional built-in profiler currently pins LLVM 22.
  const hook = new URL('../../tests/coverage/rust-standalone.mjs', import.meta.url);
  const log = output('wasm-bindgen-test-runner', [binary], {
    env: { WUBL_PROFILES: profiles, NODE_ARGS: '--import=' + hook.href.replaceAll(',', '%2C') },
  });
  console.log(log.trim());
  const tests = Number(log.match(/test result: ok\. (\d+) passed/)?.[1]);
  const snapshots = globSync('*.profraw', { cwd: profiles }).length;
  if (!tests || snapshots !== 1) throw Error('Expected passing ' + mode + ' tests and one Wasm profile');
  return { ...exportProfiles(options, mode, [binary], profiles), snapshots, tests };
}
